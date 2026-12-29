//! Cached lookups for the announce hot path (port of `server/tracker/lookups.ts`).
//!
//! Users by passkey, torrents by info hash and snatches change rarely: they
//! are kept for 30 s, misses included (absorbs floods of bad passkeys).
//! Ownerless torrents are evicted after each lookup to enforce withdrawals.
//! Writes that matter clear the caches through `tracker:invalidate`.

use std::sync::{
    Arc,
    atomic::{AtomicU64, Ordering},
};
use std::time::Duration;

use deadpool_postgres::{Client, Pool};
use moka::future::Cache;
use tokio_postgres::{Row, types::ToSql};

use crate::batch::Batch;
use crate::owners::Owners;
use crate::query::{Hash, to_hex};
use crate::swarms::Owner;
#[cfg(feature = "announce-timing")]
use crate::timing::{self, Kind, Read, Span};

const TTL: Duration = Duration::from_secs(30);

#[derive(Debug, Clone)]
pub struct TrackerUser {
    pub id: Arc<str>,
    pub owner: Owner,
    pub is_banned: bool,
    /// Held by the multi-account guard until staff lifts it
    pub ip_hold: bool,
    /// Locked until the sign-up payment is confirmed
    pub payment_pending: bool,
    pub is_staff: bool,
    pub uploaded: i64,
    pub downloaded: i64,
    /// Torrents this member spent a freeleech token on, and when each token
    /// ends (Unix ms): it can end while the member is cached
    pub token_torrents: Vec<(String, i64)>,
}

impl TrackerUser {
    pub fn has_token_on(&self, torrent: &TrackerTorrent, now: u64) -> bool {
        self.token_torrents
            .iter()
            .any(|(id, until)| **id == *torrent.id && *until > now as i64)
    }
}

#[derive(Debug, Clone)]
pub struct TrackerTorrent {
    pub id: Arc<str>,
    pub is_active: bool,
    pub is_approved: bool,
    pub uploader_id: Option<Arc<str>>,
    /// Bytes
    pub size: u64,
    /// Active source-watch call deadline (Unix ms), if any
    pub call_until: Option<i64>,
}

pub type LookupError = Arc<String>;

type Snatch = (Arc<str>, Arc<str>);

pub struct Lookups {
    pool: Pool,
    user_reads: Batch<String, Option<Arc<TrackerUser>>>,
    torrent_reads: Batch<Hash, Option<Arc<TrackerTorrent>>>,
    snatch_reads: Batch<Snatch, bool>,
    users: Generations<String, Option<Arc<TrackerUser>>>,
    torrents: Generations<Hash, Option<Arc<TrackerTorrent>>>,
    snatches: Cache<Snatch, bool>,
}

fn cache<K, V>(capacity: u64) -> Cache<K, V>
where
    K: std::hash::Hash + Eq + Send + Sync + 'static,
    V: Clone + Send + Sync + 'static,
{
    Cache::builder()
        .max_capacity(capacity)
        .time_to_live(TTL)
        .build()
}

/// A cache whose reads never outlive an invalidation. Moka alone keeps what a
/// load brings back even if the entry was cleared while it ran: a ban, a spent
/// token or a withdrawn torrent would be ignored until the entry expires.
struct Generations<K, V> {
    entries: Cache<K, (u64, V)>,
    /// Goes up at each clearing, of everything or of one key
    current: AtomicU64,
    /// Generation of the last clearing of everything
    all: AtomicU64,
    /// Generation of the last clearing of one key. No size limit, which could
    /// drop one too early: they outlive any entry read before them, then expire.
    keys: Cache<K, u64>,
}

impl<K, V> Generations<K, V>
where
    K: std::hash::Hash + Eq + Clone + Send + Sync + 'static,
    V: Clone + Send + Sync + 'static,
{
    fn new(capacity: u64) -> Self {
        Generations {
            entries: cache(capacity),
            current: AtomicU64::new(0),
            all: AtomicU64::new(0),
            keys: Cache::builder().time_to_live(TTL * 2).build(),
        }
    }

    /// `load` must start a read of its own at each call
    async fn get<F>(&self, key: K, load: impl Fn() -> F) -> Result<V, LookupError>
    where
        F: Future<Output = Result<V, String>>,
    {
        let all = self.all.load(Ordering::SeqCst);
        let current = self.current.load(Ordering::SeqCst);
        loop {
            // Numbered before the read starts: too old at worst, never too new
            let read = async {
                let generation = self.current.load(Ordering::SeqCst);
                Ok::<_, String>((generation, load().await?))
            };
            let (generation, value) = self.entries.try_get_with(key.clone(), read).await?;
            // Most entries stop at the first test: nothing cleared since
            if generation >= current
                || (generation >= all && self.keys.get(&key).await.is_none_or(|k| generation >= k))
            {
                return Ok(value);
            }
            self.entries.invalidate(&key).await;
        }
    }

    fn invalidate_all(&self) {
        let generation = self.current.fetch_add(1, Ordering::SeqCst) + 1;
        self.all.fetch_max(generation, Ordering::SeqCst);
        self.entries.invalidate_all();
    }

    async fn invalidate(&self, key: &K) {
        let generation = self.current.fetch_add(1, Ordering::SeqCst) + 1;
        self.keys.insert(key.clone(), generation).await;
        self.entries.invalidate(key).await;
    }

    #[cfg(test)]
    async fn insert(&self, key: K, value: V) {
        let generation = self.current.load(Ordering::SeqCst);
        self.entries.insert(key, (generation, value)).await;
    }
}

fn db_error(err: impl std::fmt::Display) -> String {
    err.to_string()
}

// Dropping a query future does not stop the PostgreSQL statement. If the
// batch times out during prepare or query, detach and close this connection
// instead of letting Fast recycling queue another batch behind that statement.
struct InFlight(Option<Client>);

impl Drop for InFlight {
    fn drop(&mut self) {
        if let Some(client) = self.0.take() {
            drop(Client::take(client));
        }
    }
}

async fn batch_query(
    pool: &Pool,
    sql: &str,
    params: &[&(dyn ToSql + Sync)],
) -> Result<Vec<Row>, String> {
    let mut pending = InFlight(Some(pool.get().await.map_err(db_error)?));
    let client = pending.0.as_ref().unwrap();
    let statement = client.prepare_cached(sql).await.map_err(db_error)?;
    let rows = client.query(&statement, params).await.map_err(db_error)?;
    // The response was consumed. Normal drop returns the client to the pool.
    drop(pending.0.take());
    Ok(rows)
}

impl Lookups {
    #[cfg(test)]
    pub(crate) async fn prime(
        &self,
        key: &str,
        user: TrackerUser,
        hash: Hash,
        torrent: TrackerTorrent,
    ) {
        self.users
            .insert(key.to_owned(), Some(Arc::new(user)))
            .await;
        self.torrents.insert(hash, Some(Arc::new(torrent))).await;
    }

    pub fn new(pool: Pool, owners: Arc<Owners>, capacity: u64) -> Self {
        let users = pool.clone();
        let torrents = pool.clone();
        let snatches = pool.clone();
        Lookups {
            pool,
            user_reads: Batch::new(move |keys| {
                Self::load_users(users.clone(), owners.clone(), keys)
            }),
            torrent_reads: Batch::new(move |keys| Self::load_torrents(torrents.clone(), keys)),
            snatch_reads: Batch::new(move |keys| Self::load_snatches(snatches.clone(), keys)),
            users: Generations::new(capacity),
            torrents: Generations::new(capacity),
            snatches: cache(capacity * 2),
        }
    }

    pub fn metrics(&self) -> [(&'static str, (&crate::batch::Counters, usize)); 3] {
        [
            ("user", self.user_reads.metrics()),
            ("torrent", self.torrent_reads.metrics()),
            ("snatch", self.snatch_reads.metrics()),
        ]
    }

    pub async fn user(&self, passkey: &str) -> Result<Option<Arc<TrackerUser>>, LookupError> {
        #[cfg(feature = "announce-timing")]
        let _read = Read::start(Kind::User);
        self.users
            .get(passkey.to_owned(), || async {
                #[cfg(feature = "announce-timing")]
                timing::loading(Kind::User);
                self.user_reads.get(passkey.to_owned()).await
            })
            .await
    }

    // WITH ORDINALITY and LEFT JOIN preserve every request slot, including
    // unknown keys. Never assign rows by the database's natural return order.
    async fn load_users(
        pool: Pool,
        owners: Arc<Owners>,
        keys: Vec<String>,
    ) -> Result<Vec<Option<Arc<TrackerUser>>>, String> {
        #[cfg(feature = "announce-timing")]
        let span = Span::start(Kind::User, keys.len());
        let rows = batch_query(
            &pool,
            "SELECT u.id, u.is_banned, u.is_admin, u.is_moderator, u.uploaded, u.downloaded,
                    u.ip_hold, u.payment_pending,
                    ARRAY(SELECT f.torrent_id FROM freeleech_token_uses f
                          WHERE f.user_id = u.id
                            AND f.expires_at > extract(epoch from now()) * 1000
                          ORDER BY f.torrent_id),
                    ARRAY(SELECT f.expires_at FROM freeleech_token_uses f
                          WHERE f.user_id = u.id
                            AND f.expires_at > extract(epoch from now()) * 1000
                          ORDER BY f.torrent_id)
             FROM unnest($1::text[]) WITH ORDINALITY AS k(passkey, n)
             LEFT JOIN users u ON u.passkey = k.passkey
               AND (u.reserved_until IS NULL OR u.reserved_until <= extract(epoch from now()) * 1000)
             ORDER BY k.n",
            &[&keys],
        )
        .await?;
        #[cfg(feature = "announce-timing")]
        span.finish();
        rows.into_iter()
            .map(|row| {
                let Some(id) = row.try_get::<_, Option<&str>>(0).map_err(db_error)? else {
                    return Ok(None);
                };
                let id: Arc<str> = Arc::from(id);
                Ok(Some(Arc::new(TrackerUser {
                    owner: owners.intern(&id),
                    id,
                    is_banned: row.try_get(1).map_err(db_error)?,
                    ip_hold: row.try_get(6).map_err(db_error)?,
                    payment_pending: row.try_get(7).map_err(db_error)?,
                    is_staff: row.try_get::<_, bool>(2).map_err(db_error)?
                        || row.try_get::<_, bool>(3).map_err(db_error)?,
                    uploaded: row.try_get(4).map_err(db_error)?,
                    downloaded: row.try_get(5).map_err(db_error)?,
                    token_torrents: row
                        .try_get::<_, Vec<String>>(8)
                        .map_err(db_error)?
                        .into_iter()
                        .zip(row.try_get::<_, Vec<i64>>(9).map_err(db_error)?)
                        .collect(),
                })))
            })
            .collect()
    }

    pub async fn torrent(
        &self,
        info_hash: &Hash,
    ) -> Result<Option<Arc<TrackerTorrent>>, LookupError> {
        #[cfg(feature = "announce-timing")]
        let _read = Read::start(Kind::Torrent);
        let load = || {
            let load = self.torrent_reads.get(*info_hash);
            #[cfg(feature = "announce-timing")]
            let load = timing::loader(Kind::Torrent, load);
            load
        };
        let row = self.torrents.get(*info_hash, load).await?;
        // Imported listings have no local uploader. Keep batching concurrent
        // reads, but never rely on Pub/Sub delivery for their next announce:
        // the last permitted source may have disappeared in the meantime.
        if row.as_ref().is_some_and(|t| t.uploader_id.is_none()) {
            self.torrents.entries.invalidate(info_hash).await;
        }
        Ok(row)
    }

    async fn load_torrents(
        pool: Pool,
        hashes: Vec<Hash>,
    ) -> Result<Vec<Option<Arc<TrackerTorrent>>>, String> {
        let keys: Vec<_> = hashes.iter().map(to_hex).collect();
        #[cfg(feature = "announce-timing")]
        let span = Span::start(Kind::Torrent, keys.len());
        let rows = batch_query(
            &pool,
            "SELECT t.id, t.is_active, t.is_approved, t.uploader_id, t.size, w.call_until
             FROM unnest($1::text[]) WITH ORDINALITY AS k(hash, n)
             LEFT JOIN torrents t ON t.info_hash = k.hash
             LEFT JOIN source_watch w ON w.torrent_id = t.id ORDER BY k.n",
            &[&keys],
        )
        .await?;
        #[cfg(feature = "announce-timing")]
        span.finish();
        rows.into_iter()
            .map(|row| {
                let Some(id) = row.try_get::<_, Option<&str>>(0).map_err(db_error)? else {
                    return Ok(None);
                };
                Ok(Some(Arc::new(TrackerTorrent {
                    id: Arc::from(id),
                    is_active: row.try_get(1).map_err(db_error)?,
                    is_approved: row.try_get(2).map_err(db_error)?,
                    uploader_id: row
                        .try_get::<_, Option<&str>>(3)
                        .map_err(db_error)?
                        .map(Arc::from),
                    size: u64::try_from(row.try_get::<_, i64>(4).map_err(db_error)?).unwrap_or(0),
                    call_until: row.try_get::<_, Option<i64>>(5).map_err(db_error)?,
                })))
            })
            .collect()
    }

    /// Whether the user really completed the torrent (an HnR entry exists)
    pub async fn has_snatched(
        &self,
        user_id: &Arc<str>,
        torrent_id: &Arc<str>,
    ) -> Result<bool, LookupError> {
        let key = (user_id.clone(), torrent_id.clone());
        #[cfg(feature = "announce-timing")]
        let _read = Read::start(Kind::Snatch);
        let load = self.snatch_reads.get(key.clone());
        #[cfg(feature = "announce-timing")]
        let load = timing::loader(Kind::Snatch, load);
        self.snatches.try_get_with(key, load).await
    }

    async fn load_snatches(pool: Pool, pairs: Vec<Snatch>) -> Result<Vec<bool>, String> {
        let (users, torrents): (Vec<_>, Vec<_>) = pairs.iter().map(|(u, t)| (&**u, &**t)).unzip();
        #[cfg(feature = "announce-timing")]
        let span = Span::start(Kind::Snatch, pairs.len());
        let rows = batch_query(
            &pool,
            "SELECT EXISTS (SELECT 1 FROM hnr_tracking h
                    WHERE h.user_id = k.member AND h.torrent_id = k.torrent)
             FROM unnest($1::text[], $2::text[]) WITH ORDINALITY AS k(member, torrent, n)
             ORDER BY k.n",
            &[&users, &torrents],
        )
        .await?;
        #[cfg(feature = "announce-timing")]
        span.finish();
        rows.into_iter()
            .map(|row| row.try_get(0).map_err(db_error))
            .collect()
    }

    pub async fn mark_snatched(&self, user_id: &Arc<str>, torrent_id: &Arc<str>) {
        self.snatches
            .insert((user_id.clone(), torrent_id.clone()), true)
            .await;
    }

    /// Info hashes (hex) among `hashes` that are active and approved
    pub async fn scrapable(&self, hashes: &[Hash]) -> Result<Vec<String>, String> {
        let hex: Vec<String> = hashes.iter().map(to_hex).collect();
        let client = self.pool.get().await.map_err(db_error)?;
        let statement = client
            .prepare_cached(
                "SELECT info_hash FROM torrents \
                 WHERE info_hash = ANY($1) AND is_active AND is_approved",
            )
            .await
            .map_err(db_error)?;
        let rows = client.query(&statement, &[&hex]).await.map_err(db_error)?;
        Ok(rows.iter().map(|row| row.get(0)).collect())
    }

    pub fn invalidate_users(&self) {
        self.users.invalidate_all();
    }

    pub fn invalidate_torrents(&self) {
        self.torrents.invalidate_all();
    }

    pub async fn invalidate_torrent(&self, info_hash: &Hash) {
        self.torrents.invalidate(info_hash).await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::sync::Notify;
    use tokio::time::timeout;

    #[tokio::test]
    async fn a_load_running_during_an_invalidation_is_not_kept() {
        for one_key in [false, true] {
            let cache = Generations::<&str, u64>::new(10);
            let reads = AtomicU64::new(0);
            let (reading, release) = (Notify::new(), Notify::new());
            // Each read returns its number; only the first one is held back
            let load = || async {
                let n = reads.fetch_add(1, Ordering::SeqCst) + 1;
                if n == 1 {
                    reading.notify_one();
                    release.notified().await;
                }
                Ok(n)
            };
            let during = async {
                reading.notified().await;
                if one_key {
                    cache.invalidate(&"key").await;
                } else {
                    cache.invalidate_all();
                }
                // Joins the running load, which began before the change
                let late = cache.get("key", load);
                let (late, ()) = tokio::join!(late, async { release.notify_one() });
                late
            };
            let (_, late) = tokio::join!(cache.get("key", load), during);
            assert_eq!(late, Ok(2), "one key: {one_key}");
            // Kept from then on
            assert_eq!(cache.get("key", load).await, Ok(2));
            assert_eq!(reads.load(Ordering::SeqCst), 2);
        }
    }

    #[tokio::test]
    async fn clearing_one_key_keeps_the_others() {
        let cache = Generations::<&str, u64>::new(10);
        cache.insert("kept", 1).await;
        cache.insert("cleared", 1).await;
        cache.invalidate(&"cleared").await;
        let read = || async { Ok(2) };
        assert_eq!(cache.get("kept", read).await, Ok(1));
        assert_eq!(cache.get("cleared", read).await, Ok(2));
        // A later clearing of everything still reaches both
        cache.invalidate_all();
        let read = || async { Ok(3) };
        assert_eq!(cache.get("kept", read).await, Ok(3));
        assert_eq!(cache.get("cleared", read).await, Ok(3));
    }

    #[tokio::test]
    async fn a_stale_load_nobody_waited_for_is_read_again() {
        let users = Generations::<&str, u64>::new(10);
        users.invalidate_all();
        users.entries.insert("key", (0, 1)).await;
        assert_eq!(users.get("key", || async { Ok(2) }).await, Ok(2));
    }

    #[tokio::test]
    #[ignore = "requires a disposable PostgreSQL database"]
    async fn cancelled_batch_detaches_the_busy_connection() {
        assert_eq!(std::env::var("TRACKARR_SCALE_TEST").as_deref(), Ok("1"));
        let pool = crate::db::pool().unwrap();
        let pid = async || {
            batch_query(&pool, "SELECT pg_backend_pid()", &[])
                .await
                .unwrap()[0]
                .get::<_, i32>(0)
        };
        let original = pid().await;
        assert_eq!(pid().await, original);
        let slow = batch_query(&pool, "SELECT pg_sleep(2)", &[]);
        assert!(timeout(Duration::from_millis(100), slow).await.is_err());
        assert_eq!(pool.status().size, 0);
        let fresh = timeout(Duration::from_secs(1), pid()).await.unwrap();
        assert_ne!(fresh, original);
        assert_eq!(pid().await, fresh);
    }
}
