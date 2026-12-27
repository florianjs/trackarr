//! Private API for the web app and monitoring, on its own port that the
//! reverse proxy never exposes.
//!
//! - `GET /health`                  liveness, no auth
//! - `GET /metrics`                 Prometheus text, no auth (aggregates only)
//! - `GET /internal/status`         bearer token
//! - `GET /internal/media/{hash}`   bearer token; opt-in BitTorrent pieces
//! - `GET /internal/swarms/{hash}`  bearer token; peers with hashed IPs only

use std::sync::Arc;
use std::sync::atomic::Ordering;

use axum::Json;
use axum::Router;
use axum::extract::{Path, State};
use axum::http::{HeaderMap, StatusCode, header};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use serde::Serialize;
use time::OffsetDateTime;

use crate::crypto::{hash_ip, secure_eq};
use crate::invalidate::parse_hex_hash;
use crate::tracker::{Tracker, now_ms};

pub struct InternalState {
    pub tracker: Arc<Tracker>,
    /// `None`: `/internal/*` is disabled
    pub token: Option<String>,
    pub ip_secret: String,
}

pub fn router(state: Arc<InternalState>) -> Router {
    let app = Router::new()
        .route("/health", get(health))
        .route("/metrics", get(metrics))
        .route("/internal/media/{hash}", get(crate::media::read))
        .route("/internal/status", get(status))
        .route("/internal/swarms/{hash}", get(swarm));
    #[cfg(feature = "announce-timing")]
    let app = app.route("/internal/lab/reads", axum::routing::post(read_timings));
    app.with_state(state)
}

#[cfg(feature = "announce-timing")]
async fn read_timings(State(state): State<Arc<InternalState>>, headers: HeaderMap) -> Response {
    if let Err(denied) = authorized(&state, &headers) {
        return denied.into_response();
    }
    Json(crate::timing::drain()).into_response()
}

pub(crate) fn authorized(state: &InternalState, headers: &HeaderMap) -> Result<(), StatusCode> {
    let Some(token) = &state.token else {
        return Err(StatusCode::NOT_FOUND);
    };
    let given = headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer "))
        .unwrap_or("");
    if secure_eq(given.as_bytes(), token.as_bytes()) {
        Ok(())
    } else {
        Err(StatusCode::UNAUTHORIZED)
    }
}

async fn health() -> &'static str {
    "ok"
}

async fn metrics(State(state): State<Arc<InternalState>>) -> Response {
    let tracker = &state.tracker;
    let (swarms, seeders, leechers) = tracker.swarms.totals();
    let counters = &tracker.limiter.counters;
    let mut body = format!(
        "# TYPE trackarr_tracker_announces_total counter\n\
         trackarr_tracker_announces_total {}\n\
         # TYPE trackarr_tracker_swarms gauge\n\
         trackarr_tracker_swarms {swarms}\n\
         # TYPE trackarr_tracker_peers gauge\n\
         trackarr_tracker_peers{{type=\"seeder\"}} {seeders}\n\
         trackarr_tracker_peers{{type=\"leecher\"}} {leechers}\n\
         # TYPE trackarr_tracker_pending_accounting gauge\n\
         trackarr_tracker_pending_accounting {}\n\
         # TYPE trackarr_tracker_published gauge\n\
         trackarr_tracker_published {}\n\
         # TYPE trackarr_tracker_uptime_seconds gauge\n\
         trackarr_tracker_uptime_seconds {}\n\
         # TYPE trackarr_tracker_rejected_total counter\n\
         trackarr_tracker_rejected_total{{reason=\"invalid_passkey\"}} {}\n\
         trackarr_tracker_rejected_total{{reason=\"unknown_torrent\"}} {}\n\
         trackarr_tracker_rejected_total{{reason=\"too_many_peers\"}} {}\n\
         trackarr_tracker_rejected_total{{reason=\"blocked_client\"}} {}\n\
         # TYPE trackarr_tracker_blocked_clients gauge\n\
         trackarr_tracker_blocked_clients {}\n",
        tracker.announces.load(Ordering::Relaxed),
        tracker.ledger.pending_len(),
        u8::from(tracker.is_synced()),
        tracker.uptime_ms() / 1000,
        counters.invalid_passkey.load(Ordering::Relaxed),
        counters.unknown_torrent.load(Ordering::Relaxed),
        counters.too_many_peers.load(Ordering::Relaxed),
        counters.blocked.load(Ordering::Relaxed),
        tracker.limiter.blocked_clients(now_ms()),
    );
    // Per-worker aggregates only. No account IDs, hashes or passkeys.
    append_lookup_metrics(&mut body, tracker.lookups.metrics());
    #[cfg(feature = "peer-lab")]
    {
        use std::fmt::Write;
        tracker.discovery.observations.append_metrics(&mut body);
        let now = std::time::Instant::now();
        let wall = now_ms();
        if let Some((count, latest)) = tracker.discovery.samples_at(now) {
            let timestamp = latest.map_or(0, |time| {
                wall.saturating_sub((now - time).as_millis() as u64) / 1000
            });
            for (key, value) in [
                ("remote_samples", count as u64),
                ("latest_sample_timestamp_seconds", timestamp),
            ] {
                let _ = writeln!(
                    body,
                    "# TYPE trackarr_tracker_peer_lab_{key} gauge\ntrackarr_tracker_peer_lab_{key} {value}"
                );
            }
        }
    }
    ([(header::CONTENT_TYPE, "text/plain; version=0.0.4")], body).into_response()
}

fn append_lookup_metrics(
    body: &mut String,
    lookups: [(&str, (&crate::batch::Counters, usize)); 3],
) {
    for (name, kind, values) in [
        (
            "batches_total",
            "counter",
            lookups.map(|(_, (c, _))| c.batches.load(Ordering::Relaxed)),
        ),
        (
            "keys_total",
            "counter",
            lookups.map(|(_, (c, _))| c.keys.load(Ordering::Relaxed)),
        ),
        (
            "failed_batches_total",
            "counter",
            lookups.map(|(_, (c, _))| c.failed_batches.load(Ordering::Relaxed)),
        ),
        (
            "busy_microseconds_total",
            "counter",
            lookups.map(|(_, (c, _))| c.busy_us.load(Ordering::Relaxed)),
        ),
        (
            "rejected_total",
            "counter",
            lookups.map(|(_, (c, _))| c.rejected.load(Ordering::Relaxed)),
        ),
        ("queued", "gauge", lookups.map(|(_, (_, n))| n as u64)),
    ] {
        let metric = format!("trackarr_tracker_lookup_{name}");
        body.push_str(&format!("# TYPE {metric} {kind}\n"));
        for ((key, _), value) in lookups.iter().zip(values) {
            body.push_str(&format!("{metric}{{kind=\"{key}\"}} {value}\n"));
        }
    }
}

#[test]
fn lookup_metrics_have_valid_prometheus_labels() {
    let c = crate::batch::Counters::default();
    let mut body = String::new();
    append_lookup_metrics(
        &mut body,
        [("user", (&c, 5)), ("torrent", (&c, 0)), ("snatch", (&c, 0))],
    );
    assert!(
        body.lines()
            .any(|line| line == r#"trackarr_tracker_lookup_queued{kind="user"} 5"#)
    );
    assert_eq!(
        body.lines().filter(|line| !line.starts_with('#')).count(),
        18
    );
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Status {
    uptime_seconds: u64,
    announces: u64,
    swarms: u64,
    seeders: u64,
    leechers: u64,
    pending_accounting: usize,
    /// Counters have been published to Redis since start (warm-up over)
    published: bool,
    /// Over the last minute
    announces_per_second: f64,
    rejected: Rejected,
    /// Clients currently refused for too many failed lookups
    blocked_clients: usize,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Rejected {
    invalid_passkey: u64,
    unknown_torrent: u64,
    too_many_peers: u64,
    blocked_client: u64,
}

async fn status(State(state): State<Arc<InternalState>>, headers: HeaderMap) -> Response {
    if let Err(denied) = authorized(&state, &headers) {
        return denied.into_response();
    }
    let tracker = &state.tracker;
    let (swarms, seeders, leechers) = tracker.swarms.totals();
    let counters = &tracker.limiter.counters;
    Json(Status {
        uptime_seconds: tracker.uptime_ms() / 1000,
        announces: tracker.announces.load(Ordering::Relaxed),
        swarms,
        seeders,
        leechers,
        pending_accounting: tracker.ledger.pending_len(),
        published: tracker.is_synced(),
        announces_per_second: (tracker.announce_rate() * 10.0).round() / 10.0,
        rejected: Rejected {
            invalid_passkey: counters.invalid_passkey.load(Ordering::Relaxed),
            unknown_torrent: counters.unknown_torrent.load(Ordering::Relaxed),
            too_many_peers: counters.too_many_peers.load(Ordering::Relaxed),
            blocked_client: counters.blocked.load(Ordering::Relaxed),
        },
        blocked_clients: tracker.limiter.blocked_clients(now_ms()),
    })
    .into_response()
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SwarmPeer {
    ip_hash: String,
    port: u16,
    is_seeder: bool,
    uploaded: u64,
    downloaded: u64,
    left: Option<u64>,
    updated_at: u64,
}

#[derive(Serialize)]
struct Swarm {
    seeders: u32,
    leechers: u32,
    peers: Vec<SwarmPeer>,
}

async fn swarm(
    State(state): State<Arc<InternalState>>,
    headers: HeaderMap,
    Path(hash): Path<String>,
) -> Response {
    if let Err(denied) = authorized(&state, &headers) {
        return denied.into_response();
    }
    let Some(info_hash) = parse_hex_hash(&hash) else {
        return (StatusCode::BAD_REQUEST, "invalid info hash").into_response();
    };
    let now = OffsetDateTime::now_utc();
    let peers: Vec<SwarmPeer> = state
        .tracker
        .swarms
        .peers(&info_hash)
        .into_iter()
        .map(|(peer, is_seeder)| SwarmPeer {
            ip_hash: hash_ip(&state.ip_secret, peer.ip, now),
            port: peer.port,
            is_seeder,
            uploaded: peer.uploaded,
            downloaded: peer.downloaded,
            left: peer.left_le.map(u64::from_le_bytes),
            updated_at: peer.updated_at,
        })
        .collect();
    let (seeders, leechers) = state.tracker.swarms.counts(&info_hash);
    Json(Swarm {
        seeders,
        leechers,
        peers,
    })
    .into_response()
}
