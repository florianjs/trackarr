//! Volatile, direct-link discovery. No I/O, persistence, peer ownership or credit.
//! Only the lab can currently supply grants and samples. A grant authorizes
//! one local session and never originates from the public announce query.

use std::net::{IpAddr, SocketAddr};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock, RwLock};
use std::time::{Duration, Instant};

use crate::query::Hash;
use crate::response::ResponsePeer;
use crate::swarms::{Applied, Owner, PeerUpdate};

#[cfg(feature = "peer-lab")]
pub(crate) mod bridge;
#[cfg(feature = "peer-lab")]
mod observations;
#[cfg(test)]
mod tests;

const SHARDS: usize = 64;
const SLOTS: usize = 64;
const PER_LINK: usize = 32;
const PER_GROUP: usize = 16;
const PER_HASH: usize = 8;
const LIFETIME: Duration = Duration::from_secs(30);

/// Opaque local handles. Normalize epochs to this site's perspective before
/// admission. A new link generation or membership requires a new group.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) struct Scope {
    pub link: u128,
    pub group: u128,
    pub local_epoch: u128,
    pub remote_epoch: u128,
}

#[derive(Clone, Copy)]
pub(crate) struct Lease {
    pub scope: Scope,
    pub hash: Hash,
    pub checked: Instant,
    pub until: Instant,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) struct Endpoint {
    pub addr: SocketAddr,
    pub seed: bool,
}

// Keep the local identity entirely inside the index. It is never exported.
#[derive(Clone, Copy)]
struct Local {
    owner: Owner,
    peer_id: Hash,
    current: Option<Endpoint>,
    #[cfg(feature = "peer-lab")]
    interest: bridge::Interest,
    #[cfg(feature = "peer-lab")]
    observation: observations::Session,
}

#[derive(Clone, Copy)]
struct Entry<T> {
    lease: Lease,
    value: T,
}

struct Segment {
    // Only admission can grow these bounds. Holes after a removal are safe
    // and reused first. Ordinary announces skip the unused tail of each array.
    local_end: usize,
    remote_end: usize,
    local: [Option<Entry<Local>>; SLOTS],
    remote: [Option<Entry<Endpoint>>; SLOTS],
}

struct Bucket {
    segment: Mutex<Segment>,
    stale: AtomicBool,
}

struct Cache {
    since: Instant,
    buckets: Box<[Bucket]>,
}

pub(crate) struct Discovery {
    state: OnceLock<RwLock<Option<Cache>>>,
    // A negative lookup can skip the discovery locks. A positive bit never
    // authorizes a session. The exact hash, owner and peer id still have to match.
    local_prefixes: [AtomicU64; SHARDS],
    #[cfg(feature = "peer-lab")]
    pub observations: observations::Totals,
}

impl Default for Discovery {
    fn default() -> Self {
        Self {
            state: OnceLock::new(),
            local_prefixes: std::array::from_fn(|_| AtomicU64::new(0)),
            #[cfg(feature = "peer-lab")]
            observations: observations::Totals::default(),
        }
    }
}

fn shard(hash: Hash) -> usize {
    hash[0] as usize % SHARDS
}

fn prefix(hash: Hash) -> u64 {
    // The low six bits already select the bucket. Use the next six.
    1 << ((hash[0] >> 6) | ((hash[1] & 15) << 2))
}

// All entries are inline, including the two indexes. No growable maps or strings.
const _: () = assert!(size_of::<Discovery>() + size_of::<Bucket>() * SHARDS <= 2 * 1024 * 1024);

fn expire<T>(slots: &mut [Option<Entry<T>>], now: Instant) {
    for slot in slots {
        if slot.as_ref().is_some_and(|e| e.lease.until <= now) {
            *slot = None;
        }
    }
}

fn admit<T>(
    slots: &mut [Option<Entry<T>>],
    end: &mut usize,
    lease: Lease,
    value: T,
    same: impl Fn(&Entry<T>) -> bool,
) -> bool {
    let (mut link, mut group, mut hash) = (0, 0, 0);
    let mut free = None;
    for (index, slot) in slots.iter_mut().enumerate() {
        let Some(old) = slot else {
            free.get_or_insert(index);
            continue;
        };
        if old.lease.hash == lease.hash {
            if same(old) {
                if old.lease.checked >= lease.checked {
                    return false;
                }
                // A new decision never inherits the previous presence.
                *slot = None;
                free = Some(index);
                continue;
            }
            hash += 1;
        }
        if old.lease.scope.link == lease.scope.link {
            link += 1;
            if old.lease.scope.group == lease.scope.group {
                group += 1;
            }
        }
    }
    let Some(index) = free else { return false };
    if link >= PER_LINK || group >= PER_GROUP || hash >= PER_HASH {
        return false;
    }
    slots[index] = Some(Entry { lease, value });
    *end = (*end).max(index + 1);
    true
}

// Conservative admission for public unicast only. Normalize mapped IPv4
// before both filtering and comparison. Never retain a v6 interface index.
pub(crate) fn endpoint(ip: IpAddr, port: u16, seed: bool) -> Option<Endpoint> {
    let ip = ip.to_canonical();
    let allowed = match ip {
        IpAddr::V4(v4) => {
            let [a, b, c, _] = v4.octets();
            a != 0
                && a < 224
                && !v4.is_private()
                && !v4.is_loopback()
                && !v4.is_link_local()
                && !v4.is_documentation()
                && !matches!(
                    (a, b, c),
                    (100, 64..=127, _) | (192, 0, 0) | (192, 88, 99) | (198, 18..=19, _)
                )
        }
        IpAddr::V6(v6) => {
            let [a, b, ..] = v6.segments();
            (0x2000..=0x3fff).contains(&a)
                && !matches!(
                    (a, b),
                    (0x2001, 0..=0x1ff | 0xdb8) | (0x2002, _) | (0x3fff, 0..=0xfff)
                )
        }
    };
    #[cfg(feature = "peer-lab")]
    let allowed = allowed || bridge::synthetic(ip);
    (allowed && port != 0).then_some(Endpoint {
        addr: SocketAddr::new(ip, port),
        seed,
    })
}

impl Discovery {
    pub fn initialized(&self) -> bool {
        self.state.get().is_some()
    }

    pub fn invalidate(&self) {
        if let Some(lock) = self.state.get()
            && let Ok(mut state) = lock.write()
            && let Some(cache) = state.as_mut()
        {
            for (bucket, mask) in cache.buckets.iter_mut().zip(&self.local_prefixes) {
                if let Ok(segment) = bucket.segment.get_mut() {
                    segment.local.fill(None);
                    segment.remote.fill(None);
                    mask.store(0, Ordering::Release);
                }
            }
            cache.since = Instant::now();
        }
    }

    pub fn sweep(&self) {
        let Some(lock) = self.state.get() else { return };
        let Ok(state) = lock.try_read() else { return };
        let Some(cache) = state.as_ref() else { return };
        let now = Instant::now();
        for (bucket, mask) in cache.buckets.iter().zip(&self.local_prefixes) {
            if let Ok(mut segment) = bucket.segment.try_lock() {
                expire(&mut segment.local, now);
                expire(&mut segment.remote, now);
                // Rebuild under the same lock as grant admission. A stop or
                // close may leave a false positive until this sweep.
                let bits = segment.local[..segment.local_end]
                    .iter()
                    .flatten()
                    .fold(0, |bits, e| bits | prefix(e.lease.hash));
                mask.store(bits, Ordering::Release);
            }
        }
    }

    // No locks are held across awaits. A busy writer is always clearing or
    // replacing the whole cache. Missing a stop on a busy bucket invalidates
    // its local grants before the next reader can use them.
    fn with_segment<R: Default>(
        &self,
        hash: Hash,
        observing: bool,
        f: impl FnOnce(&mut Segment, Instant, Instant) -> R,
    ) -> R {
        let Some(lock) = self.state.get() else {
            return R::default();
        };
        let Ok(state) = lock.try_read() else {
            return R::default();
        };
        let Some(cache) = state.as_ref() else {
            return R::default();
        };
        let bucket = &cache.buckets[shard(hash)];
        let Ok(mut segment) = bucket.segment.try_lock() else {
            if observing {
                bucket.stale.store(true, Ordering::Release);
            }
            return R::default();
        };
        if bucket.stale.swap(false, Ordering::AcqRel) {
            segment.local.fill(None);
        }
        let result = f(&mut segment, cache.since, Instant::now());
        if bucket.stale.load(Ordering::Acquire) {
            R::default()
        } else {
            result
        }
    }

    pub fn observe_announce<C>(
        &self,
        update: &PeerUpdate<C>,
        outcome: &crate::swarms::Outcome,
        approved: bool,
        _rate: u64,
    ) -> bool {
        self.observe_entry(update, outcome.applied, approved, |_local| {
            #[cfg(feature = "peer-lab")]
            if _local.current.is_some_and(|p| p.seed) {
                self.observations
                    .record(&mut _local.observation, outcome, update.uploaded, _rate);
            }
        })
    }

    #[cfg(test)]
    pub fn observe<C>(&self, update: &PeerUpdate<C>, applied: Applied, approved: bool) -> bool {
        self.observe_entry(update, applied, approved, |_| {})
    }

    fn observe_entry<C>(
        &self,
        update: &PeerUpdate<C>,
        applied: Applied,
        approved: bool,
        before: impl FnOnce(&mut Local),
    ) -> bool {
        if !matches!(applied, Applied::Updated | Applied::Removed) {
            return false;
        }
        // Stay in swarm order. Stops and moderation changes always take the
        // full invalidation path, including its contention handling.
        if applied == Applied::Updated
            && approved
            && self.local_prefixes[shard(update.info_hash)].load(Ordering::Acquire)
                & prefix(update.info_hash)
                == 0
        {
            return false;
        }
        self.with_segment(update.info_hash, true, |segment, _, now| {
            let Some(slot) = segment.local[..segment.local_end].iter_mut().find(|slot| {
                slot.as_ref().is_some_and(|e| {
                    e.lease.hash == update.info_hash
                        && e.value.owner == update.owner
                        && e.value.peer_id == update.peer_id
                })
            }) else {
                return false;
            };
            let Some(entry) = slot else { return false };
            if approved && now < entry.lease.until {
                before(&mut entry.value);
            }
            if applied == Applied::Removed || !approved || now >= entry.lease.until {
                *slot = None;
                return false;
            }
            let current = endpoint(update.ip, update.port, update.left == Some(0));
            #[cfg(feature = "peer-lab")]
            if entry
                .value
                .current
                .is_some_and(|p| bridge::synthetic(p.addr.ip()))
                && current != entry.value.current
            {
                // Invalidate any outstanding offer before rebinding an address or role.
                *slot = None;
                return false;
            }
            entry.value.current = current;
            entry.value.current.is_some()
        })
    }

    /// Recheck after accounting, which may have yielded to a stop or revocation.
    pub fn select<C>(&self, update: &PeerUpdate<C>, local: &[ResponsePeer]) -> Vec<SocketAddr> {
        let limit = update.numwant.saturating_sub(local.len()).min(PER_HASH);
        self.with_segment(update.info_hash, false, |segment, _, now| {
            let Some(me) = endpoint(update.ip, update.port, update.left == Some(0)) else {
                return vec![];
            };
            let Some(grant) = segment.local[..segment.local_end]
                .iter()
                .flatten()
                .find(|e| {
                    e.lease.hash == update.info_hash
                        && e.value.owner == update.owner
                        && e.value.peer_id == update.peer_id
                        && e.value.current == Some(me)
                        && now < e.lease.until
                })
            else {
                return vec![];
            };
            let mut out = Vec::new();
            for e in segment.remote[..segment.remote_end].iter().flatten() {
                if out.len() == limit {
                    break;
                }
                let addr = e.value.addr;
                if e.lease.hash != update.info_hash
                    || e.lease.scope != grant.lease.scope
                    || now >= e.lease.until
                    || (me.seed && e.value.seed)
                    || me.addr == addr
                    || out.contains(&addr)
                    || local
                        .iter()
                        .any(|p| p.ip.to_canonical() == addr.ip() && p.port == addr.port())
                {
                    continue;
                }
                out.push(addr);
            }
            out
        })
    }
}

// In-process boundary for the future authenticated exchange. No production
// caller until a new consent notice and the ephemeral transport are in place.
#[cfg_attr(not(test), allow(dead_code))]
impl Discovery {
    pub fn set_enabled(&self, enabled: bool) {
        let lock = self.state.get_or_init(RwLock::default);
        let Ok(mut state) = lock.write() else { return };
        *state = None; // Drop the previous allocation before reserving another.
        for mask in &self.local_prefixes {
            mask.store(0, Ordering::Release);
        }
        *state = enabled.then(|| Cache {
            since: Instant::now(),
            buckets: (0..SHARDS)
                .map(|_| Bucket {
                    segment: Mutex::new(Segment {
                        local_end: 0,
                        remote_end: 0,
                        local: [None; SLOTS],
                        remote: [None; SLOTS],
                    }),
                    stale: AtomicBool::new(false),
                })
                .collect(),
        });
    }

    pub fn grant(&self, lease: Lease, owner: Owner, peer_id: Hash) -> bool {
        self.grant_if(lease, owner, peer_id, |_| true)
    }

    /// Check the live local sessions of this hash and admit the new one under
    /// the same segment lock.
    fn grant_if(
        &self,
        lease: Lease,
        owner: Owner,
        peer_id: Hash,
        allowed: impl Fn(&Entry<Local>) -> bool,
    ) -> bool {
        self.with_segment(lease.hash, false, |segment, since, now| {
            if !lease.valid(since, now) {
                return false;
            }
            expire(&mut segment.local, now);
            if !segment
                .local
                .iter()
                .flatten()
                .filter(|e| e.lease.hash == lease.hash)
                .all(&allowed)
            {
                return false;
            }
            let admitted = admit(
                &mut segment.local,
                &mut segment.local_end,
                lease,
                Local {
                    owner,
                    peer_id,
                    current: None,
                    #[cfg(feature = "peer-lab")]
                    interest: bridge::Interest::Idle,
                    #[cfg(feature = "peer-lab")]
                    observation: observations::Session::default(),
                },
                |e| e.value.owner == owner && e.value.peer_id == peer_id,
            );
            if admitted {
                self.local_prefixes[shard(lease.hash)]
                    .fetch_or(prefix(lease.hash), Ordering::Release);
            }
            admitted
        })
    }

    pub fn import(&self, lease: Lease, addr: SocketAddr, seed: bool) -> bool {
        let Some(peer) = endpoint(addr.ip(), addr.port(), seed) else {
            return false;
        };
        self.with_segment(lease.hash, false, |segment, since, now| {
            if !lease.valid(since, now) {
                return false;
            }
            expire(&mut segment.remote, now);
            admit(
                &mut segment.remote,
                &mut segment.remote_end,
                lease,
                peer,
                |e| e.lease.scope == lease.scope && e.value.addr == peer.addr,
            )
        })
    }

    pub fn export(&self, scope: Scope, hash: Hash) -> Vec<(Endpoint, Instant)> {
        self.with_segment(hash, false, |segment, _, now| {
            let mut out = Vec::new();
            for e in segment.local.iter().flatten() {
                if e.lease.hash == hash
                    && e.lease.scope == scope
                    && now < e.lease.until
                    && let Some(peer) = e.value.current
                    && !out
                        .iter()
                        .any(|(p, _): &(Endpoint, Instant)| p.addr == peer.addr)
                {
                    out.push((peer, e.lease.until));
                }
            }
            out
        })
    }
}

impl Lease {
    fn valid(self, since: Instant, now: Instant) -> bool {
        self.checked >= since
            && self.checked <= now
            && now < self.until
            && self.until - self.checked <= LIFETIME
    }
}
