//! Public HTTP endpoints: `/announce` and `/scrape`.

use std::net::SocketAddr;
use std::sync::Arc;

use axum::Router;
use axum::extract::{ConnectInfo, RawQuery, State};
use axum::http::{HeaderMap, StatusCode, header};
use axum::response::{IntoResponse, Response};
use axum::routing::get;

use crate::client_ip::{client_ip, forwarded_for};
use crate::query::{self, MAX_SCRAPE_HASHES, Params};
use crate::response;
use crate::swarms::Applied;
use crate::tracker::Tracker;

pub fn router(tracker: Arc<Tracker>) -> Router {
    Router::new()
        .route("/announce", get(announce))
        .route("/scrape", get(scrape))
        .with_state(tracker)
}

/// Clients read the reason from the body, so failures are sent with 200.
fn bencoded(body: Vec<u8>) -> Response {
    (StatusCode::OK, [(header::CONTENT_TYPE, "text/plain")], body).into_response()
}

fn fail(reason: &str) -> Response {
    bencoded(response::failure(reason))
}

async fn announce(
    State(tracker): State<Arc<Tracker>>,
    ConnectInfo(remote): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    RawQuery(raw): RawQuery,
) -> Response {
    #[cfg(feature = "announce-timing")]
    let (arrival, start) = (std::time::SystemTime::now(), std::time::Instant::now());
    let params = Params::parse(raw.as_deref().unwrap_or(""));
    let request = match query::parse_announce(&params) {
        Ok(request) => request,
        Err(reason) => return fail(reason),
    };
    let user_agent = headers
        .get(header::USER_AGENT)
        .and_then(|value| value.to_str().ok());
    if !tracker
        .config
        .clients
        .allows_announce(request.event, &request.peer_id, user_agent)
    {
        return fail("Client not allowed");
    }
    let forwarded = forwarded_for(&headers);
    let Some(ip) = client_ip(remote, forwarded.as_deref(), tracker.config.trusted_hops) else {
        return fail("invalid ip");
    };
    let work = tracker.announce(&request, ip);
    #[cfg(feature = "announce-timing")]
    let (result, reads) = crate::timing::capture(work).await;
    #[cfg(not(feature = "announce-timing"))]
    let result = work.await;
    let response = announce_response(result);
    #[cfg(feature = "announce-timing")]
    let response = timed(response, arrival, start.elapsed(), reads);
    response
}

#[cfg(feature = "announce-timing")]
fn timed(
    mut response: Response,
    arrival: std::time::SystemTime,
    duration: std::time::Duration,
    reads: crate::timing::Reads,
) -> Response {
    if response.headers().contains_key("x-trackarr-announced")
        && let Ok(epoch) = arrival.duration_since(std::time::UNIX_EPOCH)
    {
        let value = format!(
            "{} {} {}",
            epoch.as_micros(),
            duration.as_nanos(),
            reads.fields()
        );
        if let Ok(header) = axum::http::HeaderValue::from_str(&value) {
            response.headers_mut().insert("x-lab-timing", header);
        }
    }
    response
}

// Both outcomes have HTTP status 200. Only the tracker can tell the proxy
// which routine successes it can omit from the access log.
fn announce_response(result: Result<(Vec<u8>, Applied), String>) -> Response {
    match result {
        Ok((body, Applied::Updated | Applied::Removed)) => {
            let mut response = bencoded(body);
            response.headers_mut().insert(
                "x-trackarr-announced",
                axum::http::HeaderValue::from_static("1"),
            );
            response
        }
        // Preserve the existing wire response for an ownership conflict,
        // but keep the access log for this ignored update.
        Ok((body, _)) => bencoded(body),
        Err(reason) => fail(&reason),
    }
}

async fn scrape(
    State(tracker): State<Arc<Tracker>>,
    ConnectInfo(remote): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    RawQuery(raw): RawQuery,
) -> Response {
    let params = Params::parse(raw.as_deref().unwrap_or(""));
    let request = match query::parse_scrape(&params) {
        Ok(request) => request,
        Err(reason) => return fail(reason),
    };
    if request.passkey.is_none() {
        return fail("Passkey required");
    }
    if request.info_hashes.is_empty() {
        return fail("info_hash required");
    }
    if request.info_hashes.len() > MAX_SCRAPE_HASHES {
        return fail("Too many info_hash values");
    }
    let forwarded = forwarded_for(&headers);
    let Some(ip) = client_ip(remote, forwarded.as_deref(), tracker.config.trusted_hops) else {
        return fail("invalid ip");
    };
    bencoded(tracker.scrape(&request, ip).await)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    #[cfg(feature = "announce-timing")]
    fn timing_is_only_attached_to_applied_announces() {
        use std::time::{Duration, UNIX_EPOCH};
        let stamp = |response| {
            timed(
                response,
                UNIX_EPOCH + Duration::from_secs(3),
                Duration::from_nanos(42),
                crate::timing::Reads::default(),
            )
        };
        let ok = stamp(announce_response(Ok((vec![], Applied::Updated))));
        assert_eq!(ok.headers()["x-lab-timing"], "3000000 42 0 0 0 0 0");
        for result in [Ok((vec![], Applied::NotOwner)), Err("Denied".into())] {
            assert!(
                !stamp(announce_response(result))
                    .headers()
                    .contains_key("x-lab-timing")
            );
        }
    }

    #[test]
    fn only_accepted_announces_can_skip_access_logging() {
        let body = response::announce(600, 0, 0, &[], true);
        let accepted = announce_response(Ok((body.clone(), Applied::Updated)));
        assert_eq!(accepted.headers()["x-trackarr-announced"], "1");
        for refused in [
            announce_response(Ok((body, Applied::NotOwner))),
            fail("invalid ip"),
            announce_response(Err("Invalid passkey".into())),
        ] {
            assert_eq!(refused.status(), StatusCode::OK);
            assert!(!refused.headers().contains_key("x-trackarr-announced"));
        }
    }
}
