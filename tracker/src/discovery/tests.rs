use super::*;
use crate::query::Event;

const SCOPE: Scope = Scope {
    link: 1,
    group: 1,
    local_epoch: 2,
    remote_epoch: 3,
};
const HASH: Hash = [0; 20];

fn lease() -> Lease {
    let checked = Instant::now();
    Lease {
        scope: SCOPE,
        hash: HASH,
        checked,
        until: checked + LIFETIME,
    }
}

fn update() -> PeerUpdate<fn() -> u64> {
    PeerUpdate {
        info_hash: HASH,
        peer_id: [1; 20],
        owner: 7,
        ip: "11.1.1.1".parse().unwrap(),
        port: 6881,
        uploaded: 0,
        downloaded: 0,
        left: Some(1),
        event: Event::Update,
        numwant: 50,
        clock: || 0,
    }
}

fn cache() -> Discovery {
    let d = Discovery::default();
    d.set_enabled(true);
    d
}

#[cfg(feature = "peer-lab")]
#[test]
fn fresh_samples_exclude_grants_expired_and_invalidated_entries() {
    let d = cache();
    let first = lease();
    assert!(d.grant(first, 7, [1; 20]));
    assert_eq!(d.samples_at(first.checked), Some((0, None)));
    assert!(d.import(first, address(1), true));
    let second = lease();
    assert!(d.import(second, address(2), false));
    assert_eq!(
        d.samples_at(second.checked),
        Some((2, Some(second.checked)))
    );
    assert_eq!(d.samples_at(second.until), Some((0, None)));
    d.invalidate();
    assert_eq!(d.samples_at(Instant::now()), Some((0, None)));
    d.set_enabled(false);
    assert_eq!(d.samples_at(Instant::now()), None);
}

fn address(port: u16) -> SocketAddr {
    SocketAddr::new("12.1.1.2".parse().unwrap(), port)
}

#[test]
fn rejects_private_reserved_and_invalid_endpoints() {
    for ip in [
        "127.0.0.1",
        "0.0.0.0",
        "10.1.1.1",
        "192.168.1.1",
        "169.254.1.1",
        "100.64.0.1",
        "198.18.2.3",
        "224.0.0.1",
        "255.255.255.255",
        "192.0.2.1",
        "::",
        "::1",
        "fc00::1",
        "fe80::1",
        "::ffff:10.1.1.1",
        "ff02::1",
        "2001:db8::1",
        "2002::1",
        "3fff::1",
    ] {
        assert!(endpoint(ip.parse().unwrap(), 6881, false).is_none(), "{ip}");
    }
    assert!(endpoint(address(1).ip(), 0, false).is_none());
}

#[test]
fn scopes_epochs_hash_and_owner_are_independent() {
    let d = cache();
    let mut u = update();
    assert!(d.grant(lease(), u.owner, u.peer_id));
    assert!(!d.observe(&u, Applied::NotOwner, true));
    assert!(!d.observe(&u, Applied::TooManyPeers, true));
    u.owner += 1;
    assert!(!d.observe(&u, Applied::Updated, true));
    u.owner -= 1;
    u.peer_id[0] += 1;
    assert!(!d.observe(&u, Applied::Updated, true));
    u.peer_id[0] -= 1;
    assert!(d.observe(&u, Applied::Updated, true));
    for scope in [
        Scope { link: 2, ..SCOPE },
        Scope { group: 2, ..SCOPE },
        Scope {
            local_epoch: 1,
            ..SCOPE
        },
        Scope {
            remote_epoch: 1,
            ..SCOPE
        },
    ] {
        assert!(d.import(Lease { scope, ..lease() }, address(1), true));
        assert!(d.export(scope, HASH).is_empty());
    }
    let mut hash = HASH;
    hash[1] = 7;
    assert!(d.import(Lease { hash, ..lease() }, address(1), true));
    assert!(d.select(&u, &[]).is_empty());
    assert!(d.import(lease(), address(1), true));
    assert_eq!(d.select(&u, &[]), [address(1)]);
    assert!(!d.observe(&u, Applied::Updated, false));
    assert!(d.export(SCOPE, HASH).is_empty());
    assert!(d.select(&u, &[]).is_empty());
}

#[test]
fn expires_before_sweep_and_rejects_replayed_or_overlong_decisions() {
    let d = cache();
    let u = update();
    let good = lease();
    assert!(d.grant(good, u.owner, u.peer_id));
    assert!(d.observe(&u, Applied::Updated, true));
    assert!(d.import(good, address(1), true));
    assert!(!d.import(good, address(1), false));
    for invalid in [
        Lease {
            until: good.checked,
            ..good
        },
        Lease {
            checked: good.checked + Duration::from_secs(10),
            ..good
        },
        Lease {
            until: good.until + Duration::from_nanos(1),
            ..good
        },
    ] {
        assert!(!d.import(invalid, address(2), false));
        assert!(!d.grant(invalid, u.owner, u.peer_id));
    }
    assert_eq!(d.select(&u, &[]), [address(1)]);
    d.with_segment(HASH, false, |s, _, now| {
        s.remote.iter_mut().flatten().next().unwrap().lease.until = now;
    });
    assert!(d.select(&u, &[]).is_empty());
    d.with_segment(HASH, false, |s, _, now| {
        s.local.iter_mut().flatten().next().unwrap().lease.until = now;
    });
    assert!(d.export(SCOPE, HASH).is_empty());
    d.sweep();
    assert!(
        d.with_segment(HASH, false, |s, _, _| s.local.iter().all(Option::is_none)
            && s.remote.iter().all(Option::is_none))
    );
}

#[test]
fn lock_contention_never_waits_or_loses_a_stop() {
    let d = cache();
    let u = update();
    assert!(d.grant(lease(), u.owner, u.peer_id));
    assert!(d.observe(&u, Applied::Updated, true));
    assert!(d.import(lease(), address(1), true));
    let state = d.state.get().unwrap().read().unwrap();
    let busy = state.as_ref().unwrap().buckets[0].segment.lock().unwrap();
    #[cfg(feature = "peer-lab")]
    assert_eq!(d.samples_at(Instant::now()), None);
    assert!(d.select(&u, &[]).is_empty());
    assert!(!d.observe(&u, Applied::Removed, true));
    drop(busy);
    drop(state);
    assert!(d.export(SCOPE, HASH).is_empty());
    assert!(d.select(&u, &[]).is_empty());
    assert!(!d.observe(&u, Applied::Updated, true));
}

#[test]
fn saturation_is_bounded_per_hash_group_link_and_bucket() {
    let d = cache();
    let insert = |link, group, h, port| {
        let mut hash = HASH;
        hash[1] = h;
        let l = Lease {
            scope: Scope {
                link,
                group,
                ..SCOPE
            },
            hash,
            ..lease()
        };
        let remote = d.import(l, address(port), true);
        assert_eq!(remote, d.grant(l, u32::from(port), [1; 20]));
        remote
    };
    for link in 1..=2 {
        for group in 1..=2 {
            let start = ((link - 1) * 4 + (group - 1) * 2) as u8;
            for h in start..start + 2 {
                for port in 1..=8 {
                    assert!(insert(link, group, h, port));
                }
                assert!(!insert(link, group, h, 9));
            }
            assert!(!insert(link, group, 20, 1));
        }
        assert!(!insert(link, 3, 20, 1));
    }
    assert!(!insert(3, 3, 20, 1));
    assert!(d.import(
        Lease {
            hash: [1; 20],
            ..lease()
        },
        address(1),
        false
    ));
}

#[test]
fn renewal_replaces_mapped_endpoint_and_never_reuses_previous_consent() {
    let d = cache();
    let mut u = update();
    u.left = Some(0);
    let initial = lease();
    assert!(d.grant(initial, u.owner, u.peer_id));
    assert!(d.observe(&u, Applied::Updated, true));
    assert!(d.import(initial, address(1), false));
    assert_eq!(d.select(&u, &[]), [address(1)]);
    let mapped = "[::ffff:12.1.1.2]:1".parse().unwrap();
    // Ensure distinct monotonic timestamps even on a coarse test clock.
    while Instant::now() == initial.checked {
        std::thread::yield_now();
    }
    let renewal = lease();
    assert!(d.import(renewal, mapped, true));
    assert!(d.select(&u, &[]).is_empty());
    assert!(!d.import(initial, address(1), false));
    let alternate = Scope { link: 2, ..SCOPE };
    assert!(d.grant(
        Lease {
            scope: alternate,
            ..renewal
        },
        u.owner,
        u.peer_id
    ));
    assert!(d.export(SCOPE, HASH).is_empty());
    assert!(d.export(alternate, HASH).is_empty());
    assert!(d.observe(&u, Applied::Updated, true));
    assert_eq!(d.export(alternate, HASH).len(), 1);
    d.set_enabled(false);
    d.set_enabled(true);
    assert!(!d.grant(initial, u.owner, u.peer_id));
    assert!(!d.import(initial, address(1), false));
    assert!(d.export(alternate, HASH).is_empty());
}

#[cfg(feature = "peer-lab")]
#[test]
fn one_interest_per_synthetic_session_and_no_rebinding() {
    let d = cache();
    let mut u = update();
    u.ip = "198.51.100.11".parse().unwrap();
    assert!(d.grant(lease(), u.owner, u.peer_id));
    assert!(!d.request_once(&u)); // no accepted announce yet
    assert!(d.observe(&u, Applied::Updated, true));
    assert!(d.request_once(&u));
    assert!(d.observe(&u, Applied::Updated, true));
    assert!(!d.request_once(&u));
    u.left = Some(0);
    assert!(!d.observe(&u, Applied::Updated, true));
    assert!(d.export(SCOPE, HASH).is_empty());
    assert!(d.grant(lease(), u.owner, u.peer_id));
    assert!(d.observe(&u, Applied::Updated, true));
    u.port += 1;
    assert!(!d.observe(&u, Applied::Updated, true));
    assert!(d.export(SCOPE, HASH).is_empty());
}

#[cfg(feature = "peer-lab")]
#[test]
fn lab_only_allows_the_synthetic_subnet() {
    for ip in ["198.51.100.1", "198.51.100.254", "::ffff:198.51.100.29"] {
        assert!(bridge::synthetic(ip.parse().unwrap()));
    }
    for ip in [
        "198.51.100.0",
        "198.51.100.255",
        "198.51.99.1",
        "11.1.1.1",
        "127.0.0.1",
        "::1",
    ] {
        assert!(!bridge::synthetic(ip.parse().unwrap()));
    }
}
