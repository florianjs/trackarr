use super::*;
use crate::discovery::{Lease, Scope};
use crate::response::ResponsePeer;
use std::net::SocketAddr;
use std::path::PathBuf;
use std::time::Instant;

#[cfg(feature = "peer-lab")]
mod load;

const KEY: &str = "synthetic-passkey";
const HASH: Hash = [1; 20];

async fn fixture(snapshot_path: Option<PathBuf>) -> (Tracker, AnnounceRequest, IpAddr) {
    let mut config = Config::from_env().unwrap();
    config.snapshot_path = snapshot_path;
    config.debug = false;
    config.intervals = crate::config::Intervals::new(600, 600).unwrap();
    let tracker = Tracker::new(
        config,
        crate::db::pool().unwrap(),
        RedisStore::from_env().unwrap(),
        "synthetic".into(),
        Settings::default(),
    );
    let owner = tracker.owners.intern_str("member");
    tracker
        .lookups
        .prime(
            KEY,
            TrackerUser {
                id: "member".into(),
                owner,
                is_banned: false,
                ip_hold: false,
                payment_pending: false,
                is_staff: false,
                uploaded: 0,
                downloaded: 0,
                token_torrents: Vec::new(),
            },
            HASH,
            TrackerTorrent {
                id: "torrent".into(),
                is_active: true,
                is_approved: true,
                uploader_id: Some("uploader".into()),
                size: 1_000_000,
                call_until: None,
            },
        )
        .await;
    let request = AnnounceRequest {
        info_hash: HASH,
        peer_id: [2; 20],
        port: 6881,
        uploaded: 0,
        downloaded: 0,
        left: Some(1),
        event: Event::Update,
        compact: true,
        numwant: 50,
        passkey: Some(KEY.into()),
    };
    (tracker, request, "11.1.1.1".parse().unwrap())
}

const SCOPE: Scope = Scope {
    link: 1,
    group: 2,
    local_epoch: 3,
    remote_epoch: 4,
};

fn lease() -> Lease {
    let checked = Instant::now();
    Lease {
        scope: SCOPE,
        hash: HASH,
        checked,
        until: checked + Duration::from_secs(30),
    }
}

fn authorize(tracker: &Tracker, request: &AnnounceRequest) {
    assert!(tracker.discovery.grant(
        lease(),
        tracker.owners.intern_str("member"),
        request.peer_id
    ));
}

fn remote(tracker: &Tracker, addr: &str, seed: bool) -> SocketAddr {
    let addr = addr.parse().unwrap();
    assert!(tracker.discovery.import(lease(), addr, seed));
    addr
}

#[tokio::test]
#[ignore = "release microbenchmark with warm synthetic lookups"]
async fn warm_announce() {
    let (tracker, request, ip) = fixture(None).await;
    measure(&tracker, &request, ip, "local").await;
    tracker.discovery.set_enabled(true);
    measure(&tracker, &request, ip, "empty").await;
    authorize(&tracker, &request);
    remote(&tracker, "12.1.1.1:6881", true);
    measure(&tracker, &request, ip, "one extra").await;
}

async fn measure(tracker: &Tracker, request: &AnnounceRequest, ip: IpAddr, label: &str) {
    const N: usize = 30_000;
    let mut samples = Vec::new();
    let bytes = tracker.announce(request, ip).await.unwrap().0.len();
    for _ in 0..12 {
        let start = Instant::now();
        for _ in 0..N {
            let (body, applied) = tracker.announce(request, ip).await.unwrap();
            assert_eq!(applied, Applied::Updated);
            assert_eq!(std::hint::black_box(body).len(), bytes);
        }
        samples.push(start.elapsed().as_nanos() / N as u128);
    }
    samples.remove(0);
    samples.sort_unstable();
    eprintln!(
        "{label} {bytes} bytes, median {} ns/announce, samples {samples:?}",
        samples[5]
    );
}

#[cfg(feature = "peer-lab")]
#[tokio::test]
async fn rare_torrent_burst_requests_one_early_renewal_without_a_worker() {
    let (t, req, _) = fixture(None).await;
    let ip = "198.51.100.12".parse().unwrap();
    t.discovery.set_enabled(true);
    authorize(&t, &req);
    let early = response::announce(5, 0, 1, &[], true);
    let local = response::announce(600, 0, 1, &[], true);
    assert_eq!(t.announce(&req, ip).await.unwrap().0, early);
    // No partner service is running. The pending interest must not trigger
    // further short intervals or prevent local announces from completing.
    for _ in 0..10_000 {
        let (body, applied) = t.announce(&req, ip).await.unwrap();
        assert_eq!(applied, Applied::Updated);
        assert_eq!(body, local);
    }
    assert_eq!(t.swarms.totals(), (1, 0, 1));
    assert_eq!(t.discovery.samples_at(Instant::now()), Some((0, None)));
}

#[tokio::test]
async fn compact_only_local_first_no_duplicates_and_no_relay() {
    let (t, mut req, ip) = fixture(None).await;
    t.discovery.set_enabled(true);
    let local = ResponsePeer {
        peer_id: [3; 20],
        ip: "12.1.1.2".parse().unwrap(),
        port: 6000,
    };
    t.swarms.announce(&PeerUpdate {
        info_hash: HASH,
        peer_id: local.peer_id,
        owner: t.owners.intern_str("other"),
        ip: local.ip,
        port: local.port,
        uploaded: 0,
        downloaded: 0,
        left: Some(0),
        event: Event::Started,
        numwant: 0,
        clock: now_ms,
    });
    let peers = [local];
    let expected = response::announce(600, 1, 1, &peers, true);
    let v6 = remote(&t, "[2600::1]:7777", false);
    let v4 = remote(&t, "12.1.1.3:7777", true);
    remote(&t, "[::ffff:12.1.1.2]:6000", false);
    remote(&t, "11.1.1.1:6881", false);
    assert_eq!(t.announce(&req, ip).await.unwrap().0, expected);
    authorize(&t, &req);
    assert!(t.discovery.export(SCOPE, HASH).is_empty());
    req.numwant = 0;
    assert_eq!(
        t.announce(&req, ip).await.unwrap().0,
        response::announce(600, 1, 1, &[], true)
    );
    let export = t.discovery.export(SCOPE, HASH);
    assert_eq!(export.len(), 1);
    assert_eq!(export[0].0.addr, SocketAddr::new(ip, req.port));
    req.numwant = 1;
    assert_eq!(t.announce(&req, ip).await.unwrap().0, expected);
    req.numwant = 2;
    let body = t.announce(&req, ip).await.unwrap().0;
    assert!(
        [v4, v6]
            .iter()
            .any(|a| body == response::compact_announce(600, 1, 1, &peers, &[*a]))
    );
    req.numwant = 50;
    let mut wire = b"d8:completei1e10:incompletei1e8:intervali600e5:peers12:".to_vec();
    wire.extend_from_slice(&[12, 1, 1, 2, 23, 112, 12, 1, 1, 3, 30, 97]);
    wire.extend_from_slice(b"6:peers618:");
    wire.extend_from_slice(&[
        38, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 30, 97, b'e',
    ]);
    assert_eq!(t.announce(&req, ip).await.unwrap().0, wire);
    req.compact = false;
    assert_eq!(
        t.announce(&req, ip).await.unwrap().0,
        response::announce(600, 1, 1, &peers, false)
    );
    assert_eq!(t.swarms.stats().unique_peers, 2);
    assert_eq!(t.swarms.peers(&HASH).len(), 2);
}

#[tokio::test]
async fn roles_stop_and_invalidation_require_a_new_grant() {
    let (t, mut req, ip) = fixture(None).await;
    t.discovery.set_enabled(true);
    authorize(&t, &req);
    let leecher = remote(&t, "12.1.1.1:7777", false);
    remote(&t, "12.1.1.2:7777", true);
    req.left = Some(0);
    assert_eq!(
        t.announce(&req, ip).await.unwrap().0,
        response::compact_announce(600, 1, 0, &[], &[leecher])
    );
    assert!(t.discovery.export(SCOPE, HASH)[0].0.seed);
    req.left = Some(1);
    t.announce(&req, ip).await.unwrap();
    assert!(!t.discovery.export(SCOPE, HASH)[0].0.seed);
    req.event = Event::Stopped;
    assert_eq!(
        t.announce(&req, ip).await.unwrap(),
        (response::announce(600, 0, 0, &[], true), Applied::Removed)
    );
    assert!(t.discovery.export(SCOPE, HASH).is_empty());
    req.event = Event::Started;
    let local = response::announce(600, 0, 1, &[], true);
    assert_eq!(t.announce(&req, ip).await.unwrap().0, local);
    authorize(&t, &req);
    assert_ne!(t.announce(&req, ip).await.unwrap().0, local);
    let previous = lease();
    t.apply(Invalidation::Users).await;
    assert!(t.discovery.export(SCOPE, HASH).is_empty());
    assert!(!t.discovery.grant(previous, 0, req.peer_id));
    t.apply(Invalidation::Torrent(HASH)).await;
    assert_eq!(t.swarms.counts(&HASH), (0, 0));
}

#[tokio::test]
async fn foreign_leechers_cannot_enable_credit_or_change_local_stats() {
    let mut results = Vec::new();
    for enabled in [false, true] {
        let (t, mut req, ip) = fixture(None).await;
        if enabled {
            t.discovery.set_enabled(true);
            authorize(&t, &req);
            remote(&t, "12.1.1.3:7000", false);
        }
        let first = t.announce(&req, ip).await.unwrap().0;
        let local = response::announce(600, 0, 1, &[], true);
        assert_eq!(first != local, enabled);
        req.event = Event::Started;
        req.uploaded = 111;
        req.downloaded = 222;
        t.announce(&req, ip).await.unwrap();
        let delta = t.ledger.pending_user(&Arc::from("member"));
        assert_eq!((delta.uploaded, delta.downloaded), (0, 222));
        results.push((t.swarms.stats(), delta));
        t.discovery.set_enabled(false);
        assert!(t.discovery.export(SCOPE, HASH).is_empty());
        assert_eq!(t.announce(&req, ip).await.unwrap().0, local);
    }
    assert_eq!(results[0], results[1]);
}

#[tokio::test]
async fn restore_only_recovers_local_peers() {
    let (t, req, ip) = fixture(None).await;
    t.discovery.set_enabled(true);
    authorize(&t, &req);
    let foreign = remote(&t, "12.1.1.4:7777", true);
    let local = response::announce(600, 0, 1, &[], true);
    assert_ne!(t.announce(&req, ip).await.unwrap().0, local);
    let path = std::env::temp_dir().join(format!(
        "trackarr-discovery-{}-{}.bin",
        std::process::id(),
        fastrand::u64(..)
    ));
    assert_eq!(t.save_snapshot(&path).unwrap(), 1);
    let bytes = std::fs::read(&path).unwrap();
    assert!(!bytes.windows(6).any(|s| s == [12, 1, 1, 4, 30, 97]));
    let (fresh, _, _) = fixture(Some(path.clone())).await;
    assert!(!path.exists()); // load consumes the snapshot
    assert_eq!(fresh.swarms.counts(&HASH), (0, 1));
    assert!(!fresh.discovery.initialized());
    assert_eq!(fresh.announce(&req, ip).await.unwrap().0, local);
    fresh.discovery.set_enabled(true);
    authorize(&fresh, &req);
    assert!(fresh.discovery.export(SCOPE, HASH).is_empty());
    assert_eq!(fresh.announce(&req, ip).await.unwrap().0, local);
    assert!(fresh.discovery.import(lease(), foreign, true));
    assert_ne!(fresh.announce(&req, ip).await.unwrap().0, local);
}

#[tokio::test]
async fn local_freeleech_and_rate_limits_remain_authoritative() {
    for free in [false, true] {
        let mut baseline = None;
        for enabled in [false, true] {
            let (mut t, mut req, ip) = fixture(None).await;
            t.config.max_rate_bytes = 1024;
            *t.settings.write().unwrap() = Arc::new(Settings {
                freeleech_enabled: free,
                ..Settings::default()
            });
            if enabled {
                t.discovery.set_enabled(true);
                authorize(&t, &req);
                remote(&t, "12.1.1.1:7777", false);
            }
            // Even with a separate local recipient, rate and freeleech are local decisions.
            t.swarms.announce(&PeerUpdate {
                info_hash: HASH,
                peer_id: [9; 20],
                owner: t.owners.intern_str("second"),
                ip,
                port: 7000,
                uploaded: 0,
                downloaded: 0,
                left: Some(1),
                event: Event::Started,
                numwant: 0,
                clock: now_ms,
            });
            req.event = Event::Started;
            t.announce(&req, ip).await.unwrap();
            req.event = Event::Update;
            req.downloaded = 400;
            req.uploaded = 1_024_000;
            t.announce(&req, ip).await.unwrap();
            t.announce(&req, ip).await.unwrap();
            req.event = Event::Stopped;
            t.announce(&req, ip).await.unwrap();
            let delta = t.ledger.pending_user(&Arc::from("member"));
            assert_eq!(delta.uploaded, 1024);
            assert_eq!(delta.downloaded, if free { 0 } else { 400 });
            assert_eq!(delta.bonus, 0.0);
            if let Some(expected) = baseline {
                assert_eq!(delta, expected);
            }
            baseline = Some(delta);
        }
    }
}

#[cfg(feature = "peer-lab")]
#[tokio::test]
async fn neutral_fixture_is_hash_scoped_and_independent_of_discovery() {
    for selected in [true, false] {
        let (t, mut req, ip) = fixture(None).await;
        let pair = [if selected { HASH } else { [3; 20] }, [4; 20]];
        t.neutral_hashes.set(pair).unwrap();
        assert!(t.neutral_hashes.set([[5; 20], [6; 20]]).is_err());
        t.swarms.announce(&PeerUpdate {
            info_hash: HASH,
            peer_id: [9; 20],
            owner: t.owners.intern_str("second"),
            ip,
            port: 7000,
            uploaded: 0,
            downloaded: 0,
            left: Some(1),
            event: Event::Started,
            numwant: 0,
            clock: now_ms,
        });
        req.event = Event::Started;
        t.announce(&req, ip).await.unwrap();
        t.discovery.set_enabled(true);
        req.event = Event::Update;
        req.uploaded = 1024;
        req.downloaded = 512;
        t.announce(&req, ip).await.unwrap();
        t.discovery.set_enabled(false);
        req.event = Event::Stopped;
        req.uploaded += 1024;
        req.downloaded += 512;
        t.announce(&req, ip).await.unwrap();
        let delta = t.ledger.pending_user(&Arc::from("member"));
        assert_eq!(delta.uploaded, if selected { 0 } else { 2048 });
        assert_eq!(delta.downloaded, if selected { 0 } else { 1024 });
    }
}

#[tokio::test]
async fn restored_counters_credit_only_new_bytes_after_a_restart() {
    let (t, mut req, ip) = fixture(None).await;
    t.discovery.set_enabled(true);
    authorize(&t, &req);
    remote(&t, "12.1.1.2:7000", false);
    req.downloaded = 8192;
    req.uploaded = 4096;
    t.announce(&req, ip).await.unwrap();
    let path = std::env::temp_dir().join(format!(
        "trackarr-credit-{}-{}.bin",
        std::process::id(),
        fastrand::u64(..)
    ));
    assert_eq!(t.save_snapshot(&path).unwrap(), 1);
    let (fresh, _, _) = fixture(Some(path)).await;
    let id: Arc<str> = "member".into();
    fresh.announce(&req, ip).await.unwrap();
    assert_eq!(fresh.ledger.pending_user(&id), UserDelta::default());
    req.downloaded += 128;
    req.uploaded += 256;
    req.event = Event::Stopped;
    fresh.announce(&req, ip).await.unwrap();
    assert_eq!(
        fresh.ledger.pending_user(&id),
        UserDelta {
            downloaded: 128,
            ..UserDelta::default()
        }
    );
    assert_eq!(fresh.swarms.counts(&HASH), (0, 0));
}

#[tokio::test]
async fn token_frees_only_its_member_and_torrent() {
    let later = now_ms() as i64 + 60_000;
    for (token_on, counted) in [
        (None, 500),
        (Some(("other", later)), 500),
        // Ended while the member was still cached
        (Some(("torrent", now_ms() as i64 - 1)), 500),
        (Some(("torrent", later)), 0),
    ] {
        let (t, mut req, ip) = fixture(None).await;
        let user = t.lookups.user(KEY).await.unwrap().unwrap();
        let torrent = t.lookups.torrent(&HASH).await.unwrap().unwrap();
        // Far below the minimum ratio: only a token lets this download start
        let member = TrackerUser {
            downloaded: if counted == 0 { 1_000 } else { 0 },
            token_torrents: token_on
                .into_iter()
                .map(|(id, until)| (id.to_owned(), until))
                .collect(),
            ..(*user).clone()
        };
        t.lookups.prime(KEY, member, HASH, (*torrent).clone()).await;
        *t.settings.write().unwrap() = Arc::new(Settings {
            min_ratio: 1.0,
            ..Settings::default()
        });
        t.announce(&req, ip).await.unwrap();
        // Another event: a repeated update within 2 s is a duplicate
        req.event = Event::Stopped;
        req.downloaded = 500;
        t.announce(&req, ip).await.unwrap();
        let pending = t.ledger.pending_user(&user.id);
        assert_eq!(pending.downloaded, counted, "token on {token_on:?}");
    }
}
