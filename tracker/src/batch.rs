//! Combine cache misses waiting on the same type of read. The first request
//! starts immediately. While Postgres answers, the next batch forms naturally.
use std::sync::{
    Arc,
    atomic::{AtomicU64, Ordering},
};
use std::time::{Duration, Instant};
use tokio::sync::{mpsc, oneshot};

const MAX_BATCH: usize = 128;
const MAX_WAITING: usize = 2048;

type Reply<V> = oneshot::Sender<Result<V, String>>;

// One slow statement must not stop all misses of that kind indefinitely.
const READ_TIMEOUT: Duration = Duration::from_secs(5);

#[derive(Default)]
pub struct Counters {
    pub batches: AtomicU64,
    pub keys: AtomicU64,
    pub failed_batches: AtomicU64,
    pub busy_us: AtomicU64,
    pub rejected: AtomicU64,
}

pub struct Batch<K, V> {
    tx: mpsc::Sender<(K, Reply<V>)>,
    counters: Arc<Counters>,
}

impl<K: Send + 'static, V: Send + 'static> Batch<K, V> {
    /// The loader must return exactly one result per input, in input order.
    /// Timeout drops the loader future. A PostgreSQL loader must detach a
    /// busy connection on drop (see lookups::batch_query), since a timed
    /// out client read does not guarantee server-side cancellation.
    pub fn new<F, Fut>(load: F) -> Self
    where
        F: Fn(Vec<K>) -> Fut + Send + 'static,
        Fut: Future<Output = Result<Vec<V>, String>> + Send + 'static,
    {
        let (tx, mut rx) = mpsc::channel::<(K, Reply<V>)>(MAX_WAITING);
        let counters = Arc::new(Counters::default());
        let stats = counters.clone();
        tokio::spawn(async move {
            let mut queue = Vec::with_capacity(MAX_BATCH);
            while rx.recv_many(&mut queue, MAX_BATCH).await != 0 {
                let (keys, replies): (Vec<_>, Vec<_>) = queue
                    .drain(..)
                    .filter(|(_, reply)| !reply.is_closed())
                    .unzip();
                if keys.is_empty() {
                    continue;
                }
                let start = Instant::now();
                stats.batches.fetch_add(1, Ordering::Relaxed);
                stats.keys.fetch_add(keys.len() as u64, Ordering::Relaxed);
                let result = tokio::time::timeout(READ_TIMEOUT, load(keys))
                    .await
                    .unwrap_or_else(|_| Err("database lookup timed out".into()));
                stats
                    .busy_us
                    .fetch_add(start.elapsed().as_micros() as u64, Ordering::Relaxed);
                let failure = match result {
                    Ok(values) if values.len() == replies.len() => {
                        for (reply, value) in replies.into_iter().zip(values) {
                            let _ = reply.send(Ok(value));
                        }
                        continue;
                    }
                    Ok(_) => "incomplete lookup batch".to_owned(),
                    Err(error) => error,
                };
                stats.failed_batches.fetch_add(1, Ordering::Relaxed);
                for reply in replies {
                    let _ = reply.send(Err(failure.clone()));
                }
            }
        });
        Self { tx, counters }
    }

    pub fn metrics(&self) -> (&Counters, usize) {
        (&self.counters, MAX_WAITING - self.tx.capacity())
    }

    pub async fn get(&self, key: K) -> Result<V, String> {
        let (reply, receive) = oneshot::channel();
        self.tx.try_send((key, reply)).map_err(|_| {
            self.counters.rejected.fetch_add(1, Ordering::Relaxed);
            "lookup queue unavailable"
        })?;
        tokio::time::timeout(READ_TIMEOUT, receive)
            .await
            .map_err(|_| "lookup deadline exceeded")?
            .map_err(|_| "lookup worker stopped")?
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use futures_util::future::join_all;

    #[tokio::test]
    async fn keeps_order_across_batches_including_missing_and_repeated_keys() {
        let batch = Batch::new(|keys: Vec<usize>| async move {
            assert!(keys.len() <= MAX_BATCH);
            Ok(keys
                .into_iter()
                .map(|n| (n % 3 != 0).then_some(n))
                .collect())
        });
        let keys = (0..MAX_BATCH * 3).map(|i| i % 55);
        let got = join_all(keys.clone().map(|key| batch.get(key))).await;
        for (index, key) in keys.enumerate() {
            assert_eq!(got[index], Ok((key % 3 != 0).then_some(key)));
        }
    }

    #[tokio::test]
    async fn a_failed_batch_does_not_poison_later_reads() {
        let batch = Batch::new(|keys: Vec<usize>| async move {
            if keys.contains(&0) {
                Err("offline".to_owned())
            } else {
                Ok(keys)
            }
        });
        // The current-thread runtime queues all keys before the worker runs.
        let results = join_all((0..MAX_BATCH + 1).map(|key| batch.get(key))).await;
        assert!(results[..MAX_BATCH].iter().all(Result::is_err));
        assert_eq!(results[MAX_BATCH], Ok(MAX_BATCH));
        assert_eq!(batch.get(1).await, Ok(1));
    }

    #[tokio::test]
    async fn failure_never_turns_into_a_miss_or_another_members_result() {
        let batch = Batch::new(|keys: Vec<u8>| async move {
            match keys[0] {
                1 => Err("offline".to_owned()),
                2 => Ok(Vec::new()),
                _ => Ok(keys),
            }
        });
        assert_eq!(batch.get(1).await.unwrap_err(), "offline");
        assert!(batch.get(2).await.is_err());
        assert_eq!(batch.get(3).await.unwrap(), 3);
        let (stats, queued) = batch.metrics();
        assert_eq!(queued, 0);
        assert_eq!(stats.failed_batches.load(Ordering::Relaxed), 2);
        assert_eq!(stats.batches.load(Ordering::Relaxed), 3);
        assert_eq!(stats.keys.load(Ordering::Relaxed), 3);
    }
}
