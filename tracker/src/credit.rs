//! Upload/download credit and seeding bonus (port of `server/tracker/credit.ts`,
//! `bonusAccrual.ts` and `computeSeedPoints`).
//!
//! Clients report cumulative counters themselves, so deltas are untrusted: a
//! modified client can claim terabytes in one announce. Credit is bounded by
//! elapsed time and by whether anyone in the swarm could have received it.

use std::collections::HashMap;

use crate::query::Hash;
use crate::shards::Shards;
use crate::swarms::{Owner, Previous};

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

    // Without a local recipient we cannot attribute even a genuine remote transfer.
    if other_leechers == 0 {
        delta_uploaded = 0;
    }

    Credit {
        uploaded: delta_uploaded.min(ceiling),
        downloaded: delta_downloaded.min(ceiling),
    }
}

/// Most a peer can have transferred since its previous announce
pub(crate) fn ceiling(previous: &Previous, now: u64, max_rate_bytes: u64) -> u64 {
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

/// Torrents each user recently earned seeding points on, to cap how many
/// earn at once (was a Redis sorted set per user).
#[derive(Default)]
pub struct SeedingSets {
    users: Shards<HashMap<Owner, HashMap<Hash, u64>>>,
}

impl SeedingSets {
    /// Record the torrent and say whether it may earn: already earning, or under the cap.
    pub fn admit(&self, owner: Owner, info_hash: &Hash, max: usize, now: u64) -> bool {
        let mut users = self.users.lock(owner as usize);
        let set = users.entry(owner).or_default();
        // A live renewal never needs a scan. Only reclaim expired slots
        // synchronously when the cap would otherwise refuse a new entry.
        if let Some(seen) = set.get_mut(info_hash)
            && now.saturating_sub(*seen) < SEEDING_WINDOW_MS
        {
            *seen = now.max(*seen);
            return true;
        }
        if set.len() >= max {
            set.retain(|_, seen| now.saturating_sub(*seen) < SEEDING_WINDOW_MS);
            if set.len() >= max {
                return false;
            }
        }
        set.insert(*info_hash, now);
        true
    }

    pub fn purge(&self, now: u64) {
        for mut users in self.users.iter() {
            users.retain(|_, set| {
                set.retain(|_, seen| now.saturating_sub(*seen) < SEEDING_WINDOW_MS);
                !set.is_empty()
            });
        }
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

    // Reproduce the guide's one-day example, with six ten-minute
    // announcements per hour and a single local seed clock.
    #[test]
    fn one_day_ratio_policy_example() {
        let gib = 1024 * MIB;
        let mut credited = 0;
        let mut debited = 0;
        let mut bonus = 0.0;
        let mut capped_extra_points = 0;
        // Two independent members start at a ratio of 1, each with
        // 24 GiB uploaded and downloaded. One new torrent per hour.
        for hour in 0..24 {
            let other_leechers = u32::from(hour >= 18);
            for interval in 0..6 {
                let sent = gib * interval / 6;
                let total = gib * (interval + 1) / 6;
                let source = Previous {
                    seeder: true,
                    left: Some(0),
                    ..previous(sent, 0, 0)
                };
                let receiver = previous(0, sent, 0);
                credited += compute_credit(
                    Some(&source),
                    total,
                    0,
                    600_000,
                    other_leechers,
                    DEFAULT_MAX_RATE_BYTES,
                )
                .uploaded;
                debited += compute_credit(
                    Some(&receiver),
                    0,
                    total,
                    600_000,
                    0,
                    DEFAULT_MAX_RATE_BYTES,
                )
                .downloaded;
                bonus += compute_seed_points(600, 10.0);
            }
            // Hypothetical experiment only, never passed to the ledger.
            if other_leechers == 0 {
                capped_extra_points = (capped_extra_points + 1).min(2);
            }
        }
        let initial = 24 * gib;
        assert_eq!(credited, 6 * gib);
        assert_eq!(debited, 24 * gib);
        assert_eq!((initial + credited) as f64 / initial as f64, 1.25);
        assert_eq!(initial as f64 / (initial + debited) as f64, 0.5);
        assert!((bonus - 10.0).abs() < 1e-8);
        assert_eq!(capped_extra_points, 2);
    }

    // How much upload the ledger misses, with and without a partner site, for
    // local activity levels a small or a large community would see. Synthetic
    // arrivals, one 4 GiB torrent, no seeding downloader: not a forecast.
    fn ratio_gap(interval: u64, local_per_day: f64, remote_per_day: f64) -> [u64; 3] {
        const STEP: u64 = 10;
        const DAYS: u64 = 120;
        const SIZE: u64 = 4096 * MIB;
        const RATE: u64 = 4 * MIB;
        let mut random = 0x9e37_79b9_7f4a_7c15_u64;
        let mut arrives = |per_day: f64| {
            random ^= random << 13;
            random ^= random >> 7;
            random ^= random << 17;
            ((random >> 11) as f64 / (1u64 << 53) as f64) < per_day * STEP as f64 / 86400.0
        };
        let (mut local, mut remote) = (Vec::<u64>::new(), Vec::<u64>::new());
        let (mut sent_local, mut sent_remote, mut credited) = (0, 0, 0);
        let (mut announced, mut at) = (0, 0);
        for tick in 1..=DAYS * 86400 / STEP {
            let now = tick * STEP;
            if arrives(local_per_day) {
                local.push(SIZE);
            }
            if arrives(remote_per_day) {
                remote.push(SIZE);
            }
            for (group, sent) in [
                (&mut local, &mut sent_local),
                (&mut remote, &mut sent_remote),
            ] {
                for left in group.iter_mut() {
                    let bytes = (RATE * STEP).min(*left);
                    *left -= bytes;
                    *sent += bytes;
                }
                group.retain(|left| *left > 0);
            }
            if now.is_multiple_of(interval) {
                let total = sent_local + sent_remote;
                let last = Previous {
                    seeder: true,
                    left: Some(0),
                    ..previous(announced, 0, at * 1000)
                };
                credited += compute_credit(
                    Some(&last),
                    total,
                    0,
                    now * 1000,
                    local.len() as u32,
                    DEFAULT_MAX_RATE_BYTES,
                )
                .uploaded;
                (announced, at) = (total, now);
            }
        }
        [sent_local, sent_remote, credited]
    }

    #[test]
    fn partner_downloads_widen_an_existing_ratio_gap() {
        println!("announce s, local/day, partner/day | credited share of all upload");
        for interval in [600, 1800, 3600] {
            for local in [0.2, 1.0, 5.0, 20.0, 100.0] {
                let mut shares = vec![];
                for remote in [0.0, 1.0, 20.0] {
                    let [here, there, credited] = ratio_gap(interval, local, remote);
                    assert!(credited <= here + there, "Never more than real upload");
                    let share = credited as f64 / (here + there) as f64;
                    println!(
                        "{interval:>4} {local:>5} {remote:>4} | {:>5.1}%",
                        share * 100.0
                    );
                    shares.push(share);
                }
                assert!(
                    shares[2] < shares[0],
                    "Partner downloads add uncredited upload"
                );
            }
        }
    }

    // Independent of any partner: the swarm is only looked at when the seeder
    // announces, so a download that ended since then no longer counts.
    #[test]
    fn upload_to_a_download_finished_between_announces_is_not_credited() {
        use crate::query::Event;
        use crate::swarms::{PeerUpdate, Swarms};
        let swarms = Swarms::default();
        let announce = |id: u8, uploaded, left, event, now| {
            swarms.announce(&PeerUpdate {
                info_hash: [1; 20],
                peer_id: [id; 20],
                owner: id.into(),
                ip: std::net::Ipv4Addr::LOCALHOST.into(),
                port: 6881,
                uploaded,
                downloaded: 0,
                left: Some(left),
                event,
                numwant: 50,
                clock: move || now,
            })
        };
        announce(1, 0, 0, Event::Started, 0);
        announce(2, 0, 4096 * MIB, Event::Started, 10_000);
        announce(2, 0, 0, Event::Completed, 500_000);
        let seeder = announce(1, 4096 * MIB, 0, Event::Update, 600_000);
        let credit = compute_credit(
            seeder.previous.as_ref(),
            4096 * MIB,
            0,
            seeder.now,
            seeder.other_leechers,
            DEFAULT_MAX_RATE_BYTES,
        );
        assert_eq!(credit.uploaded, 0);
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
        assert!(sets.users.iter().all(|users| users.is_empty()));
    }
}
