//! Loopback lab only. No account keys, hashes, SQL text or peer identifiers.
use serde::Serialize;
use std::cell::Cell;
use std::sync::Mutex;
use std::time::{Instant, SystemTime, UNIX_EPOCH};

#[derive(Clone, Copy, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    User,
    Torrent,
    Snatch,
    Settings,
}

#[derive(Default, Clone, Copy)]
pub struct Reads {
    ns: [u64; 3],
    seen: u8,
    loads: u8,
}

impl Reads {
    pub fn fields(self) -> String {
        let [user, torrent, snatch] = self.ns;
        format!("{user} {torrent} {snatch} {} {}", self.seen, self.loads)
    }
}

tokio::task_local! {
    static READS: Cell<Reads>;
}

pub async fn capture<F: Future>(work: F) -> (F::Output, Reads) {
    READS
        .scope(Cell::default(), async {
            let result = work.await;
            (result, READS.with(Cell::get))
        })
        .await
}

// The initializer passed to try_get_with is polled only for the elected
// loader. Other callers may wait for it without issuing a read themselves.
pub async fn loader<F: Future>(kind: Kind, work: F) -> F::Output {
    loading(kind);
    work.await
}

pub fn loading(kind: Kind) {
    let _ = READS.try_with(|cell| {
        let mut reads = cell.get();
        reads.loads |= 1 << kind as usize;
        cell.set(reads);
    });
}

pub struct Read(Kind, Instant);
impl Read {
    pub fn start(kind: Kind) -> Self {
        Self(kind, Instant::now())
    }
}
impl Drop for Read {
    fn drop(&mut self) {
        let _ = READS.try_with(|cell| {
            let mut reads = cell.get();
            let index = self.0 as usize;
            reads.seen |= 1 << index;
            reads.ns[index] += self.1.elapsed().as_nanos() as u64;
            cell.set(reads);
        });
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Event {
    kind: Kind,
    start_us: u64,
    duration_ns: u64,
    keys: usize,
    completed: bool,
}

#[derive(Default, Serialize)]
pub struct Journal {
    events: Vec<Event>,
    dropped: usize,
}

impl Journal {
    fn push(&mut self, event: Event) {
        if self.events.len() < 8192 {
            self.events.push(event);
        } else {
            self.dropped += 1;
        }
    }
}

static EVENTS: Mutex<Journal> = Mutex::new(Journal {
    events: Vec::new(),
    dropped: 0,
});

pub fn drain() -> Journal {
    std::mem::take(&mut *EVENTS.lock().unwrap_or_else(|e| e.into_inner()))
}

// Record the whole PostgreSQL call (pool acquisition, prepare and query).
// Dropping the future on timeout must not be reported as a successful batch.
pub struct Span(Event, Instant);
impl Span {
    pub fn start(kind: Kind, keys: usize) -> Self {
        let start_us = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_micros() as u64;
        Self(
            Event {
                kind,
                keys,
                start_us,
                duration_ns: 0,
                completed: false,
            },
            Instant::now(),
        )
    }

    pub fn finish(mut self) {
        self.0.completed = true;
    }
}

impl Drop for Span {
    fn drop(&mut self) {
        let event = Event {
            duration_ns: self.1.elapsed().as_nanos() as u64,
            ..self.0
        };
        EVENTS.lock().unwrap_or_else(|e| e.into_inner()).push(event);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use moka::future::Cache;

    #[tokio::test]
    async fn concurrent_callers_share_one_load_but_keep_their_own_read_masks() {
        let cache = Cache::new(4);
        let lookup = || {
            capture(async {
                let _guard = Read::start(Kind::Torrent);
                cache
                    .try_get_with(
                        1,
                        loader(Kind::Torrent, async {
                            tokio::time::sleep(std::time::Duration::from_millis(1)).await;
                            Ok::<_, ()>(7)
                        }),
                    )
                    .await
                    .unwrap()
            })
        };
        let ((v1, a), (v2, b)) = tokio::join!(lookup(), lookup());
        assert_eq!((v1, v2), (7, 7));
        assert_eq!((a.seen, b.seen), (2, 2));
        assert_eq!(a.loads + b.loads, 2);
        assert!(a.ns[1] > 0 && b.ns[1] > 0);
        let (_, warm) = lookup().await;
        assert_eq!((warm.seen, warm.loads), (2, 0));
        let (_, empty) = capture(async {}).await;
        assert_eq!(empty.fields(), "0 0 0 0 0");
    }

    #[test]
    fn bounded_journal_reports_overflow() {
        let mut journal = Journal::default();
        for i in 0..8193 {
            journal.push(Event {
                kind: Kind::Settings,
                start_us: i,
                duration_ns: 1,
                keys: 0,
                completed: true,
            });
        }
        assert_eq!(journal.events.len(), 8192);
        assert_eq!(journal.dropped, 1);
        assert_eq!(journal.events[0].start_us, 0);
    }
}
