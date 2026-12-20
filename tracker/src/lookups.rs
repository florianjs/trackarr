//! Cached lookups for the announce hot path (port of `server/tracker/lookups.ts`).
//!
//! Users by passkey, torrents by info hash and snatches change rarely: they
//! are kept for 30 s, misses included (absorbs floods of bad passkeys).
//! Writes that matter clear the caches through `tracker:invalidate`.

use std::sync::Arc;
use std::time::Duration;

use deadpool_postgres::Pool;
use moka::future::Cache;

use crate::batch::Batch;
use crate::owners::Owners;
use crate::query::{Hash, to_hex};
use crate::swarms::Owner;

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
}

#[derive(Debug, Clone)]
pub struct TrackerTorrent {
    pub id: Arc<str>,
    pub is_active: bool,
    pub is_approved: bool,
    pub uploader_id: Option<Arc<str>>,
    /// Bytes
    pub size: u64,
}

pub type LookupError = Arc<String>;

type Snatch = (Arc<str>, Arc<str>);

pub struct Lookups {
    pool: Pool,
    user_reads: Batch<String, Option<Arc<TrackerUser>>>,
    torrent_reads: Batch<Hash, Option<Arc<TrackerTorrent>>>,
    snatch_reads: Batch<Snatch, bool>,
    users: Cache<String, Option<Arc<TrackerUser>>>,
    torrents: Cache<Hash, Option<Arc<TrackerTorrent>>>,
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

fn db_error(err: impl std::fmt::Display) -> String {
    err.to_string()
}

impl Lookups {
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
            users: cache(capacity),
            torrents: cache(capacity),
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
        self.users
            .try_get_with(passkey.to_owned(), async {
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
        let client = pool.get().await.map_err(db_error)?;
        let statement = client
            .prepare_cached(
                "SELECT u.id, u.is_banned, u.is_admin, u.is_moderator, u.uploaded, u.downloaded,
                    u.ip_hold, u.payment_pending
             FROM unnest($1::text[]) WITH ORDINALITY AS k(passkey, n)
             LEFT JOIN users u ON u.passkey = k.passkey ORDER BY k.n",
            )
            .await
            .map_err(db_error)?;
        let rows = client.query(&statement, &[&keys]).await.map_err(db_error)?;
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
                })))
            })
            .collect()
    }

    pub async fn torrent(
        &self,
        info_hash: &Hash,
    ) -> Result<Option<Arc<TrackerTorrent>>, LookupError> {
        self.torrents
            .try_get_with(*info_hash, self.torrent_reads.get(*info_hash))
            .await
    }

    async fn load_torrents(
        pool: Pool,
        hashes: Vec<Hash>,
    ) -> Result<Vec<Option<Arc<TrackerTorrent>>>, String> {
        let keys: Vec<_> = hashes.iter().map(to_hex).collect();
        let client = pool.get().await.map_err(db_error)?;
        let statement = client
            .prepare_cached(
                "SELECT t.id, t.is_active, t.is_approved, t.uploader_id, t.size
             FROM unnest($1::text[]) WITH ORDINALITY AS k(hash, n)
             LEFT JOIN torrents t ON t.info_hash = k.hash ORDER BY k.n",
            )
            .await
            .map_err(db_error)?;
        let rows = client.query(&statement, &[&keys]).await.map_err(db_error)?;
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
        self.snatches
            .try_get_with(key.clone(), self.snatch_reads.get(key))
            .await
    }

    async fn load_snatches(pool: Pool, pairs: Vec<Snatch>) -> Result<Vec<bool>, String> {
        let (users, torrents): (Vec<_>, Vec<_>) = pairs.iter().map(|(u, t)| (&**u, &**t)).unzip();
        let client = pool.get().await.map_err(db_error)?;
        let statement = client
            .prepare_cached(
                "SELECT EXISTS (SELECT 1 FROM hnr_tracking h
                    WHERE h.user_id = k.member AND h.torrent_id = k.torrent)
             FROM unnest($1::text[], $2::text[]) WITH ORDINALITY AS k(member, torrent, n)
             ORDER BY k.n",
            )
            .await
            .map_err(db_error)?;
        let rows = client
            .query(&statement, &[&users, &torrents])
            .await
            .map_err(db_error)?;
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
}
