//! Loopback control plane for the synthetic lab. No router in default builds.
//! One local session per agreement and hash. Neither owner nor peer id ever
//! appears on the inter-site connection.
use super::*;
use crate::{
    crypto::secure_eq,
    invalidate::parse_hex_hash,
    server,
    tracker::{Tracker, now_ms},
};
use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, State},
    http::{HeaderMap, StatusCode, header},
    routing::post,
};
use serde::Deserialize;
use serde_json::{Value, json};
use std::sync::Arc;
use tokio::net::TcpListener;

#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum Interest {
    Idle,
    Pending,
    Sent,
    Delivered,
}

pub(super) fn synthetic(ip: IpAddr) -> bool {
    matches!(ip.to_canonical(),IpAddr::V4(v) if matches!(v.octets(),[198,51,100,1..=254]))
}

impl Discovery {
    /// Count unexpired samples, never unique users. Omit a busy snapshot
    /// instead of reporting an incomplete count as a drop in availability.
    pub(crate) fn samples_at(&self, now: Instant) -> Option<(usize, Option<Instant>)> {
        let state = self.state.get()?.try_read().ok()?;
        let cache = state.as_ref()?;
        let mut count = 0;
        let mut latest = None;
        for bucket in &cache.buckets {
            let segment = bucket.segment.try_lock().ok()?;
            for entry in segment.remote[..segment.remote_end].iter().flatten() {
                if entry.lease.checked <= now && now < entry.lease.until {
                    count += 1;
                    latest = latest.max(Some(entry.lease.checked));
                }
            }
        }
        Some((count, latest))
    }

    // At most one short interval and one pull for a granted session. The
    // worker consumes interest independently of the HTTP announce.
    pub(crate) fn request_once<C>(&self, update: &PeerUpdate<C>) -> bool {
        if !synthetic(update.ip) {
            return false;
        }
        self.with_segment(update.info_hash, false, |s, _, now| {
            let Some(entry) = s.local.iter_mut().flatten().find(|e| {
                e.lease.hash == update.info_hash
                    && e.lease.until > now
                    && e.value.owner == update.owner
                    && e.value.peer_id == update.peer_id
                    && e.value.current == endpoint(update.ip, update.port, false)
                    && e.value.interest == Interest::Idle
            }) else {
                return false;
            };
            entry.value.interest = Interest::Pending;
            true
        })
    }
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "snake_case", deny_unknown_fields)]
enum Command {
    Arm {
        user: String,
        client: String,
        checked: u64,
        until: u64,
    },
    Poll,
    Sample,
    Deliver {
        addr: SocketAddr,
        until: u64,
    },
    Close,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Control {
    link: String,
    group: String,
    local: String,
    remote: String,
    hash: String,
    command: Command,
}

fn handle(text: &str) -> Result<u128, StatusCode> {
    if text.len() != 32 || !text.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(StatusCode::BAD_REQUEST);
    }
    u128::from_str_radix(text, 16).map_err(|_| StatusCode::BAD_REQUEST)
}

struct Service {
    tracker: Arc<Tracker>,
    token: String,
}

async fn control(
    State(service): State<Arc<Service>>,
    headers: HeaderMap,
    body: axum::body::Bytes,
) -> Result<Json<Value>, StatusCode> {
    let given = headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer "))
        .unwrap_or_default();
    if !secure_eq(service.token.as_bytes(), given.as_bytes()) {
        return Err(StatusCode::UNAUTHORIZED);
    }
    let msg: Control = serde_json::from_slice(&body).map_err(|_| StatusCode::BAD_REQUEST)?;
    let scope = Scope {
        link: handle(&msg.link)?,
        group: handle(&msg.group)?,
        local_epoch: handle(&msg.local)?,
        remote_epoch: handle(&msg.remote)?,
    };
    let hash = parse_hex_hash(&msg.hash).ok_or(StatusCode::BAD_REQUEST)?;
    let cache = &service.tracker.discovery;
    let instant = Instant::now();
    let wall = now_ms();
    let deadline = |until: u64| {
        if until <= wall || until - wall > 30_000 {
            return Err(StatusCode::BAD_REQUEST);
        }
        Ok(instant + Duration::from_millis(until - wall))
    };
    if let Command::Arm {
        ref user,
        ref client,
        checked,
        until,
    } = msg.command
    {
        let until_instant = deadline(until)?;
        if user.is_empty() || user.len() > 128 || checked > wall || until - checked > 30_000 {
            return Err(StatusCode::BAD_REQUEST);
        }
        let peer_id = parse_hex_hash(client).ok_or(StatusCode::BAD_REQUEST)?;
        let owner = service
            .tracker
            .owners
            .existing(user)
            .ok_or(StatusCode::CONFLICT)?;
        let checked = instant
            .checked_sub(Duration::from_millis(wall - checked))
            .ok_or(StatusCode::BAD_REQUEST)?;
        let lease = Lease {
            scope,
            hash,
            checked,
            until: until_instant,
        };
        // The other commands name only the scope and hash. A second client under
        // the same pair could never be reached, so refuse it until this ends.
        let ok = cache.grant_if(lease, owner, peer_id, |e| {
            e.lease.scope != scope || (e.value.owner == owner && e.value.peer_id == peer_id)
        });
        return Ok(Json(json!({"ok":ok})));
    }
    // A close racing with an announce must dirty the segment on contention,
    // just like a local stop. Never let a late delivery recreate a grant.
    let closing = matches!(msg.command, Command::Close);
    let result: Option<Value> = cache.with_segment(hash, closing, |segment, _, now| {
        let matches = |lease: &Lease| lease.scope == scope && lease.hash == hash;
        if closing {
            for e in &mut segment.local {
                if e.is_some_and(|e| matches(&e.lease)) {
                    *e = None;
                }
            }
            for e in &mut segment.remote {
                if e.is_some_and(|e| matches(&e.lease)) {
                    *e = None;
                }
            }
            return Some(json!({"ok":true}));
        }
        let Some(local) = segment
            .local
            .iter_mut()
            .flatten()
            .find(|e| matches(&e.lease) && now < e.lease.until)
        else {
            return Some(json!({"ok":false}));
        };
        let until = wall
            + local
                .lease
                .until
                .saturating_duration_since(instant)
                .as_millis() as u64;
        match msg.command {
            Command::Poll => {
                let pending = local.value.interest == Interest::Pending;
                if pending {
                    local.value.interest = Interest::Sent;
                }
                Some(json!({
                    "ok": true, "request": pending, "seed": local.value.current.map(|p|p.seed),
                    "until": until
                }))
            }
            Command::Sample => {
                let peer = local
                    .value
                    .current
                    .filter(|p| p.seed && synthetic(p.addr.ip()))?;
                cache.observations.offer(&mut local.value.observation);
                Some(json!({"ok":true,"addr":peer.addr,"until":until}))
            }
            Command::Deliver { addr, until } => {
                if !synthetic(addr.ip())
                    || local.value.interest != Interest::Sent
                    || !local
                        .value
                        .current
                        .is_some_and(|p| !p.seed && synthetic(p.addr.ip()))
                {
                    return None;
                }
                let peer = endpoint(addr.ip(), addr.port(), true)?;
                let lease = Lease {
                    scope,
                    hash,
                    checked: now,
                    until: deadline(until).ok()?.min(local.lease.until),
                };
                if lease.until <= now {
                    return None;
                }
                expire(&mut segment.remote, now);
                if segment.remote.iter().flatten().any(|e| matches(&e.lease)) {
                    return None;
                }
                let ok = admit(
                    &mut segment.remote,
                    &mut segment.remote_end,
                    lease,
                    peer,
                    |_| false,
                );
                if ok {
                    local.value.interest = Interest::Delivered;
                }
                Some(json!({"ok":ok}))
            }
            _ => None,
        }
    });
    result.map(Json).ok_or(StatusCode::CONFLICT)
}

pub(crate) async fn start(tracker: Arc<Tracker>) -> Result<(), String> {
    let Ok(port) = std::env::var("TRACKER_LAB_PORT") else {
        return Ok(());
    };
    let token = std::env::var("TRACKER_LAB_TOKEN").unwrap_or_default();
    if std::env::var("TRACKER_LOOPBACK_ONLY").as_deref() != Ok("true")
        || std::env::var("NODE_ENV").as_deref() != Ok("test")
        || tracker.config.snapshot_path.is_some()
        || token.len() != 64
        || !token.bytes().all(|b| b.is_ascii_hexdigit())
    {
        return Err("invalid synthetic lab configuration".into());
    }
    if let Some(raw) = std::env::var_os("TRACKER_LAB_NEUTRAL_HASHES") {
        let invalid = "expected two distinct synthetic torrent hashes";
        let (a, b) = raw
            .to_str()
            .and_then(|s| s.split_once(','))
            .ok_or(invalid)?;
        let pair = [
            parse_hex_hash(a).ok_or(invalid)?,
            parse_hex_hash(b).ok_or(invalid)?,
        ];
        if pair[0] == pair[1] {
            return Err(invalid.into());
        }
        tracker.neutral_hashes.set(pair).map_err(|_| invalid)?;
    }
    let port = port.parse::<u16>().map_err(|_| "invalid lab port")?;
    let socket = TcpListener::bind(SocketAddr::from(([127, 0, 0, 1], port)))
        .await
        .map_err(|e| e.to_string())?;
    tracker.discovery.set_enabled(true);
    let router = Router::new()
        .route("/samples", post(control))
        .layer(DefaultBodyLimit::max(2048))
        .with_state(Arc::new(Service { tracker, token }));
    let limits = server::Limits {
        header_timeout: Duration::from_secs(2),
        max_connections: 8,
    };
    tokio::spawn(server::serve(
        socket,
        router,
        limits,
        std::future::pending(),
    ));
    Ok(())
}
