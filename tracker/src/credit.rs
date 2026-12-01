//! Upload/download credit and seeding bonus (port of `server/tracker/credit.ts`,
//! `bonusAccrual.ts` and `computeSeedPoints`).
//!
//! Clients report cumulative counters themselves, so deltas are untrusted: a
//! modified client can claim terabytes in one announce. Credit is bounded by
//! elapsed time and by whether anyone in the swarm could have received it.

use std::collections::HashMap;
use std::sync::Mutex;

use crate::query::Hash;
use crate::swarms::{Owner, PEER_TTL_MS, Previous};

/// Default ceiling: 100 MiB/s sustained, far above residential links.
pub const DEFAULT_MAX_RATE_BYTES: u64 = 100 * 1024 * 1024;
/// Announces further apart than this do not earn more (client went away)
pub const MAX_ACCRUAL_SECONDS: u64 = 3600;
/// How long a torrent stays "currently seeding" for the bonus cap
const SEEDING_WINDOW_MS: u64 = 2 * 3600 * 1000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct Credit {
    pub uploaded: u64,
    pub downloaded: u64,
}

pub fn compute_credit(
    previous: Option<&Previous>,
    uploaded: u64,
    downloaded: u64,
    now: u64,
    other_leechers: u32,
    max_rate_bytes: u64,
) -> Credit {
    // First announce of a session: no baseline, nothing to credit
    let Some(previous) = previous else {
        return Credit::default();
    };
    let ceiling = ceiling(previous, now, max_rate_bytes);

    let mut delta_uploaded = uploaded.saturating_sub(previous.uploaded);
    let delta_downloaded = downloaded.saturating_sub(previous.downloaded);

    // Nobody to upload to: any claimed upload is fake
    if other_leechers == 0 {
        delta_uploaded = 0;
    }

    Credit {
        uploaded: delta_uploaded.min(ceiling),
        downloaded: delta_downloaded.min(ceiling),
    }
}

/// Most a peer can have transferred since its previous announce
fn ceiling(previous: &Previous, now: u64, max_rate_bytes: u64) -> u64 {
    let elapsed_sec = (now.saturating_sub(previous.updated_at) as f64 / 1000.0).max(1.0);
    (elapsed_sec * max_rate_bytes as f64).floor() as u64
}

/// Upload claimed beyond what the elapsed time allows: no real client
/// reports that, a modified one inflating its ratio does. Returns the claim.
pub fn impossible_upload(
    previous: Option<&Previous>,
    uploaded: u64,
    now: u64,
    max_rate_bytes: u64,
) -> Option<u64> {
    let previous = previous?;
    let claimed = uploaded.saturating_sub(previous.uploaded);
    (claimed > ceiling(previous, now, max_rate_bytes)).then_some(claimed)
}

/// Upload credited in one announce beyond what the swarm can have taken: the
/// whole torrent for every other leecher, and once more for those that left
/// since the previous announce. Detection only, the credit stands.
pub fn oversized_upload(credited: u64, size: u64, other_leechers: u32) -> bool {
    size > 0 && credited > size.saturating_mul(u64::from(other_leechers) + 1)
}

/// A download the tracker saw finish: the peer was known with data left and
/// reports none now. `event=completed` and `left` are client supplied, so a
/// completion without that history proves nothing and records no snatch.
pub fn finished_download(previous: Option<&Previous>, left: Option<u64>) -> bool {
    left == Some(0) && previous.is_some_and(|p| p.left.is_some_and(|left| left > 0))
}

pub fn compute_seed_points(elapsed_seconds: u64, points_per_day: f64) -> f64 {
    if elapsed_seconds == 0 || !points_per_day.is_finite() || points_per_day <= 0.0 {
        return 0.0;
    }
    points_per_day * elapsed_seconds.min(MAX_ACCRUAL_SECONDS) as f64 / 86400.0
}

/// When each user last earned seed time on each torrent. Several peers of one
/// user on one torrent (other machines, or made-up peer ids) share this
/// clock: seed time and bonus points accrue once, not once per peer.
#[derive(Default)]
pub struct SeedClock {
    last: Mutex<HashMap<(Owner, Hash), u64>>,
}

impl SeedClock {
    /// Seconds to account for a seeder last heard at `previous_at`: the time
    /// since then that no other peer of the user has claimed already.
    pub fn claim(&self, owner: Owner, info_hash: &Hash, previous_at: u64, now: u64) -> u64 {
        let mut last = self.last.lock().unwrap_or_else(|p| p.into_inner());
        let since = last
            .insert((owner, *info_hash), now)
            .map_or(previous_at, |claimed| claimed.max(previous_at));
        now.saturating_sub(since) / 1000
    }

    /// A peer silent for the TTL is gone: its next announce has no baseline
    pub fn purge(&self, now: u64) {
        let mut last = self.last.lock().unwrap_or_else(|p| p.into_inner());
        last.retain(|_, claimed| now.saturating_sub(*claimed) < PEER_TTL_MS);
    }
}

/// Torrents each user recently earned seeding points on, to cap how many
/// earn at once (was a Redis sorted set per user).
#[derive(Default)]
pub struct SeedingSets {
    users: Mutex<HashMap<Owner, HashMap<Hash, u64>>>,
}

impl SeedingSets {
    /// Record the torrent and say whether it may earn: already earning, or under the cap.
    pub fn admit(&self, owner: Owner, info_hash: &Hash, max: usize, now: u64) -> bool {
        let mut users = self.users.lock().unwrap_or_else(|p| p.into_inner());
        let set = users.entry(owner).or_default();
        set.retain(|_, seen| now.saturating_sub(*seen) < SEEDING_WINDOW_MS);
        if !set.contains_key(info_hash) && set.len() >= max {
            return false;
        }
        set.insert(*info_hash, now);
        true
    }

    pub fn purge(&self, now: u64) {
        let mut users = self.users.lock().unwrap_or_else(|p| p.into_inner());
        users.retain(|_, set| {
            set.retain(|_, seen| now.saturating_sub(*seen) < SEEDING_WINDOW_MS);
            !set.is_empty()
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const MIB: u64 = 1024 * 1024;

    fn previous(uploaded: u64, downloaded: u64, updated_at: u64) -> Previous {
        Previous {
            uploaded,
            downloaded,
            left: Some(1),
            updated_at,
            seeder: false,
        }
    }

    #[test]
    fn first_announce_credits_nothing() {
        let credit = compute_credit(None, 10 * MIB, 10 * MIB, 0, 5, DEFAULT_MAX_RATE_BYTES);
        assert_eq!(credit, Credit::default());
    }

    #[test]
    fn credits_deltas() {
        let p = previous(MIB, 2 * MIB, 0);
        let credit = compute_credit(
            Some(&p),
            3 * MIB,
            5 * MIB,
            60_000,
            1,
            DEFAULT_MAX_RATE_BYTES,
        );
        assert_eq!(
            credit,
            Credit {
                uploaded: 2 * MIB,
                downloaded: 3 * MIB
            }
        );
    }

    #[test]
    fn caps_by_elapsed_time() {
        let p = previous(0, 0, 0);
        // 10 s at 1 MiB/s max
        let credit = compute_credit(Some(&p), 1000 * MIB, 1000 * MIB, 10_000, 1, MIB);
        assert_eq!(
            credit,
            Credit {
                uploaded: 10 * MIB,
                downloaded: 10 * MIB
            }
        );
        // Under a second still allows one second's worth
        let credit = compute_credit(Some(&p), 1000 * MIB, 0, 200, 1, MIB);
        assert_eq!(credit.uploaded, MIB);
    }

    #[test]
    fn no_upload_without_leechers() {
        let p = previous(0, 0, 0);
        let credit = compute_credit(Some(&p), MIB, MIB, 60_000, 0, DEFAULT_MAX_RATE_BYTES);
        assert_eq!(
            credit,
            Credit {
                uploaded: 0,
                downloaded: MIB
            }
        );
    }

    #[test]
    fn counter_reset_credits_nothing() {
        let p = previous(5 * MIB, 5 * MIB, 0);
        let credit = compute_credit(Some(&p), MIB, MIB, 60_000, 1, DEFAULT_MAX_RATE_BYTES);
        assert_eq!(credit, Credit::default());
    }

    #[test]
    fn flags_impossible_uploads() {
        let p = previous(0, 0, 0);
        // 10 s at 1 MiB/s: up to 10 MiB is possible
        assert_eq!(impossible_upload(Some(&p), 10 * MIB, 10_000, MIB), None);
        assert_eq!(
            impossible_upload(Some(&p), 11 * MIB, 10_000, MIB),
            Some(11 * MIB)
        );
        assert_eq!(impossible_upload(None, u64::MAX, 10_000, MIB), None);
    }

    #[test]
    fn flags_oversized_uploads() {
        // One other leecher on a 1 MiB torrent: up to two copies are plausible
        assert!(!oversized_upload(2 * MIB, MIB, 1));
        assert!(oversized_upload(2 * MIB + 1, MIB, 1));
        assert!(!oversized_upload(5 * MIB, MIB, 4));
        assert!(!oversized_upload(u64::MAX, 0, 1), "unknown size");
        assert!(!oversized_upload(u64::MAX, u64::MAX, 3), "no overflow");
    }

    #[test]
    fn snatch_needs_a_witnessed_download() {
        let leeching = previous(0, 0, 0);
        assert!(finished_download(Some(&leeching), Some(0)));
        assert!(
            !finished_download(Some(&leeching), Some(5)),
            "still leeching"
        );
        assert!(!finished_download(Some(&leeching), None));
        assert!(!finished_download(None, Some(0)), "bare completed");
        let seeding = Previous {
            left: Some(0),
            seeder: true,
            ..leeching.clone()
        };
        assert!(!finished_download(Some(&seeding), Some(0)), "was a seeder");
        let unknown = Previous {
            left: None,
            ..leeching
        };
        assert!(
            !finished_download(Some(&unknown), Some(0)),
            "left never seen"
        );
    }

    #[test]
    fn seed_time_accrues_once_per_user_and_torrent() {
        let clock = SeedClock::default();
        let (a, b) = ([1; 20], [2; 20]);
        // Three peers of one user, all last heard at 0
        assert_eq!(clock.claim(1, &a, 0, 600_000), 600);
        assert_eq!(clock.claim(1, &a, 0, 600_000), 0, "already claimed");
        assert_eq!(clock.claim(1, &a, 0, 630_000), 30, "only what is new");
        assert_eq!(clock.claim(2, &a, 0, 630_000), 630, "per user");
        assert_eq!(clock.claim(1, &b, 0, 630_000), 630, "per torrent");
        // A single peer earns exactly as before
        assert_eq!(clock.claim(1, &a, 630_000, 1_230_500), 600);

        clock.purge(1_230_500 + PEER_TTL_MS);
        assert!(clock.last.lock().unwrap().is_empty());
    }

    #[test]
    fn seed_points() {
        assert_eq!(compute_seed_points(0, 10.0), 0.0);
        assert_eq!(compute_seed_points(2160, 40.0), 1.0);
        assert_eq!(
            compute_seed_points(100_000, 24.0),
            1.0,
            "capped at one hour"
        );
        assert_eq!(compute_seed_points(3600, 0.0), 0.0);
        assert_eq!(compute_seed_points(3600, f64::NAN), 0.0);
    }

    #[test]
    fn seeding_cap() {
        let sets = SeedingSets::default();
        assert!(sets.admit(1, &[1; 20], 2, 0));
        assert!(sets.admit(1, &[2; 20], 2, 0));
        assert!(!sets.admit(1, &[3; 20], 2, 0), "over the cap");
        assert!(sets.admit(1, &[1; 20], 2, 10), "already earning");
        assert!(sets.admit(2, &[3; 20], 2, 0), "per user");
        // Torrent 2 leaves the window, torrent 1 was refreshed at 10
        assert!(sets.admit(1, &[3; 20], 2, SEEDING_WINDOW_MS + 5));
        sets.purge(SEEDING_WINDOW_MS * 3);
        assert!(sets.users.lock().unwrap().is_empty());
    }
}
