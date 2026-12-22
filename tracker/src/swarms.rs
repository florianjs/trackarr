//! In-memory swarms.
//!
//! Each swarm keeps seeders and leechers in two dense lists: counts are their
//! lengths, and a random window of peers is picked in O(numwant) even in
//! swarms of thousands. Swarms are sharded by info hash so announces on
//! different torrents do not contend on one lock.

use std::collections::{HashMap, HashSet};
use std::net::IpAddr;

use crate::config::Intervals;
use crate::dedupe::Dedupe;
use crate::peers::Peers;
use crate::query::{Event, Hash};
use crate::response::ResponsePeer;
use crate::shards::Shards;

#[cfg(test)]
const PEER_TTL_MS: u64 = 1800 * 1000;

/// Interned id of the user owning a peer
pub type Owner = u32;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Peer {
    pub owner: Owner,
    pub ip: IpAddr,
    pub port: u16,
    pub uploaded: u64,
    pub downloaded: u64,
    // Same representation as the snapshot. A byte array keeps the presence
    // flag without the padding of Option<u64> or a reserved counter value.
    pub left_le: Option<[u8; 8]>,
    pub updated_at: u64,
}

#[derive(Default)]
struct Swarm {
    seeders: Peers,
    leechers: Peers,
    owners: HashMap<Owner, OwnerState>,
    // Boxed: most swarms have nobody who just left.
    departures: Option<Box<[Departure; 2]>>,
}

/// A downloader that finished, stopped or expired. Keeping the latest two
/// distinct owners always leaves one that is not the account asking.
#[derive(Clone, Copy, Default)]
struct Departure {
    owner: Owner,
    at: u64,
    received: u64,
}

/// Downloaders of other accounts gone since a peer's previous announce, at
/// most two, with the bytes they reported receiving.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Departed {
    pub leechers: u32,
    /// One entry per account, so that each can be capped on its own
    pub received: [u64; 2],
}

/// All peers of a member on this torrent share a credit clock. When the
/// last one leaves there is no baseline left to credit, so the clock can
/// go away with the tally instead of living in a separate expiring table.
#[derive(Clone, Copy, Default)]
struct OwnerState {
    seeders: u16,
    leechers: u16,
    // Keep (Owner, OwnerState) at 16 bytes even on 64-bit targets. The
    // timestamp is read by value, so no aligned reference is needed.
    claimed_at: [u8; 8],
}

fn tally(owners: &mut HashMap<Owner, OwnerState>, owner: Owner, seeder: bool, added: bool) {
    let entry = owners.entry(owner).or_default();
    let slot = if seeder {
        &mut entry.seeders
    } else {
        &mut entry.leechers
    };
    *slot = if added {
        slot.saturating_add(1)
    } else {
        slot.saturating_sub(1)
    };
    if entry.seeders == 0 && entry.leechers == 0 {
        owners.remove(&owner);
    }
}

impl Swarm {
    fn is_empty(&self) -> bool {
        self.seeders.len() == 0 && self.leechers.len() == 0
    }

    fn find_peer(&mut self, peer_id: &Hash, seeder: bool) -> Option<(&mut Peer, bool)> {
        // Most announces renew the same role. Still check the other list
        // for role changes and ownership conflicts before admitting a peer.
        let (first, other) = if seeder {
            (&mut self.seeders, &mut self.leechers)
        } else {
            (&mut self.leechers, &mut self.seeders)
        };
        first
            .get_mut(peer_id)
            .map(|p| (p, seeder))
            .or_else(|| other.get_mut(peer_id).map(|p| (p, !seeder)))
    }

    fn remove(&mut self, peer_id: &Hash) -> Option<(Peer, bool)> {
        let removed = self
            .seeders
            .swap_remove(peer_id)
            .map(|p| (p, true))
            .or_else(|| self.leechers.swap_remove(peer_id).map(|p| (p, false)));
        if let Some((peer, seeder)) = &removed {
            tally(&mut self.owners, peer.owner, *seeder, false);
        }
        removed
    }

    fn departed(&mut self, owner: Owner, at: u64, received: u64) {
        let slots = self.departures.get_or_insert_default();
        // Another session of the same account replaces its entry: never add
        // up its claims, or repeated restarts would inflate them.
        let index = match slots.iter().position(|d| d.at > 0 && d.owner == owner) {
            Some(index) => index,
            None => usize::from(slots[1].at < slots[0].at),
        };
        if slots[index].at <= at {
            slots[index] = Departure {
                owner,
                at,
                received,
            };
        }
    }

    fn departed_since(&self, since: u64, except: Owner) -> Departed {
        let mut out = Departed::default();
        for d in self.departures.iter().flat_map(|slots| slots.iter()) {
            if d.at > since && d.owner != except {
                out.received[out.leechers as usize] = d.received;
                out.leechers += 1;
            }
        }
        out
    }

    fn insert(&mut self, peer_id: Hash, peer: Peer, seeder: bool) {
        tally(&mut self.owners, peer.owner, seeder, true);
        if seeder {
            self.seeders.insert_new(peer_id, peer);
        } else {
            self.leechers.insert_new(peer_id, peer);
        }
    }

    fn counts(&self) -> (u32, u32) {
        (self.seeders.len() as u32, self.leechers.len() as u32)
    }

    /// Up to `numwant` peers other than `exclude`: leechers for a seeder, anyone for a leecher.
    fn select(&self, numwant: usize, exclude: &Hash, seeder: bool) -> Vec<ResponsePeer> {
        let available = self.leechers.len().min(numwant)
            + if seeder {
                0
            } else {
                self.seeders.len().min(numwant)
            };
        let mut out = Vec::with_capacity(available);
        if !seeder {
            take_window(&self.seeders, numwant, exclude, &mut out);
        }
        take_window(&self.leechers, numwant, exclude, &mut out);
        // Seeders first fills a leecher's list with seeders only; mix both instead
        if !seeder && out.len() > numwant {
            fastrand::shuffle(&mut out);
            out.truncate(numwant);
        }
        out
    }
}

/// A contiguous window starting at a random offset, wrapping around.
fn take_window(peers: &Peers, numwant: usize, exclude: &Hash, out: &mut Vec<ResponsePeer>) {
    let len = peers.len();
    if len == 0 {
        return;
    }
    let start = fastrand::usize(..len);
    let mut taken = 0;
    for i in 0..len {
        if taken == numwant {
            break;
        }
        let Some((peer_id, peer)) = peers.get_index((start + i) % len) else {
            continue;
        };
        if peer_id == exclude {
            continue;
        }
        out.push(ResponsePeer {
            peer_id: *peer_id,
            ip: peer.ip,
            port: peer.port,
        });
        taken += 1;
    }
}

struct Shard {
    swarms: HashMap<Hash, Swarm>,
    dedupe: Dedupe,
    /// Swarms whose counts changed since the last `take_dirty`
    dirty: HashSet<Hash>,
    // Lower bound on the next expiry. Renewals can leave an earlier bound,
    // but only a full sweep may move it forward. Zero also requests compaction.
    next_sweep_ms: u64,
}

impl Default for Shard {
    fn default() -> Self {
        Self {
            swarms: HashMap::new(),
            dedupe: Dedupe::default(),
            dirty: HashSet::new(),
            next_sweep_ms: u64::MAX,
        }
    }
}

pub struct PeerUpdate<C> {
    pub info_hash: Hash,
    pub peer_id: Hash,
    pub owner: Owner,
    pub ip: IpAddr,
    pub port: u16,
    pub uploaded: u64,
    pub downloaded: u64,
    pub left: Option<u64>,
    pub event: Event,
    pub numwant: usize,
    pub clock: C,
}

impl<C> PeerUpdate<C> {
    fn is_seeder(&self) -> bool {
        self.left == Some(0)
    }
}

/// State of the peer before this announce (live peers only)
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Previous {
    pub uploaded: u64,
    pub downloaded: u64,
    /// As last reported; `None` when it was missing or unreadable
    pub left: Option<u64>,
    pub updated_at: u64,
    pub seeder: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Applied {
    Updated,
    Removed,
    /// The peer id belongs to another user's peer: left untouched
    NotOwner,
    /// New peer refused: the user already has the maximum on this torrent
    TooManyPeers,
}

#[derive(Debug)]
pub struct Outcome {
    pub now: u64,
    pub previous: Option<Previous>,
    pub applied: Applied,
    /// Only accepted, non-duplicate announces can earn credit.
    pub account: bool,
    pub seed_seconds: u64,
    /// Leechers of other users, before the update: a user's own leechers
    /// cannot justify upload credit
    pub other_leechers: u32,
    /// Those that left since this peer's previous announce
    pub departed: Departed,
    pub seeders: u32,
    pub leechers: u32,
    pub peers: Vec<ResponsePeer>,
}

#[derive(Debug, Default, PartialEq)]
pub struct SwarmStats {
    pub torrents: u64,
    /// Peer entries (a client in 10 swarms counts 10 times)
    pub seeders: u64,
    pub leechers: u64,
    /// Torrents with at least one seeder
    pub seeded_torrents: u64,
    /// Distinct ip:port
    pub unique_peers: u64,
    pub unique_seeders: u64,
    /// Owner → (seeding, leeching) torrents
    pub users: HashMap<Owner, (u32, u32)>,
}

/// Default cap on one user's peers in one swarm (several clients or machines)
pub const DEFAULT_MAX_PEERS_PER_USER: u16 = 3;

pub struct Swarms {
    shards: Shards<Shard>,
    max_peers_per_user: u16,
    intervals: Intervals,
}

#[cfg(test)]
impl Default for Swarms {
    fn default() -> Self {
        Swarms::new(DEFAULT_MAX_PEERS_PER_USER)
    }
}

impl Swarms {
    #[cfg(test)]
    pub fn new(max_peers_per_user: u16) -> Self {
        Self::with_intervals(max_peers_per_user, Intervals::new(600, 600).unwrap())
    }

    pub fn with_intervals(max_peers_per_user: u16, intervals: Intervals) -> Self {
        Swarms {
            intervals,
            shards: Shards::default(),
            max_peers_per_user: max_peers_per_user.max(1),
        }
    }

    fn shard(&self, info_hash: &Hash) -> std::sync::MutexGuard<'_, Shard> {
        // Info hashes are SHA-1 output: the first byte is uniform enough
        self.shards.lock(info_hash[0] as usize)
    }

    pub fn purge_duplicates(&self, now: u64) {
        for mut shard in self.shards.iter() {
            shard.dedupe.purge(now);
        }
    }

    pub fn announce(&self, update: &PeerUpdate<impl Fn() -> u64>) -> Outcome {
        self.announce_observed(update, |_| {})
    }

    /// Keep a local presence index in the same order as stops and role changes.
    /// The observer runs under the shard lock and must never wait or do I/O.
    pub fn announce_observed(
        &self,
        update: &PeerUpdate<impl Fn() -> u64>,
        observe: impl FnOnce(&Outcome),
    ) -> Outcome {
        let mut guard = self.shard(&update.info_hash);
        // A stop can remove the last peer and its owner's credit boundary.
        // Sample time in lock order so a waiting restart cannot backdate it.
        let now = (update.clock)();
        let shard = &mut *guard;
        let swarm = shard.swarms.entry(update.info_hash).or_default();

        let seeder = update.is_seeder();
        let leechers = swarm.leechers.len() as u32;
        let owner = swarm.owners.get(&update.owner).copied().unwrap_or_default();
        let entry = swarm.find_peer(&update.peer_id, seeder);
        let present = entry.is_some();
        let existing = entry
            .as_ref()
            .filter(|(peer, seeder)| {
                now.saturating_sub(peer.updated_at) < self.intervals.ttl_ms(*seeder)
            })
            .map(|(peer, seeder)| {
                (
                    peer.owner,
                    Previous {
                        uploaded: peer.uploaded,
                        downloaded: peer.downloaded,
                        left: peer.left_le.map(u64::from_le_bytes),
                        updated_at: peer.updated_at,
                        seeder: *seeder,
                    },
                )
            });

        let other_leechers = match &existing {
            Some(_) => leechers.saturating_sub(u32::from(owner.leechers)),
            None => 0,
        };

        let since = existing.as_ref().map(|(_, previous)| previous.updated_at);

        // A stale entry under the same peer id is replaced whoever owned it
        let not_owner = matches!(&existing, Some((owner, _)) if *owner != update.owner);
        let is_new = existing.is_none();
        let previous = existing.map(|(_, previous)| previous);

        let make_peer = || Peer {
            owner: update.owner,
            ip: update.ip,
            port: update.port,
            uploaded: update.uploaded,
            downloaded: update.downloaded,
            left_le: update.left.map(u64::to_le_bytes),
            updated_at: now,
        };
        let applied = if not_owner {
            Applied::NotOwner
        } else if update.event == Event::Stopped {
            if let Some((_, was_seeder)) = swarm.remove(&update.peer_id) {
                if !was_seeder && !is_new {
                    swarm.departed(update.owner, now, update.downloaded);
                }
                shard.next_sweep_ms = 0;
                shard.dirty.insert(update.info_hash);
            }
            Applied::Removed
        } else if let Some((peer, role)) = entry
            && !is_new
            && role == seeder
        {
            // Same live owner and role. Reuse the authorized slot under
            // this shard lock instead of scanning or hashing the id again.
            *peer = make_peer();
            Applied::Updated
        } else {
            let counts = swarm.counts();
            if present {
                if let Some((_, false)) = swarm.remove(&update.peer_id)
                    && !is_new
                    && seeder
                {
                    swarm.departed(update.owner, now, update.downloaded);
                }
                shard.next_sweep_ms = 0;
            }
            let full = is_new
                && swarm.owners.get(&update.owner).is_some_and(|o| {
                    o.seeders.saturating_add(o.leechers) >= self.max_peers_per_user
                });
            let applied = if full {
                Applied::TooManyPeers
            } else {
                swarm.insert(update.peer_id, make_peer(), seeder);
                Applied::Updated
            };
            if swarm.counts() != counts {
                shard.dirty.insert(update.info_hash);
            }
            applied
        };

        if applied == Applied::Updated {
            let deadline = now.saturating_add(self.intervals.ttl_ms(seeder));
            shard.next_sweep_ms = shard.next_sweep_ms.min(deadline);
        }

        // Claim in the same critical section as the peer update. A stop
        // still earns up to now, even when it removed the last peer.
        let account = matches!(applied, Applied::Updated | Applied::Removed)
            && shard
                .dedupe
                .claim(&update.info_hash, &update.peer_id, update.event, now);
        let mut seed_seconds = 0;
        if let Some(previous) = &previous
            && !not_owner
        {
            let mut claimed = u64::from_ne_bytes(owner.claimed_at);
            if account && seeder {
                let elapsed = now.saturating_sub(previous.updated_at.max(claimed)) / 1000;
                // Long intervals can keep a peer alive for over an hour.
                // Cap credit but advance the clock through the entire window.
                seed_seconds = elapsed.min(crate::credit::MAX_ACCRUAL_SECONDS);
                claimed = claimed.max(now);
            }
            // A role change can remove and recreate the tally.
            if let Some(current) = swarm.owners.get_mut(&update.owner) {
                current.claimed_at = claimed.to_ne_bytes();
            }
        }

        let peers =
            if update.numwant == 0 || matches!(applied, Applied::Removed | Applied::TooManyPeers) {
                Vec::new()
            } else {
                swarm.select(update.numwant, &update.peer_id, seeder)
            };
        let (seeders, leechers) = swarm.counts();
        let departed = since.map_or_else(Departed::default, |since| {
            swarm.departed_since(since, update.owner)
        });

        if swarm.is_empty() {
            shard.swarms.remove(&update.info_hash);
        }

        let outcome = Outcome {
            now,
            previous,
            applied,
            account,
            seed_seconds,
            other_leechers,
            departed,
            seeders,
            leechers,
            peers,
        };
        observe(&outcome);
        outcome
    }

    /// (seeders, leechers), zero for unknown swarms
    pub fn counts(&self, info_hash: &Hash) -> (u32, u32) {
        self.shard(info_hash)
            .swarms
            .get(info_hash)
            .map_or((0, 0), Swarm::counts)
    }

    /// Drop a swarm entirely (torrent deleted)
    pub fn remove_swarm(&self, info_hash: &Hash) {
        let mut shard = self.shard(info_hash);
        if shard.swarms.remove(info_hash).is_some() {
            shard.dirty.insert(*info_hash);
        }
    }

    /// Remove peers older than the TTL and empty swarms.
    pub fn expire(&self, now: u64) -> usize {
        let mut expired = 0;
        for mut guard in self.shards.iter() {
            let shard = &mut *guard;
            if now < shard.next_sweep_ms {
                continue;
            }
            let mut next = u64::MAX;
            shard.swarms.retain(|info_hash, swarm| {
                let before = swarm.counts();
                let mut gone = Vec::new();
                let owners = &mut swarm.owners;
                for (peers, seeder) in [(&mut swarm.seeders, true), (&mut swarm.leechers, false)] {
                    let ttl = self.intervals.ttl_ms(seeder);
                    peers.retain(|peer| {
                        let live = now.saturating_sub(peer.updated_at) < ttl;
                        if live {
                            next = next.min(peer.updated_at.saturating_add(ttl));
                        } else {
                            tally(owners, peer.owner, seeder, false);
                            if !seeder {
                                gone.push((peer.owner, peer.updated_at, peer.downloaded));
                            }
                            expired += 1;
                        }
                        live
                    });
                }
                // Present up to its last announce, not until this sweep.
                for (owner, at, received) in gone {
                    swarm.departed(owner, at, received);
                }
                // Either role may still announce for an interval that began
                // before the departure.
                let ttl = self
                    .intervals
                    .ttl_ms(true)
                    .max(self.intervals.ttl_ms(false));
                let oldest = now.saturating_sub(ttl);
                if let Some(slots) = &swarm.departures
                    && slots.iter().all(|d| d.at < oldest)
                {
                    swarm.departures = None;
                }
                if swarm.counts() != before {
                    shard.dirty.insert(*info_hash);
                }
                !swarm.is_empty()
            });
            shard.next_sweep_ms = next;
        }
        expired
    }

    /// Live peers of a swarm with their seeder flag (internal API)
    pub fn peers(&self, info_hash: &Hash) -> Vec<(Peer, bool)> {
        let shard = self.shard(info_hash);
        let Some(swarm) = shard.swarms.get(info_hash) else {
            return Vec::new();
        };
        swarm
            .seeders
            .values()
            .map(|p| (p.clone(), true))
            .chain(swarm.leechers.values().map(|p| (p.clone(), false)))
            .collect()
    }

    /// (swarms, seeders, leechers): cheap, no peer walk
    pub fn totals(&self) -> (u64, u64, u64) {
        let mut totals = (0, 0, 0);
        for shard in self.shards.iter() {
            totals.0 += shard.swarms.len() as u64;
            for swarm in shard.swarms.values() {
                let (seeders, leechers) = swarm.counts();
                totals.1 += u64::from(seeders);
                totals.2 += u64::from(leechers);
            }
        }
        totals
    }

    /// At shutdown the listener is drained. Visit in place instead of
    /// duplicating the whole peer table to write the snapshot.
    pub fn visit_peers(
        &self,
        mut visit: impl FnMut(&Hash, &Hash, &Peer, bool) -> std::io::Result<()>,
    ) -> std::io::Result<()> {
        for shard in self.shards.iter() {
            for (info_hash, swarm) in &shard.swarms {
                for (peers, seeder) in [(&swarm.seeders, true), (&swarm.leechers, false)] {
                    for (id, peer) in peers.iter() {
                        visit(info_hash, id, peer, seeder)?;
                    }
                }
            }
        }
        Ok(())
    }

    /// Put back a peer from a snapshot
    pub fn restore(&self, info_hash: Hash, peer_id: Hash, peer: Peer, seeder: bool) {
        let mut guard = self.shard(&info_hash);
        let shard = &mut *guard;
        let swarm = shard.swarms.entry(info_hash).or_default();
        if swarm.remove(&peer_id).is_some() {
            shard.next_sweep_ms = 0;
        }
        let deadline = peer
            .updated_at
            .saturating_add(self.intervals.ttl_ms(seeder));
        shard.next_sweep_ms = shard.next_sweep_ms.min(deadline);
        swarm.insert(peer_id, peer, seeder);
        shard.dirty.insert(info_hash);
    }

    /// Flag swarms again after a failed publish
    pub fn mark_dirty(&self, info_hashes: impl IntoIterator<Item = Hash>) {
        for info_hash in info_hashes {
            self.shard(&info_hash).dirty.insert(info_hash);
        }
    }

    /// Counts of every swarm (full resync of the published counters)
    pub fn resync_counts(&self, initial: bool) -> Vec<(Hash, (u32, u32))> {
        let mut out = Vec::new();
        for mut shard in self.shards.iter() {
            // Until the first successful snapshot, only full syncs can publish.
            // Later, keep pending patches in case the full sync fails.
            if initial {
                shard.dirty.clear();
            }
            out.extend(shard.swarms.iter().map(|(h, s)| (*h, s.counts())));
        }
        out
    }

    /// Site-wide numbers and per-user activity, one shard lock at a time
    pub fn stats(&self) -> SwarmStats {
        let mut stats = SwarmStats::default();
        // One entry per endpoint. The flag is true if it seeds any torrent.
        let mut unique: HashMap<(IpAddr, u16), bool> = HashMap::new();
        for shard in self.shards.iter() {
            for swarm in shard.swarms.values() {
                let (seeders, leechers) = swarm.counts();
                stats.torrents += 1;
                stats.seeders += u64::from(seeders);
                stats.leechers += u64::from(leechers);
                if seeders > 0 {
                    stats.seeded_torrents += 1;
                }
                for peer in swarm.seeders.values() {
                    if unique.insert((peer.ip, peer.port), true) != Some(true) {
                        stats.unique_seeders += 1;
                    }
                    stats.users.entry(peer.owner).or_default().0 += 1;
                }
                for peer in swarm.leechers.values() {
                    unique.entry((peer.ip, peer.port)).or_insert(false);
                    stats.users.entry(peer.owner).or_default().1 += 1;
                }
            }
        }
        stats.unique_peers = unique.len() as u64;
        stats
    }

    /// Swarms whose counts changed since the last call, with their current counts
    pub fn take_dirty(&self) -> Vec<(Hash, (u32, u32))> {
        let mut out = Vec::new();
        for mut guard in self.shards.iter() {
            let shard = &mut *guard;
            for info_hash in shard.dirty.drain() {
                let counts = shard.swarms.get(&info_hash).map_or((0, 0), Swarm::counts);
                out.push((info_hash, counts));
            }
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const HASH: Hash = [1; 20];

    #[test]
    fn compact_counters_keep_the_full_range() {
        assert!(size_of::<Peer>() <= 56);
        assert!(size_of::<(Owner, OwnerState)>() <= 16);
        let swarms = Swarms::default();
        let mut previous = None;
        for (i, left) in [None, Some(u64::MAX), Some(0), Some(1), None]
            .into_iter()
            .enumerate()
        {
            let result = swarms.announce(&update(1, 1, left, Event::Update, (i as u64 + 1) * 5000));
            assert_eq!(result.applied, Applied::Updated);
            assert_eq!(result.previous.map(|p| p.left), previous);
            previous = Some(left);
        }
    }

    fn update(
        peer: u8,
        owner: Owner,
        left: Option<u64>,
        event: Event,
        now: u64,
    ) -> PeerUpdate<impl Fn() -> u64> {
        timed_update(peer, owner, left, event, move || now)
    }

    fn timed_update<C>(
        peer: u8,
        owner: Owner,
        left: Option<u64>,
        event: Event,
        clock: C,
    ) -> PeerUpdate<C> {
        PeerUpdate {
            info_hash: HASH,
            peer_id: [peer; 20],
            owner,
            ip: format!("10.0.0.{peer}").parse().unwrap(),
            port: 6881,
            uploaded: 100 * u64::from(peer),
            downloaded: 0,
            left,
            event,
            numwant: 50,
            clock,
        }
    }

    #[test]
    fn seed_time_accrues_once_per_user_and_torrent() {
        let swarms = Swarms::default();
        for (peer, owner) in [(1, 1), (2, 1), (3, 2)] {
            swarms.announce(&update(peer, owner, Some(0), Event::Started, 0));
        }
        let announce =
            |peer, owner, event, now| swarms.announce(&update(peer, owner, Some(0), event, now));
        assert_eq!(announce(1, 1, Event::Update, 600_000).seed_seconds, 600);
        assert!(!announce(1, 1, Event::Update, 601_000).account);
        assert_eq!(announce(2, 1, Event::Update, 630_000).seed_seconds, 30);
        assert_eq!(announce(3, 2, Event::Update, 630_000).seed_seconds, 630);
        assert_eq!(announce(2, 1, Event::Stopped, 660_000).seed_seconds, 30);
        assert_eq!(announce(1, 1, Event::Stopped, 690_000).seed_seconds, 30);
        assert_eq!(announce(1, 1, Event::Started, 700_000).seed_seconds, 0);
        assert_eq!(announce(1, 1, Event::Update, 710_000).seed_seconds, 10);
    }

    #[test]
    fn restart_after_last_stop_uses_the_locked_clock() {
        let swarms = Swarms::default();
        swarms.announce(&update(1, 1, Some(0), Event::Started, 0));
        let clock = std::cell::Cell::new(599_000);
        let restart = timed_update(2, 1, Some(0), Event::Started, || {
            assert!(swarms.shards.is_locked(HASH[0] as usize));
            clock.get()
        });
        let stopped = swarms.announce(&update(1, 1, Some(0), Event::Stopped, 600_000));
        assert_eq!(stopped.seed_seconds, 600);
        clock.set(600_000);
        assert_eq!(swarms.announce(&restart).now, 600_000);
        let renewal = swarms.announce(&update(2, 1, Some(0), Event::Update, 1_199_000));
        assert_eq!(renewal.seed_seconds, 599);
    }

    #[test]
    fn concurrent_announces_do_not_double_credit() {
        let swarms = Swarms::default();
        for peer in 1..=3 {
            swarms.announce(&update(peer, 1, Some(0), Event::Started, 0));
        }
        let seconds = std::thread::scope(|scope| {
            let handles: Vec<_> = (1..=3)
                .map(|peer| {
                    let swarms = &swarms;
                    scope.spawn(move || {
                        swarms
                            .announce(&update(peer, 1, Some(0), Event::Update, 600_000))
                            .seed_seconds
                    })
                })
                .collect();
            handles.into_iter().map(|h| h.join().unwrap()).sum::<u64>()
        });
        assert_eq!(seconds, 600);
        assert_eq!(swarms.counts(&HASH), (3, 0));
    }

    #[test]
    fn owner_clock_is_local_to_a_torrent_and_survives_role_changes() {
        let swarms = Swarms::default();
        let other = |at, event| {
            let mut req = update(1, 7, Some(0), event, at);
            req.info_hash = [65; 20]; // Same lock, different torrent
            swarms.announce(&req)
        };
        other(0, Event::Started);
        swarms.announce(&update(1, 7, Some(0), Event::Started, 0));
        swarms.announce(&update(2, 7, Some(1), Event::Started, 0));
        swarms.announce(&update(1, 7, Some(0), Event::Update, 600_000));
        let finished = swarms.announce(&update(2, 7, Some(0), Event::Completed, 610_000));
        assert_eq!(finished.seed_seconds, 10);
        assert_eq!(other(610_000, Event::Update).seed_seconds, 610);
        assert!(
            !swarms
                .announce(&update(1, 8, Some(0), Event::Update, 620_000))
                .account
        );
        assert_eq!(
            swarms
                .announce(&update(1, 7, Some(0), Event::Update, 620_000))
                .seed_seconds,
            10
        );
    }

    #[test]
    fn first_announce_has_no_previous() {
        let swarms = Swarms::default();
        let out = swarms.announce(&update(1, 1, Some(10), Event::Started, 1000));
        assert_eq!(out.previous, None);
        assert_eq!(out.applied, Applied::Updated);
        assert_eq!((out.seeders, out.leechers), (0, 1));
        assert!(out.peers.is_empty(), "never returns the peer itself");
    }

    #[test]
    fn update_returns_previous_and_flips_to_seeder() {
        let swarms = Swarms::default();
        swarms.announce(&update(1, 1, Some(10), Event::Started, 1000));
        swarms.announce(&update(2, 2, Some(10), Event::Started, 1000));
        let out = swarms.announce(&update(1, 1, Some(0), Event::Completed, 5000));
        assert_eq!(
            out.previous,
            Some(Previous {
                uploaded: 100,
                downloaded: 0,
                left: Some(10),
                updated_at: 1000,
                seeder: false
            })
        );
        assert_eq!(out.other_leechers, 1);
        assert_eq!((out.seeders, out.leechers), (1, 1));
        assert_eq!(swarms.counts(&HASH), (1, 1));
    }

    #[test]
    fn seeders_only_get_leechers() {
        let swarms = Swarms::default();
        swarms.announce(&update(1, 1, Some(0), Event::Started, 0));
        swarms.announce(&update(2, 2, Some(0), Event::Started, 0));
        swarms.announce(&update(3, 3, Some(5), Event::Started, 0));
        let out = swarms.announce(&update(1, 1, Some(0), Event::Update, 10));
        assert_eq!(out.peers.len(), 1);
        assert_eq!(out.peers[0].peer_id, [3; 20]);

        let out = swarms.announce(&update(3, 3, Some(5), Event::Update, 10));
        assert_eq!(out.peers.len(), 2);
    }

    #[test]
    fn large_swarm_survives_expiry_compaction_and_regrowth() {
        let swarms = Swarms::default();
        for cycle in 0..2 {
            let start = cycle * PEER_TTL_MS;
            for id in 1..=100 {
                swarms.announce(&update(id, id.into(), Some(0), Event::Started, start));
            }
            assert_eq!(swarms.counts(&HASH), (100, 0));
            let out = swarms.announce(&update(100, 100, Some(1), Event::Update, start + 1));
            assert_eq!((out.seeders, out.leechers), (99, 1));
            assert_eq!(out.peers.len(), 50);
            for id in 1..=10 {
                let renewed =
                    swarms.announce(&update(id, id.into(), Some(0), Event::Update, start + 5000));
                assert_eq!(renewed.seed_seconds, 5);
            }
            assert_eq!(swarms.expire(start + PEER_TTL_MS), 89);
            assert_eq!(swarms.counts(&HASH), (10, 1));
            let out = swarms.announce(&update(
                100,
                100,
                Some(1),
                Event::Stopped,
                start + PEER_TTL_MS,
            ));
            assert_eq!(out.applied, Applied::Removed);
            assert_eq!(swarms.stats().users.len(), 10);
            let mut ids = Vec::new();
            swarms
                .visit_peers(|_, id, peer, seeder| {
                    assert!(seeder);
                    assert_eq!(peer.owner, u32::from(id[0]));
                    ids.push(id[0]);
                    Ok(())
                })
                .unwrap();
            ids.sort_unstable();
            assert_eq!(ids, (1..=10).collect::<Vec<_>>());
        }
    }

    #[test]
    fn zero_numwant_keeps_counts_and_credit_without_returning_addresses() {
        let swarms = Swarms::default();
        swarms.announce(&update(1, 1, Some(0), Event::Started, 0));
        swarms.announce(&update(2, 2, Some(1), Event::Started, 0));
        for (peer, left) in [(1, 0), (2, 1)] {
            let mut req = update(peer, u32::from(peer), Some(left), Event::Update, 600_000);
            req.numwant = 0;
            let out = swarms.announce(&req);
            assert!(out.peers.is_empty());
            assert!(out.account);
            assert_eq!(out.seed_seconds, if left == 0 { 600 } else { 0 });
            assert_eq!((out.seeders, out.leechers), (1, 1));
        }
    }

    #[test]
    fn numwant_limits_and_mixes() {
        let swarms = Swarms::default();
        for peer in 1..=40 {
            let left = if peer % 2 == 0 { Some(0) } else { Some(1) };
            swarms.announce(&update(peer, u32::from(peer), left, Event::Started, 0));
        }
        let mut req = update(41, 41, Some(1), Event::Started, 0);
        req.numwant = 10;
        let out = swarms.announce(&req);
        assert_eq!(out.peers.len(), 10);
        let unique: HashSet<_> = out.peers.iter().map(|p| p.peer_id).collect();
        assert_eq!(unique.len(), 10);
        assert!(!unique.contains(&[41; 20]));
    }

    #[test]
    fn stopped_removes_peer_and_empty_swarm() {
        let swarms = Swarms::default();
        swarms.announce(&update(1, 1, Some(10), Event::Started, 0));
        swarms.take_dirty();
        let out = swarms.announce(&update(1, 1, Some(10), Event::Stopped, 10));
        assert_eq!(out.applied, Applied::Removed);
        assert!(out.previous.is_some());
        assert!(out.peers.is_empty());
        assert_eq!(swarms.counts(&HASH), (0, 0));
        assert_eq!(swarms.take_dirty(), vec![(HASH, (0, 0))]);
    }

    #[test]
    fn other_users_peer_is_not_overwritten() {
        let swarms = Swarms::default();
        swarms.announce(&update(1, 1, Some(10), Event::Started, 0));
        let out = swarms.announce(&update(1, 2, Some(0), Event::Update, 10));
        assert_eq!(out.applied, Applied::NotOwner);
        assert_eq!(swarms.counts(&HASH), (0, 1));
        let out = swarms.announce(&update(1, 2, Some(0), Event::Stopped, 10));
        assert_eq!(out.applied, Applied::NotOwner);
        assert_eq!(swarms.counts(&HASH), (0, 1));
    }

    #[test]
    fn renewals_reuse_only_the_live_owners_slot_in_both_list_sizes() {
        for count in [8u8, 64] {
            let swarms = Swarms::default();
            for peer in 1..=count * 2 {
                let role = Some(u64::from(peer % 2));
                swarms.announce(&update(peer, peer.into(), role, Event::Started, 0));
            }
            swarms.take_dirty();
            for id in [count * 2 - 1, count * 2] {
                let role = u64::from(id % 2);
                for wanted in [0, 1] {
                    let denied = swarms.announce(&update(id, 500, Some(wanted), Event::Update, 1));
                    assert_eq!(denied.applied, Applied::NotOwner);
                }
                let mut same = update(id, id.into(), Some(role), Event::Update, 5000);
                same.uploaded += 42;
                let renewed = swarms.announce(&same);
                assert_eq!(renewed.applied, Applied::Updated);
                assert_eq!(renewed.previous.unwrap().uploaded, same.uploaded - 42);
                assert_eq!(renewed.other_leechers, u32::from(count) - role as u32);
                assert!(swarms.take_dirty().is_empty());
                let change = update(id, id.into(), Some(1 - role), Event::Update, 10000);
                assert_eq!(
                    swarms.announce(&change).previous.unwrap().uploaded,
                    same.uploaded
                );
                let back = update(id, id.into(), Some(role), Event::Update, 15000);
                assert_eq!(swarms.announce(&back).applied, Applied::Updated);
                assert_eq!(swarms.counts(&HASH), (count.into(), count.into()));
                swarms.take_dirty();
            }
        }
    }

    #[test]
    fn long_live_renewals_keep_up_to_one_hour_of_seed_credit() {
        for (elapsed, expected) in [(3600, 3600), (3900, 3600), (4200, 0)] {
            let swarms = Swarms::with_intervals(3, Intervals::new(600, 3600).unwrap());
            swarms.announce(&update(1, 1, Some(0), Event::Started, 0));
            let renewed = swarms.announce(&update(1, 1, Some(0), Event::Update, elapsed * 1000));
            assert_eq!(renewed.seed_seconds, expected);
            let next = swarms.announce(&update(1, 1, Some(0), Event::Update, (elapsed + 5) * 1000));
            assert_eq!(next.seed_seconds, 5);
        }
    }

    #[test]
    fn longer_seed_interval_preserves_credit_without_extending_downloads() {
        let intervals = Intervals::new(600, 1800).unwrap();
        assert_eq!(intervals.seconds(true), 1800);
        assert_eq!(intervals.seconds(false), 600);
        assert_eq!(intervals.longest(), 1800);
        assert!(Intervals::new(0, 600).is_err());
        assert!(Intervals::new(600, 0).is_err());
        let swarms = Swarms::with_intervals(3, intervals);
        swarms.announce(&update(1, 1, Some(0), Event::Started, 0));
        swarms.announce(&update(2, 2, Some(1), Event::Started, 0));
        assert_eq!(swarms.expire(1_801_000), 1);
        let fresh = swarms.announce(&update(1, 1, Some(0), Event::Update, 1_805_000));
        assert_eq!(fresh.seed_seconds, 1805);
        assert_eq!(swarms.expire(1_805_000 + 2_400_000), 1);
    }

    #[test]
    fn stale_peer_counts_as_new_and_can_be_taken_over() {
        let swarms = Swarms::default();
        swarms.announce(&update(1, 1, Some(10), Event::Started, 0));
        let out = swarms.announce(&update(1, 2, Some(10), Event::Started, PEER_TTL_MS));
        assert_eq!(out.previous, None);
        assert_eq!(out.applied, Applied::Updated);
        assert_eq!(swarms.counts(&HASH), (0, 1));
    }

    #[test]
    fn renewal_keeps_the_old_bound_until_a_sweep() {
        let swarms = Swarms::default();
        swarms.announce(&update(1, 1, Some(0), Event::Started, 0));
        swarms.announce(&update(1, 1, Some(0), Event::Update, 5000));
        assert_eq!(swarms.shard(&HASH).next_sweep_ms, PEER_TTL_MS);
        assert_eq!(swarms.expire(PEER_TTL_MS), 0);
        assert_eq!(swarms.shard(&HASH).next_sweep_ms, PEER_TTL_MS + 5000);
        assert_eq!(swarms.expire(PEER_TTL_MS + 4999), 0);
        assert_eq!(swarms.expire(PEER_TTL_MS + 5000), 1);
        assert_eq!(swarms.shard(&HASH).next_sweep_ms, u64::MAX);
    }

    #[test]
    fn earlier_deadlines_from_downloads_and_restores_are_honored() {
        let swarms = Swarms::with_intervals(3, Intervals::new(600, 1800).unwrap());
        swarms.announce(&update(1, 1, Some(0), Event::Started, 5000));
        swarms.announce(&update(2, 2, Some(1), Event::Started, 6000));
        assert_eq!(swarms.shard(&HASH).next_sweep_ms, 1_806_000);
        let peer = Peer {
            owner: 3,
            ip: "10.0.0.3".parse().unwrap(),
            port: 6881,
            uploaded: 0,
            downloaded: 0,
            left_le: Some(1u64.to_le_bytes()),
            updated_at: 1000,
        };
        swarms.restore(HASH, [3; 20], peer, false);
        assert_eq!(swarms.expire(1_801_000), 1);
        assert_eq!(swarms.expire(1_806_000), 1);
        assert_eq!(swarms.expire(2_405_000), 1);
    }

    #[test]
    fn expire_drops_old_peers() {
        let swarms = Swarms::default();
        swarms.announce(&update(1, 1, Some(0), Event::Started, 0));
        swarms.announce(&update(2, 2, Some(10), Event::Started, PEER_TTL_MS));
        swarms.take_dirty();
        let expired = swarms.expire(PEER_TTL_MS + 1);
        assert_eq!(expired, 1);
        assert_eq!(swarms.counts(&HASH), (0, 1));
        assert_eq!(swarms.take_dirty(), vec![(HASH, (0, 1))]);
        swarms.expire(PEER_TTL_MS * 3);
        assert_eq!(swarms.counts(&HASH), (0, 0));
    }

    #[test]
    fn stats_count_unique_endpoints_and_users() {
        let swarms = Swarms::default();
        swarms.announce(&update(1, 1, Some(0), Event::Started, 0));
        swarms.announce(&update(2, 2, Some(10), Event::Started, 0));
        // Same client (ip:port) seeding a second torrent
        let mut other = update(1, 1, Some(0), Event::Started, 0);
        other.info_hash = [2; 20];
        swarms.announce(&other);

        let stats = swarms.stats();
        assert_eq!(stats.torrents, 2);
        assert_eq!((stats.seeders, stats.leechers), (2, 1));
        assert_eq!(stats.seeded_torrents, 2);
        assert_eq!((stats.unique_peers, stats.unique_seeders), (2, 1));
        assert_eq!(stats.users[&1], (2, 0));
        assert_eq!(stats.users[&2], (0, 1));

        let mut all = swarms.resync_counts(false);
        all.sort();
        assert_eq!(all, vec![(HASH, (1, 1)), ([2; 20], (1, 0))]);
    }

    #[test]
    fn caps_peers_per_user() {
        let swarms = Swarms::new(2);
        swarms.announce(&update(1, 7, Some(10), Event::Started, 0));
        swarms.announce(&update(2, 7, Some(10), Event::Started, 0));
        let out = swarms.announce(&update(3, 7, Some(10), Event::Started, 0));
        assert_eq!(out.applied, Applied::TooManyPeers);
        assert!(out.peers.is_empty());
        assert_eq!(swarms.counts(&HASH), (0, 2));
        // Known peers keep announcing, other users are not affected
        let out = swarms.announce(&update(1, 7, Some(0), Event::Update, 10));
        assert_eq!(out.applied, Applied::Updated);
        let out = swarms.announce(&update(4, 8, Some(10), Event::Started, 10));
        assert_eq!(out.applied, Applied::Updated);
        // A stopped peer frees a slot
        swarms.announce(&update(2, 7, Some(10), Event::Stopped, 20));
        let out = swarms.announce(&update(3, 7, Some(10), Event::Started, 20));
        assert_eq!(out.applied, Applied::Updated);
    }

    #[test]
    fn expired_peers_free_slots() {
        let swarms = Swarms::new(1);
        swarms.announce(&update(1, 7, Some(10), Event::Started, 0));
        swarms.expire(PEER_TTL_MS + 1);
        let out = swarms.announce(&update(2, 7, Some(10), Event::Started, PEER_TTL_MS + 2));
        assert_eq!(out.applied, Applied::Updated);
    }

    #[test]
    fn own_leechers_do_not_justify_upload() {
        let swarms = Swarms::default();
        // One user seeds and leeches the same torrent from two clients
        swarms.announce(&update(1, 7, Some(0), Event::Started, 0));
        swarms.announce(&update(2, 7, Some(10), Event::Started, 0));
        let out = swarms.announce(&update(1, 7, Some(0), Event::Update, 10));
        assert_eq!(out.other_leechers, 0);
        // Another user's leecher counts
        swarms.announce(&update(3, 8, Some(10), Event::Started, 10));
        let out = swarms.announce(&update(1, 7, Some(0), Event::Update, 20));
        assert_eq!(out.other_leechers, 1);
    }

    fn transfer(
        swarms: &Swarms,
        (peer, owner): (u8, Owner),
        left: u64,
        downloaded: u64,
        event: Event,
        now: u64,
    ) -> Outcome {
        swarms.announce(&PeerUpdate {
            downloaded,
            ..update(peer, owner, Some(left), event, now)
        })
    }

    #[test]
    fn a_download_finished_between_announces_counts_once() {
        let swarms = Swarms::default();
        let seed = |now| transfer(&swarms, (1, 1), 0, 0, Event::Update, now);
        seed(1000);
        transfer(&swarms, (2, 2), 100, 0, Event::Started, 2000);
        transfer(&swarms, (2, 2), 0, 100, Event::Completed, 500_000);
        let out = seed(601_000);
        assert_eq!(out.other_leechers, 0);
        assert_eq!(
            out.departed,
            Departed {
                leechers: 1,
                received: [100, 0]
            }
        );
        // Renewing the finished peer or announcing again adds nothing.
        transfer(&swarms, (2, 2), 0, 100, Event::Update, 700_000);
        assert_eq!(seed(1_201_000).departed, Departed::default());
        // A stopping seeder still gets its last interval.
        transfer(&swarms, (3, 3), 100, 0, Event::Started, 1_300_000);
        transfer(&swarms, (3, 3), 60, 40, Event::Stopped, 1_400_000);
        let last = transfer(&swarms, (1, 1), 0, 0, Event::Stopped, 1_500_000);
        assert_eq!(last.departed.received, [40, 0]);
    }

    #[test]
    fn departures_cannot_be_farmed() {
        let swarms = Swarms::default();
        let seed = |now| transfer(&swarms, (1, 1), 0, 0, Event::Update, now);
        seed(1000);
        // The seeder's own second client never counts.
        transfer(&swarms, (2, 1), 100, 0, Event::Started, 2000);
        transfer(&swarms, (2, 1), 0, 100, Event::Completed, 5000);
        assert_eq!(seed(10_000).departed, Departed::default());
        // One accomplice restarting keeps a single, latest claim.
        for round in 0..50 {
            let at = 11_000 + round * 6000;
            transfer(&swarms, (3, 2), 100, 0, Event::Started, at);
            transfer(&swarms, (3, 2), 0, 100, Event::Stopped, at + 3000);
        }
        let out = seed(400_000);
        assert_eq!(
            (out.departed.leechers, out.departed.received),
            (1, [100, 0])
        );
        // Many accounts are remembered as two.
        for id in 10..60 {
            let at = 401_000 + u64::from(id) * 1000;
            transfer(&swarms, (id, id.into()), 100, 0, Event::Started, at);
            transfer(&swarms, (id, id.into()), 0, 100, Event::Completed, at + 500);
        }
        let out = seed(600_000);
        assert_eq!(
            (out.departed.leechers, out.departed.received),
            (2, [100, 100])
        );
        // Nobody can end another account's session, and a stop without a
        // known download leaves no trace.
        transfer(&swarms, (70, 70), 100, 0, Event::Started, 601_000);
        let theft = transfer(&swarms, (70, 71), 0, 1 << 40, Event::Completed, 602_000);
        assert_eq!(theft.applied, Applied::NotOwner);
        transfer(&swarms, (72, 72), 100, 1 << 40, Event::Stopped, 603_000);
        assert_eq!(seed(700_000).departed, Departed::default());
        // A first announce has no interval to justify.
        transfer(&swarms, (70, 70), 0, 100, Event::Completed, 701_000);
        let fresh = transfer(&swarms, (80, 80), 0, 0, Event::Started, 702_000);
        assert_eq!(fresh.departed, Departed::default());
    }

    #[test]
    fn an_expired_download_counts_until_its_last_announce() {
        let swarms = Swarms::default();
        let seed = |now| transfer(&swarms, (1, 1), 0, 0, Event::Update, now);
        seed(1000);
        transfer(&swarms, (2, 2), 50, 50, Event::Started, 2000);
        seed(1_000_000);
        swarms.expire(2000 + PEER_TTL_MS);
        // It was last seen before the seeder's previous announce.
        assert_eq!(seed(2_000_000).departed, Departed::default());
        // Old entries are dropped by a later sweep.
        swarms.expire(2_000_000 + 2 * PEER_TTL_MS);
        let shard = swarms.shard(&HASH);
        assert!(shard.swarms.values().all(|s| s.departures.is_none()));
    }

    #[test]
    fn a_departure_outlives_the_shorter_of_two_intervals() {
        let swarms = Swarms::with_intervals(3, Intervals::new(3600, 600).unwrap());
        // A downloader that also uploads, on the long interval.
        transfer(&swarms, (1, 1), 100, 0, Event::Started, 1000);
        transfer(&swarms, (2, 2), 100, 0, Event::Started, 2000);
        transfer(&swarms, (2, 2), 0, 100, Event::Completed, 100_000);
        swarms.expire(1_900_001);
        let out = transfer(&swarms, (1, 1), 50, 50, Event::Update, 3_601_000);
        assert_eq!(out.other_leechers, 0);
        assert_eq!(out.departed.received, [100, 0]);
    }

    #[test]
    fn lists_peers_and_totals() {
        let swarms = Swarms::default();
        swarms.announce(&update(1, 1, Some(0), Event::Started, 0));
        swarms.announce(&update(2, 2, Some(10), Event::Started, 0));
        let mut peers = swarms.peers(&HASH);
        peers.sort_by_key(|(p, _)| p.owner);
        assert_eq!(peers.len(), 2);
        assert!(peers[0].1 && !peers[1].1);
        assert!(swarms.peers(&[9; 20]).is_empty());
        assert_eq!(swarms.totals(), (1, 1, 1));
        swarms.remove_swarm(&HASH);
        assert_eq!(swarms.totals(), (0, 0, 0));
    }

    #[test]
    fn initial_snapshot_clears_only_changes_already_captured() {
        let swarms = Swarms::default();
        swarms.announce(&update(1, 1, Some(0), Event::Started, 0));
        assert_eq!(swarms.resync_counts(true), vec![(HASH, (1, 0))]);
        assert!(swarms.take_dirty().is_empty());

        swarms.announce(&update(2, 2, Some(1), Event::Started, 1000));
        assert_eq!(swarms.resync_counts(false), vec![(HASH, (1, 1))]);
        assert_eq!(swarms.take_dirty(), vec![(HASH, (1, 1))]);

        swarms.announce(&update(1, 1, Some(0), Event::Stopped, 5000));
        swarms.announce(&update(2, 2, Some(1), Event::Stopped, 5000));
        assert!(swarms.resync_counts(false).is_empty());
        assert_eq!(swarms.take_dirty(), vec![(HASH, (0, 0))]);
    }

    #[test]
    fn mark_dirty_requeues() {
        let swarms = Swarms::default();
        swarms.announce(&update(1, 1, Some(10), Event::Started, 0));
        let dirty = swarms.take_dirty();
        swarms.mark_dirty(dirty.iter().map(|(h, _)| *h));
        assert_eq!(swarms.take_dirty(), dirty);
    }

    #[test]
    fn refresh_without_count_change_is_not_dirty() {
        let swarms = Swarms::default();
        swarms.announce(&update(1, 1, Some(10), Event::Started, 0));
        swarms.take_dirty();
        swarms.announce(&update(1, 1, Some(5), Event::Update, 10));
        assert!(swarms.take_dirty().is_empty());
    }
}
