//! Abuse the web app should alert admins about. Queued in memory and pushed
//! to a capped Redis list (`tracker:abuse_events`) with the other periodic
//! writes; the app drains it (server/plugins/tracker-events.ts).

use std::collections::VecDeque;
use std::sync::Mutex;

use serde::Serialize;

use crate::redis_store::RedisStore;

pub const KEY: &str = "tracker:abuse_events";
/// Events kept in Redis and in memory: older ones are dropped, an alert
/// storm needs no more to be noticed
const MAX_EVENTS: usize = 1000;

/// `ip` is the hashed address (`crypto::hash_ip`, as in the peer lists the
/// web app shows): raw IPs never leave the tracker.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum AbuseEvent {
    /// Too many invalid passkeys / unknown torrents: refused for a minute
    BlockedClient { ip: String, failures: u32, at: u64 },
    /// Upload claimed beyond what the elapsed time allows (ratio cheat)
    ImpossibleUpload {
        ip: String,
        user_id: String,
        info_hash: String,
        claimed: u64,
        at: u64,
    },
    /// Upload credited in one announce beyond what the swarm can have taken
    /// (torrent size × leechers): plausible speed, implausible amount
    OversizedUpload {
        ip: String,
        user_id: String,
        info_hash: String,
        credited: u64,
        size: u64,
        /// Leechers of other users at that announce
        leechers: u32,
        at: u64,
    },
}

#[derive(Default)]
pub struct AbuseEvents {
    queue: Mutex<VecDeque<AbuseEvent>>,
}

impl AbuseEvents {
    fn lock(&self) -> std::sync::MutexGuard<'_, VecDeque<AbuseEvent>> {
        self.queue.lock().unwrap_or_else(|p| p.into_inner())
    }

    pub fn report(&self, event: AbuseEvent) {
        let mut queue = self.lock();
        if queue.len() == MAX_EVENTS {
            queue.pop_front();
        }
        queue.push_back(event);
    }

    pub async fn flush(&self, redis: &RedisStore) -> Result<(), String> {
        let events = std::mem::take(&mut *self.lock());
        if events.is_empty() {
            return Ok(());
        }
        let key = redis.key(KEY);
        let mut pipe = redis::pipe();
        for event in &events {
            let json = serde_json::to_string(event).map_err(|e| e.to_string())?;
            pipe.lpush(&key, json).ignore();
        }
        pipe.ltrim(&key, 0, MAX_EVENTS as isize - 1).ignore();
        if let Err(err) = redis.query::<()>(&pipe).await {
            // Keep them for the next attempt, before the ones reported since;
            // the newest win when over the cap
            let mut queue = self.lock();
            let room = MAX_EVENTS.saturating_sub(queue.len());
            for event in events.into_iter().rev().take(room) {
                queue.push_front(event);
            }
            return Err(err);
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn serializes_with_kind_tag() {
        let event = AbuseEvent::BlockedClient {
            ip: "71c3fe563ea5b0b4".into(),
            failures: 120,
            at: 42,
        };
        assert_eq!(
            serde_json::to_string(&event).unwrap(),
            r#"{"kind":"blocked_client","ip":"71c3fe563ea5b0b4","failures":120,"at":42}"#
        );
    }

    #[test]
    fn serializes_oversized_upload() {
        let event = AbuseEvent::OversizedUpload {
            ip: "71c3fe563ea5b0b4".into(),
            user_id: "u1".into(),
            info_hash: "ab".repeat(20),
            credited: 1_400_000_000,
            size: 1200,
            leechers: 1,
            at: 42,
        };
        assert_eq!(
            serde_json::to_string(&event).unwrap(),
            format!(
                r#"{{"kind":"oversized_upload","ip":"71c3fe563ea5b0b4","user_id":"u1","info_hash":"{}","credited":1400000000,"size":1200,"leechers":1,"at":42}}"#,
                "ab".repeat(20)
            )
        );
    }

    #[test]
    fn queue_is_capped_and_keeps_the_newest() {
        let events = AbuseEvents::default();
        for i in 0..MAX_EVENTS + 5 {
            events.report(AbuseEvent::BlockedClient {
                ip: String::new(),
                failures: 0,
                at: i as u64,
            });
        }
        let queue = events.lock();
        assert_eq!(queue.len(), MAX_EVENTS);
        let at = |e: Option<&AbuseEvent>| match e {
            Some(AbuseEvent::BlockedClient { at, .. }) => *at,
            _ => unreachable!(),
        };
        assert_eq!(at(queue.front()), 5);
        assert_eq!(at(queue.back()), (MAX_EVENTS + 4) as u64);
    }
}
