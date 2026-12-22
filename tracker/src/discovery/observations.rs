//! Aggregate diagnostics for the synthetic lab. No identity, ledger or abuse
//! event sink. An offered endpoint does not prove a connection or a transfer.
use crate::{credit, swarms::Outcome};
use std::sync::atomic::{AtomicU64, Ordering::Relaxed};

#[derive(Clone, Copy, Default)]
pub(super) struct Session {
    offered: bool,
    uncredited: bool,
    mixed: bool,
}

#[derive(Default)]
pub(crate) struct Totals {
    offered: AtomicU64,
    uncredited: AtomicU64,
    bytes: AtomicU64,
    mixed: AtomicU64,
}

impl Totals {
    pub(super) fn offer(&self, session: &mut Session) {
        if !session.offered {
            session.offered = true;
            self.offered.fetch_add(1, Relaxed);
        }
    }

    /// Called in swarm order, before a stop discards the session. A window
    /// can have both kinds of intervals. Count each kind once per window.
    pub(super) fn record(
        &self,
        session: &mut Session,
        outcome: &Outcome,
        uploaded: u64,
        rate: u64,
    ) {
        if !session.offered || !outcome.account {
            return;
        }
        let Some(previous) = &outcome.previous else {
            return;
        };
        if !previous.seeder {
            return;
        }
        let delta = uploaded
            .saturating_sub(previous.uploaded)
            .min(credit::ceiling(previous, outcome.now, rate));
        if delta == 0 {
            return;
        }
        if outcome.other_leechers + outcome.departed.leechers == 0 {
            if !session.uncredited {
                self.uncredited.fetch_add(1, Relaxed);
                session.uncredited = true;
            }
            self.bytes.fetch_add(delta, Relaxed);
        } else if !session.mixed {
            self.mixed.fetch_add(1, Relaxed);
            session.mixed = true;
        }
    }

    pub(crate) fn append_metrics(&self, body: &mut String) {
        for (suffix, counter) in [
            ("offered_sessions", &self.offered),
            ("uncredited_sessions", &self.uncredited),
            ("uncredited_claim_bytes", &self.bytes),
            ("mixed_sessions", &self.mixed),
        ] {
            let name = format!("trackarr_tracker_peer_lab_{suffix}_total");
            body.push_str(&format!(
                "# TYPE {name} counter\n{name} {}\n",
                counter.load(Relaxed)
            ));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        query::Event,
        swarms::{PeerUpdate, Swarms},
    };

    #[test]
    fn bounded_claims_count_once_per_window_without_turning_into_credit() {
        let swarms = Swarms::default();
        let totals = Totals::default();
        let mut session = Session::default();
        let announce = |owner, peer, uploaded, left, now, event| {
            swarms.announce(&PeerUpdate {
                info_hash: [0; 20],
                peer_id: [peer; 20],
                owner,
                ip: "127.0.0.1".parse().unwrap(),
                port: 6881,
                uploaded,
                downloaded: 0,
                left: Some(left),
                event,
                numwant: 0,
                clock: || now,
            })
        };
        let mut check = |at, up, event, expected| {
            let o = announce(1, 1, up, 0, at, event);
            let credit =
                credit::compute_credit(o.previous.as_ref(), up, 0, o.now, o.other_leechers, 0, 100);
            assert_eq!(credit.uploaded, expected);
            totals.record(&mut session, &o, up, 100);
        };
        check(1000, 0, Event::Started, 0);
        check(4000, 100, Event::Update, 0);
        assert_eq!(totals.bytes.load(Relaxed), 0);
        totals.offer(&mut session);
        totals.offer(&mut session);
        let mut update = |at, up, event| {
            let o = announce(1, 1, up, 0, at, event);
            totals.record(&mut session, &o, up, 100);
            credit::compute_credit(o.previous.as_ref(), up, 0, o.now, o.other_leechers, 0, 100)
                .uploaded
        };
        announce(1, 2, 0, 100, 4100, Event::Started); // same account
        assert_eq!(update(7000, 100_100, Event::Update), 0);
        assert_eq!(update(7001, 100_120, Event::Update), 0); // deduplicated
        assert_eq!(update(10000, 0, Event::Update), 0); // counter reset
        assert_eq!(update(13000, 25, Event::Update), 0);
        assert_eq!(totals.bytes.load(Relaxed), 325);
        announce(2, 3, 0, 100, 14000, Event::Started);
        assert_eq!(update(16000, 1_000_025, Event::Update), 300);
        assert_eq!(update(19000, 1_000_050, Event::Stopped), 25);
        assert_eq!(totals.offered.load(Relaxed), 1);
        assert_eq!(totals.uncredited.load(Relaxed), 1);
        assert_eq!(totals.mixed.load(Relaxed), 1);
        assert_eq!(totals.bytes.load(Relaxed), 325);
    }
}
