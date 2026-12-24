//! Announce and scrape, end to end (port of `server/tracker/index.ts` filter
//! and `handlers.ts`).

use std::net::IpAddr;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, RwLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use deadpool_postgres::Pool;
use time::OffsetDateTime;

use crate::abuse::{self, FailureLimiter};
use crate::config::Config;
use crate::credit::{self, SeedingSets};
use crate::crypto::hash_ip;
use crate::discovery::Discovery;
use crate::events::{AbuseEvent, AbuseEvents};
use crate::invalidate::Invalidation;
use crate::ledger::{self, Ledger, UserDelta};
use crate::lookups::{Lookups, TrackerTorrent, TrackerUser};
use crate::owners::Owners;
use crate::publish::{self, Completed, PublishState};
use crate::query::{AnnounceRequest, Event, Hash, ScrapeRequest, to_hex};
use crate::redis_store::RedisStore;
use crate::response::{self, ScrapeEntry};
use crate::rules::{self, Access};
use crate::settings::Settings;
use crate::snapshot;
use crate::swarms::{Applied, Outcome, PeerUpdate, Swarms};

#[cfg(test)]
mod tests;

const INTERNAL_ERROR: &str = "Internal tracker error";

/// Eligible seeding time for one announce and the bonus points it earns.
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct SeedingCredit {
    pub seconds: u64,
    pub points: f64,
}

pub fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as u64)
}

pub struct Tracker {
    pub config: Config,
    pub pool: Pool,
    pub swarms: Swarms,
    pub(crate) discovery: Discovery,
    #[cfg(feature = "peer-lab")]
    pub(crate) neutral_hashes: std::sync::OnceLock<[Hash; 2]>,
    pub lookups: Lookups,
    pub ledger: Ledger,
    pub redis: RedisStore,
    pub completed: Completed,
    pub(crate) owners: Arc<Owners>,
    pub limiter: FailureLimiter,
    pub events: AbuseEvents,
    seeding: SeedingSets,
    ip_secret: String,
    settings: RwLock<Arc<Settings>>,
    /// Successful announces since start
    pub announces: AtomicU64,
    /// (announces, time) at the last sweep, for the rate below
    rate_sample: std::sync::Mutex<(u64, u64)>,
    /// Announces per second over the last sweep interval (f64 bits)
    announce_rate: AtomicU64,
    started_at: u64,
    /// No publishing until swarms refilled; zero after restoring a fresh snapshot
    warmup_ms: u64,
    publish_state: tokio::sync::Mutex<PublishState>,
    /// A full resync has been published: dirty patches are now meaningful
    synced: AtomicBool,
}

impl Tracker {
    pub fn new(
        config: Config,
        pool: Pool,
        redis: RedisStore,
        ip_secret: String,
        settings: Settings,
    ) -> Self {
        let now = now_ms();
        let recovered = config.snapshot_path.as_deref().and_then(|path| {
            match snapshot::load(path, config.max_peers_per_user, config.intervals, now) {
                Ok(snapshot) => snapshot,
                Err(err) => {
                    tracing::warn!("snapshot {} ignored: {err}", path.display());
                    None
                }
            }
        });
        let mut warmup = config.warmup;
        let (swarms, owners) = match recovered {
            Some(snapshot) => {
                tracing::info!("restored {} peers", snapshot.count);
                if now.saturating_sub(snapshot.saved_at)
                    < u64::from(config.intervals.longest()) * 1000
                {
                    warmup = 0;
                }
                (snapshot.swarms, snapshot.owners)
            }
            None => (
                Swarms::with_intervals(config.max_peers_per_user, config.intervals),
                Owners::default(),
            ),
        };
        let owners = Arc::new(owners);
        Tracker {
            lookups: Lookups::new(pool.clone(), owners.clone(), config.cache_capacity),
            owners,
            redis,
            completed: Completed::default(),
            announces: AtomicU64::new(0),
            rate_sample: std::sync::Mutex::new((0, now_ms())),
            announce_rate: AtomicU64::new(0),
            started_at: now_ms(),
            warmup_ms: warmup.saturating_mul(1000),
            publish_state: tokio::sync::Mutex::default(),
            synced: AtomicBool::new(false),
            swarms,
            discovery: Discovery::default(),
            #[cfg(feature = "peer-lab")]
            neutral_hashes: std::sync::OnceLock::new(),
            limiter: FailureLimiter::new(config.max_failures_per_minute),
            events: AbuseEvents::default(),
            config,
            pool,
            ledger: Ledger::default(),
            seeding: SeedingSets::default(),
            ip_secret,
            settings: RwLock::new(Arc::new(settings)),
        }
    }

    /// What abuse events carry instead of the address
    fn hash_ip(&self, ip: IpAddr) -> String {
        hash_ip(&self.ip_secret, ip, OffsetDateTime::now_utc())
    }

    pub fn settings(&self) -> Arc<Settings> {
        self.settings
            .read()
            .unwrap_or_else(|p| p.into_inner())
            .clone()
    }

    pub async fn reload_settings(&self) -> Result<(), String> {
        #[cfg(feature = "announce-timing")]
        let span = crate::timing::Span::start(crate::timing::Kind::Settings, 0);
        let settings = Settings::load(&self.pool).await?;
        let mut current = self.settings.write().unwrap_or_else(|p| p.into_inner());
        if **current != settings {
            self.discovery.invalidate();
            *current = Arc::new(settings);
        }
        #[cfg(feature = "announce-timing")]
        span.finish();
        Ok(())
    }

    pub async fn announce(
        &self,
        request: &AnnounceRequest,
        ip: IpAddr,
    ) -> Result<(Vec<u8>, Applied), String> {
        let Some(passkey) = request.passkey.as_deref() else {
            return Err("Passkey required".into());
        };
        let started = now_ms();
        let user = self.lookup_user(passkey, ip, started).await?;
        // A refused account cannot use any torrent. Avoid a second database
        // lookup (and a negative cache entry) for these requests.
        let Some(user) = user else {
            return Err("Invalid passkey".into());
        };
        if let Some(reason) = rules::account_denial(&user) {
            return Err(reason.into());
        }
        let torrent = self
            .lookups
            .torrent(&request.info_hash)
            .await
            .map_err(internal)?;
        if torrent.is_none() {
            self.limiter
                .counters
                .unknown_torrent
                .fetch_add(1, Ordering::Relaxed);
            self.record_failure(ip, started);
        }
        let settings = self.settings();
        let freeleech =
            settings.freeleech_enabled && settings.freeleech_active(OffsetDateTime::now_utc());

        // Credit not flushed yet still counts towards the ratio
        let adjusted = (settings.min_ratio > 0.0 && !freeleech).then(|| {
            let pending = self.ledger.pending_user(&user.id);
            TrackerUser {
                uploaded: user.uploaded + pending.uploaded,
                downloaded: user.downloaded + pending.downloaded,
                ..(*user).clone()
            }
        });

        match rules::check(
            Some(adjusted.as_ref().unwrap_or(&user)),
            torrent.as_deref(),
            settings.min_ratio,
            freeleech,
        ) {
            Access::Allowed => {}
            Access::Denied(reason) => return Err(reason),
            Access::NeedsSnatch(reason) => {
                let snatched = match &torrent {
                    Some(torrent) if request.is_seeder() => self
                        .lookups
                        .has_snatched(&user.id, &torrent.id)
                        .await
                        .map_err(internal)?,
                    _ => false,
                };
                if !snatched {
                    return Err(reason);
                }
            }
        }
        // Both exist once access is granted
        let Some(torrent) = torrent else {
            return Err(INTERNAL_ERROR.into());
        };

        let update = PeerUpdate {
            info_hash: request.info_hash,
            peer_id: request.peer_id,
            owner: user.owner,
            ip,
            port: request.port,
            uploaded: request.uploaded,
            downloaded: request.downloaded,
            left: request.left,
            event: request.event,
            numwant: request.numwant,
            clock: now_ms,
        };
        let mut eligible = false;
        let outcome = if self.discovery.initialized() {
            self.swarms.announce_observed(&update, |outcome| {
                eligible = self.discovery.observe_announce(
                    &update,
                    outcome,
                    torrent.is_approved,
                    self.config.max_rate_bytes,
                );
            })
        } else {
            self.swarms.announce(&update)
        };

        if self.config.debug {
            tracing::debug!(
                info_hash = %to_hex(&request.info_hash),
                event = ?request.event,
                applied = ?outcome.applied,
                seeders = outcome.seeders,
                leechers = outcome.leechers,
                "announce"
            );
        }

        if outcome.applied == Applied::TooManyPeers {
            self.limiter
                .counters
                .too_many_peers
                .fetch_add(1, Ordering::Relaxed);
            return Err("Too many peers for this torrent".into());
        }

        if outcome.account && outcome.previous.is_some() {
            self.account(request, &user, &torrent, &settings, freeleech, &outcome, ip)
                .await;
        }

        self.announces.fetch_add(1, Ordering::Relaxed);
        let interval = self.config.intervals.seconds(request.is_seeder());
        let body = if eligible && request.compact && request.numwant > outcome.peers.len() {
            let extra = self.discovery.select(&update, &outcome.peers);
            #[cfg(feature = "peer-lab")]
            let interval = if !request.is_seeder()
                && outcome.seeders == 0
                && extra.is_empty()
                && self.discovery.request_once(&update)
            {
                interval.min(5)
            } else {
                interval
            };
            response::compact_announce(
                interval,
                outcome.seeders,
                outcome.leechers,
                &outcome.peers,
                &extra,
            )
        } else {
            response::announce(
                interval,
                outcome.seeders,
                outcome.leechers,
                &outcome.peers,
                request.compact,
            )
        };
        Ok((body, outcome.applied))
    }

    #[allow(clippy::too_many_arguments)]
    async fn account(
        &self,
        request: &AnnounceRequest,
        user: &TrackerUser,
        torrent: &Arc<TrackerTorrent>,
        settings: &Settings,
        freeleech: bool,
        outcome: &Outcome,
        ip: IpAddr,
    ) {
        let now = outcome.now;
        if let Some(claimed) = credit::impossible_upload(
            outcome.previous.as_ref(),
            request.uploaded,
            now,
            self.config.max_rate_bytes,
        ) {
            self.events.report(AbuseEvent::ImpossibleUpload {
                ip: self.hash_ip(ip),
                user_id: user.id.to_string(),
                info_hash: to_hex(&request.info_hash),
                claimed,
                at: now,
            });
        }
        let credit = credit::compute_credit(
            outcome.previous.as_ref(),
            request.uploaded,
            request.downloaded,
            now,
            outcome.other_leechers,
            credit::departed_bytes(outcome.departed, torrent.size),
            self.config.max_rate_bytes,
        );
        let recipients = outcome.other_leechers + outcome.departed.leechers;
        if credit::oversized_upload(credit.uploaded, torrent.size, recipients) {
            self.events.report(AbuseEvent::OversizedUpload {
                ip: self.hash_ip(ip),
                user_id: user.id.to_string(),
                info_hash: to_hex(&request.info_hash),
                credited: credit.uploaded,
                size: torrent.size,
                leechers: recipients,
                at: now,
            });
        }
        let seeding = request.is_seeder();
        let elapsed_seconds = outcome.seed_seconds;

        // Verify and count eligible seeding time even when bonus points are off;
        // points are only paid while bonus is enabled with a positive rate.
        let seeding_credit = if elapsed_seconds > 0 {
            self.seeding_credit(
                user,
                torrent,
                &request.info_hash,
                settings,
                elapsed_seconds,
                now,
            )
            .await
        } else {
            SeedingCredit::default()
        };
        let bonus = seeding_credit.points;

        // Split credited seed time at UTC midnight so each day gets its share.
        // An announce spanning midnight must not push all seconds into the later day.
        if seeding_credit.seconds > 0 {
            let mut remaining = seeding_credit.seconds;
            // Anchor at the start of the credited trailing window. The cap in
            // `seeding_credit` already bounds how far back it reaches; walking
            // from `previous.updated_at` would credit a second peer's seconds
            // to the wrong day when its last update predates the window.
            let mut cursor = now.saturating_sub(seeding_credit.seconds * 1000);
            while remaining > 0 {
                let day = ledger::utc_day(cursor);
                let day_end_ms = (day as u64 + 1) * ledger::DAY_MS;
                let seconds_in_day =
                    (day_end_ms.saturating_sub(cursor) / 1000).min(remaining) as i64;
                if seconds_in_day > 0 {
                    self.ledger.add_daily_seed(&user.id, day, seconds_in_day);
                }
                remaining = remaining.saturating_sub(seconds_in_day as u64);
                cursor = day_end_ms;
            }
            // Credit a reseed answer for the seeding announce while the call
            // is still open; the ledger deduplicates by user, torrent and call.
            if let Some(call_until) = seeding
                .then_some(torrent.call_until)
                .flatten()
                .filter(|until| *until > 0 && (*until as u64) > now)
            {
                self.ledger
                    .add_reseed_answer(&user.id, &torrent.id, call_until, ledger::utc_day(now));
            }
        }

        // A lab operator can isolate two entire synthetic swarms. This never
        // depends on a partner claim, the current peer list or a live lease.
        // Keep access checks, abuse detection, local seed time and snatches.
        #[cfg(feature = "peer-lab")]
        let credit = if self
            .neutral_hashes
            .get()
            .is_some_and(|hashes| hashes.contains(&request.info_hash))
        {
            credit::Credit::default()
        } else {
            credit
        };
        self.ledger.add_user(
            &user.id,
            UserDelta {
                uploaded: credit.uploaded as i64,
                // Global freeleech: downloaded data does not count against the ratio
                downloaded: if freeleech {
                    0
                } else {
                    credit.downloaded as i64
                },
                bonus,
            },
        );

        if request.event == Event::Stopped {
            return;
        }

        // A snatch is a download the tracker saw finish, counted once per user
        // and torrent: `event=completed` alone is client supplied
        if credit::finished_download(outcome.previous.as_ref(), request.left) {
            match ledger::create_hnr_entry(
                &self.pool,
                &user.id,
                &torrent.id,
                settings.hnr_enabled,
                settings.hnr_required_seed_time,
            )
            .await
            {
                Ok(created) => {
                    if created {
                        self.completed.add(&request.info_hash);
                    }
                    self.lookups.mark_snatched(&user.id, &torrent.id).await;
                }
                Err(err) => tracing::error!("HnR entry failed: {err}"),
            }
        }

        // Seed time for HnR (seeders only, max 1 hour per announce)
        if seeding && elapsed_seconds > 0 {
            self.ledger
                .add_seed_time(&user.id, &torrent.id, elapsed_seconds as i64);
        }
    }

    /// Eligible seeding time and bonus points for the torrents the user really
    /// holds (`left=0` is client supplied), capped in number of torrents
    /// counting at once. Verification always runs; points need bonus enabled.
    async fn seeding_credit(
        &self,
        user: &TrackerUser,
        torrent: &TrackerTorrent,
        info_hash: &Hash,
        settings: &Settings,
        elapsed_seconds: u64,
        now: u64,
    ) -> SeedingCredit {
        if elapsed_seconds == 0 || !torrent.is_approved {
            return SeedingCredit::default();
        }
        let is_uploader = torrent.uploader_id.as_ref() == Some(&user.id);
        if !is_uploader {
            match self.lookups.has_snatched(&user.id, &torrent.id).await {
                Ok(true) => {}
                Ok(false) => return SeedingCredit::default(),
                Err(err) => {
                    tracing::error!("seeding eligibility lookup failed: {err}");
                    return SeedingCredit::default();
                }
            }
        }
        if !self.seeding.admit(
            user.owner,
            info_hash,
            settings.bonus_max_seeding_torrents,
            now,
        ) {
            return SeedingCredit::default();
        }
        let seconds = elapsed_seconds.min(credit::MAX_ACCRUAL_SECONDS);
        let points = if settings.bonus_enabled && settings.bonus_points_per_seed_day > 0.0 {
            credit::compute_seed_points(seconds, settings.bonus_points_per_seed_day)
        } else {
            0.0
        };
        SeedingCredit { seconds, points }
    }

    /// Bencoded scrape response. Private tracker: a valid passkey and explicit
    /// hashes are required, and only approved torrents are reported.
    pub async fn scrape(&self, request: &ScrapeRequest, ip: IpAddr) -> Vec<u8> {
        match self.try_scrape(request, ip).await {
            Ok(body) => body,
            Err(reason) => response::failure(&reason),
        }
    }

    async fn try_scrape(&self, request: &ScrapeRequest, ip: IpAddr) -> Result<Vec<u8>, String> {
        let Some(passkey) = request.passkey.as_deref() else {
            return Err("Passkey required".into());
        };
        match self.lookup_user(passkey, ip, now_ms()).await? {
            Some(user) if rules::account_denial(&user).is_none() => {}
            _ => return Err("Invalid passkey".into()),
        }
        let allowed = self
            .lookups
            .scrapable(&request.info_hashes)
            .await
            .map_err(|err| internal(Arc::new(err)))?;
        let hashes: Vec<Hash> = request
            .info_hashes
            .iter()
            .filter(|hash| allowed.contains(&to_hex(hash)))
            .copied()
            .collect();
        let downloaded = self.completed.get_many(&self.redis, &hashes).await;
        let entries: Vec<ScrapeEntry> = hashes
            .iter()
            .zip(downloaded)
            .map(|(hash, downloaded)| {
                let (complete, incomplete) = self.swarms.counts(hash);
                ScrapeEntry {
                    info_hash: *hash,
                    complete,
                    incomplete,
                    downloaded,
                }
            })
            .collect();
        Ok(response::scrape(&entries))
    }

    /// Count a failed lookup; report the client when it gets blocked
    fn record_failure(&self, ip: IpAddr, now: u64) {
        if self.limiter.record_failure(ip, now) {
            self.events.report(AbuseEvent::BlockedClient {
                ip: self.hash_ip(ip),
                failures: self.limiter.max_failures(),
                at: now,
            });
        }
    }

    /// The user behind a passkey, unless the client is over its failure
    /// budget: then nothing is looked up. Unknown passkeys count as failures.
    async fn lookup_user(
        &self,
        passkey: &str,
        ip: IpAddr,
        now: u64,
    ) -> Result<Option<Arc<TrackerUser>>, String> {
        if self.limiter.is_blocked(ip, now) {
            return Err("Too many invalid requests, try again later".into());
        }
        let user = if abuse::plausible_passkey(passkey) {
            self.lookups.user(passkey).await.map_err(internal)?
        } else {
            None
        };
        if user.is_none() {
            self.limiter
                .counters
                .invalid_passkey
                .fetch_add(1, Ordering::Relaxed);
            self.record_failure(ip, now);
        }
        Ok(user)
    }

    /// Periodic housekeeping: expired peers, bonus sets
    pub fn sweep(&self) {
        let now = now_ms();
        let announces = self.announces.load(Ordering::Relaxed);
        {
            let mut sample = self.rate_sample.lock().unwrap_or_else(|p| p.into_inner());
            let elapsed = now.saturating_sub(sample.1).max(1) as f64 / 1000.0;
            let rate = announces.saturating_sub(sample.0) as f64 / elapsed;
            self.announce_rate.store(rate.to_bits(), Ordering::Relaxed);
            *sample = (announces, now);
        }
        let expired = self.swarms.expire(now);
        self.seeding.purge(now);
        self.discovery.sweep();
        if expired > 0 {
            tracing::debug!("expired {expired} peers");
        }
    }

    pub async fn flush(&self) {
        match self.ledger.flush(&self.pool).await {
            Ok(0) => {}
            Ok(count) => tracing::debug!("flushed {count} accounting rows"),
            Err(err) => tracing::error!("accounting flush failed (will retry): {err}"),
        }
        if let Err(err) = self.events.flush(&self.redis).await {
            tracing::warn!("abuse events not published (will retry): {err}");
        }
        if let Err(err) = self.completed.flush(&self.redis).await {
            tracing::warn!("completed counts not published (will retry): {err}");
        }
    }

    pub async fn apply(&self, invalidation: Invalidation) {
        tracing::debug!("invalidation: {invalidation:?}");
        // Authority may have changed, including during a Redis reconnect.
        self.discovery.invalidate();
        match invalidation {
            Invalidation::Users => self.lookups.invalidate_users(),
            Invalidation::Torrents => self.lookups.invalidate_torrents(),
            Invalidation::Torrent(info_hash) => {
                self.lookups.invalidate_torrents();
                self.swarms.remove_swarm(&info_hash);
            }
            Invalidation::TorrentCache(info_hash) => {
                self.lookups.invalidate_torrent(&info_hash).await
            }
            Invalidation::Settings => {
                if let Err(err) = self.reload_settings().await {
                    tracing::error!("settings reload failed: {err}");
                }
            }
            Invalidation::PurgeLedgerUser(user_id) => {
                self.ledger.purge_user(&user_id);
                tracing::debug!("purged pending ledger entries for user {user_id}");
            }
        }
    }

    pub async fn invalidate_all(&self) {
        self.apply(Invalidation::Users).await;
        self.apply(Invalidation::Torrents).await;
        self.apply(Invalidation::Settings).await;
    }

    /// Save every peer (graceful shutdown). Returns the number saved.
    pub fn save_snapshot(&self, path: &std::path::Path) -> std::io::Result<usize> {
        snapshot::save(path, now_ms(), &self.swarms, &self.owners)
    }

    pub fn uptime_ms(&self) -> u64 {
        now_ms().saturating_sub(self.started_at)
    }

    /// Announces per second over the last minute
    pub fn announce_rate(&self) -> f64 {
        f64::from_bits(self.announce_rate.load(Ordering::Relaxed))
    }

    pub fn is_synced(&self) -> bool {
        self.synced.load(Ordering::Relaxed)
    }

    /// Swarms whose counts changed, between two stats passes
    pub async fn publish_dirty(&self) {
        // A patch made while staging a full snapshot would be lost on RENAME.
        // Leave it queued for the next flush without holding up accounting.
        let Ok(_guard) = self.publish_state.try_lock() else {
            return;
        };
        // Before the first full resync, partial counts would overwrite good ones
        if !self.is_synced() {
            return;
        }
        let dirty = self.swarms.take_dirty();
        if dirty.is_empty() {
            return;
        }
        let (set, delete) = publish::swarm_entries(&dirty);
        if let Err(err) = self
            .redis
            .patch_hash(publish::SWARMS_KEY, &set, &delete)
            .await
        {
            tracing::warn!("swarm counts not published (will retry): {err}");
            self.swarms
                .mark_dirty(dirty.into_iter().map(|(hash, _)| hash));
        }
    }

    /// Site-wide stats and per-user activity; every few passes, rewrite the
    /// published hashes entirely.
    pub async fn publish_stats(&self) {
        let now = now_ms();
        let announces = self.announces.load(Ordering::Relaxed);
        let mut state = self.publish_state.lock().await;
        let since_last = announces - state.last_announces;
        state.last_announces = announces;
        let warmup_ms = self.warmup_ms;
        if !publish::may_publish(now, self.started_at, warmup_ms, since_last) {
            return;
        }

        // Walks every peer: keep it off the async workers
        let stats = tokio::task::block_in_place(|| self.swarms.stats());
        if let Err(err) = self
            .redis
            .set_stats(&publish::stats_fields(&stats, now))
            .await
        {
            tracing::warn!("tracker stats not published: {err}");
            return;
        }

        let user_entry = |owner, counts| {
            self.owners
                .user_id(owner)
                .map(|id| (id.to_string(), publish::counts_value(counts)))
        };
        let resync = state.passes % publish::RESYNC_EVERY == 0;
        let result = if resync {
            let mut users = stats
                .users
                .iter()
                .filter_map(|(owner, counts)| user_entry(*owner, *counts));
            match self
                .redis
                .replace_hash(publish::USERS_KEY, &mut users)
                .await
            {
                Ok(()) => {
                    let counts = tokio::task::block_in_place(|| {
                        self.swarms.resync_counts(!self.is_synced())
                    });
                    let mut swarms = counts
                        .into_iter()
                        .map(|(hash, counts)| (to_hex(&hash), publish::counts_value(counts)));
                    self.redis
                        .replace_hash(publish::SWARMS_KEY, &mut swarms)
                        .await
                }
                Err(err) => Err(err),
            }
        } else {
            let (changed, removed) = publish::diff_users(&state.users, &stats.users);
            let set: Vec<_> = changed
                .into_iter()
                .filter_map(|(owner, counts)| user_entry(owner, counts))
                .collect();
            let delete: Vec<_> = removed
                .into_iter()
                .filter_map(|owner| self.owners.user_id(owner).map(|id| id.to_string()))
                .collect();
            self.redis
                .patch_hash(publish::USERS_KEY, &set, &delete)
                .await
        };

        match result {
            Ok(()) => {
                if resync {
                    self.synced.store(true, Ordering::Relaxed);
                    tracing::info!(
                        "published full resync: {} swarms, {} users",
                        stats.torrents,
                        stats.users.len()
                    );
                }
                state.users = stats.users;
                state.passes += 1;
            }
            Err(err) => tracing::warn!("user activity not published (will retry): {err}"),
        }
    }
}

fn internal(err: Arc<String>) -> String {
    tracing::error!("lookup failed: {err}");
    INTERNAL_ERROR.into()
}

/// Background loops: flush and publish, sweep, stats, settings refresh
pub fn spawn_jobs(tracker: Arc<Tracker>) {
    let flush_every = Duration::from_secs(tracker.config.flush_interval);
    let t = tracker.clone();
    tokio::spawn(async move {
        let mut tick = tokio::time::interval(flush_every);
        loop {
            tick.tick().await;
            // Entries live 2 s: purged often, or a busy tracker holds millions
            t.swarms.purge_duplicates(now_ms());
            t.limiter.purge(now_ms());
            t.flush().await;
            t.publish_dirty().await;
        }
    });

    let stats_every = Duration::from_secs(tracker.config.stats_interval);
    let t = tracker.clone();
    tokio::spawn(async move {
        let mut tick = tokio::time::interval(stats_every);
        loop {
            tick.tick().await;
            t.publish_stats().await;
        }
    });

    let t = tracker.clone();
    tokio::spawn(async move {
        let mut tick = tokio::time::interval(Duration::from_secs(60));
        loop {
            tick.tick().await;
            // A due sweep can still visit every peer.
            tokio::task::block_in_place(|| t.sweep());
        }
    });

    tokio::spawn(async move {
        let mut tick = tokio::time::interval(Duration::from_secs(30));
        loop {
            tick.tick().await;
            if let Err(err) = tracker.reload_settings().await {
                tracing::error!("settings reload failed: {err}");
            }
        }
    });
}
