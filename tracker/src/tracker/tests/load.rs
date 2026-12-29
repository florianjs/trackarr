//! Synthetic, single-worker announce cost. Excludes HTTP, cold lookups,
//! background publication, other processes and the asynchronous control plane.
use super::*;
use crate::swarms::Peer;

fn key(n: u32) -> Hash {
    let mut bytes = [0; 20];
    bytes[..4].copy_from_slice(&n.to_le_bytes());
    bytes
}

#[tokio::test]
#[ignore = "run with tests/federation/clients/load.sh"]
async fn population() {
    let n: u32 = std::env::var("LAB_PEERS").unwrap().parse().unwrap();
    assert!(matches!(n, 60_000 | 120_000 | 300_000));
    let hot = std::env::var("LAB_SHAPE").unwrap() == "hot";
    let enabled = std::env::var("LAB_MODE").unwrap() == "on";
    let (t, template, ip) = fixture(None).await;
    let active = if hot { 1 } else { 512 };
    let swarms = if hot { 1 } else { n / 16 };
    let start = now_ms();
    for i in 0..n - active {
        t.swarms.restore(
            key(i % swarms),
            key(i + 1),
            Peer {
                owner: i + 100,
                ip: std::net::Ipv4Addr::from(0x0a000001 + i).into(),
                port: 6881,
                uploaded: 0,
                downloaded: 0,
                left_le: Some(0u64.to_le_bytes()),
                updated_at: start,
            },
            true,
        );
    }
    let member = t.owners.intern_str("member");
    if enabled {
        t.discovery.set_enabled(true);
    }
    let mut requests = Vec::new();
    for i in 0..active {
        let hash = key(i);
        t.lookups
            .prime(
                KEY,
                TrackerUser {
                    id: "member".into(),
                    owner: member,
                    is_banned: false,
                    ip_hold: false,
                    payment_pending: false,
                    is_staff: false,
                    uploaded: 0,
                    downloaded: 0,
                    token_torrents: Vec::new(),
                },
                hash,
                TrackerTorrent {
                    id: format!("local-{i}").into(),
                    is_active: true,
                    is_approved: true,
                    uploader_id: Some("uploader".into()),
                    size: 1_000_000,
                    call_until: None,
                },
            )
            .await;
        let req = AnnounceRequest {
            info_hash: hash,
            ..template.clone()
        };
        if enabled && i < 64 {
            let lease = Lease {
                hash,
                scope: Scope {
                    link: 1 + (i / 8) as u128,
                    group: i as u128 + 1,
                    ..SCOPE
                },
                ..lease()
            };
            assert!(t.discovery.grant(lease, member, req.peer_id));
            assert!(
                t.discovery
                    .import(lease, "198.51.100.11:6881".parse().unwrap(), true)
            );
        }
        requests.push(req);
    }

    const BATCH: usize = 1024;
    const BATCHES: usize = 128;
    const SECONDS: usize = 4;
    let mut timings = Vec::with_capacity(BATCH * BATCHES * SECONDS);
    for trial in 0..=3 {
        timings.clear();
        let mut bytes = 0;
        let start = Instant::now();
        let duration = if trial == 0 { 1 } else { SECONDS };
        for batch in 1..=BATCHES * duration {
            for i in 0..BATCH {
                let request = &requests[i % requests.len()];
                let now = Instant::now();
                let (body, applied) = t.announce(request, ip).await.unwrap();
                timings.push(now.elapsed().as_nanos() as u64);
                assert_eq!(applied, Applied::Updated);
                bytes += body.len();
            }
            let target = Duration::from_secs(1) * batch as u32 / BATCHES as u32;
            std::thread::sleep(target.saturating_sub(start.elapsed()));
        }
        let elapsed = start.elapsed();
        assert!(
            elapsed < Duration::from_millis(duration as u64 * 1000 + 50),
            "load overrun {elapsed:?}"
        );
        if trial == 0 {
            continue;
        }
        timings.sort_unstable();
        let percentile = |p| timings[timings.len() * p / 100];
        println!(
            "RESULT {trial} {} {} {} {} {bytes} {}",
            timings.len(),
            percentile(50),
            percentile(95),
            percentile(99),
            elapsed.as_micros()
        );
    }
    assert_eq!(
        t.swarms.totals(),
        (swarms.into(), (n - active).into(), active.into())
    );
    if enabled {
        assert_eq!(
            t.discovery.samples_at(Instant::now()).unwrap().0,
            active.min(64) as usize
        );
    }
}
