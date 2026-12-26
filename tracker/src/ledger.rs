//! Batched accounting writes.
//!
//! Announces add their credit, bonus points and seed time here; a flush every
//! few seconds writes them in two statements instead of one `UPDATE users`
//! per announce. A failed flush keeps the deltas for the next one.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use deadpool_postgres::Pool;

#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct UserDelta {
    pub uploaded: i64,
    pub downloaded: i64,
    pub bonus: f64,
}

impl UserDelta {
    fn merge(&mut self, other: UserDelta) {
        self.uploaded += other.uploaded;
        self.downloaded += other.downloaded;
        self.bonus += other.bonus;
    }
}

pub const DAY_SECONDS: u64 = 86_400;
const DAY_MS: u64 = DAY_SECONDS * 1000;

/// UTC days since the Unix epoch for a Unix timestamp in milliseconds.
pub fn utc_day(now_ms: u64) -> i64 {
    (now_ms / DAY_MS) as i64
}

#[derive(Default)]
pub struct Pending {
    pub users: HashMap<Arc<str>, UserDelta>,
    /// (user id, torrent id) → seconds seeded
    pub seed_time: HashMap<(Arc<str>, Arc<str>), i64>,
    /// (user id, UTC day) -> eligible seed seconds
    pub daily_seed: HashMap<(Arc<str>, i64), i64>,
    /// (user id, torrent id, call_until) -> UTC day of the answer
    pub reseed_answers: HashMap<(Arc<str>, Arc<str>, i64), i64>,
}

impl Pending {
    fn is_empty(&self) -> bool {
        self.users.is_empty()
            && self.seed_time.is_empty()
            && self.daily_seed.is_empty()
            && self.reseed_answers.is_empty()
    }

    fn merge(&mut self, other: Pending) {
        for (user, delta) in other.users {
            self.users.entry(user).or_default().merge(delta);
        }
        for (key, seconds) in other.seed_time {
            *self.seed_time.entry(key).or_default() += seconds;
        }
        for (key, seconds) in other.daily_seed {
            *self.daily_seed.entry(key).or_default() += seconds;
        }
        for (key, day) in other.reseed_answers {
            self.reseed_answers
                .entry(key)
                .and_modify(|earliest| {
                    if day < *earliest {
                        *earliest = day;
                    }
                })
                .or_insert(day);
        }
    }
}

#[derive(Default)]
pub struct Ledger {
    pending: Mutex<Pending>,
}

impl Ledger {
    fn lock(&self) -> std::sync::MutexGuard<'_, Pending> {
        self.pending.lock().unwrap_or_else(|p| p.into_inner())
    }

    pub fn add_user(&self, user_id: &Arc<str>, delta: UserDelta) {
        if delta == UserDelta::default() {
            return;
        }
        self.lock()
            .users
            .entry(user_id.clone())
            .or_default()
            .merge(delta);
    }

    pub fn add_seed_time(&self, user_id: &Arc<str>, torrent_id: &Arc<str>, seconds: i64) {
        *self
            .lock()
            .seed_time
            .entry((user_id.clone(), torrent_id.clone()))
            .or_default() += seconds;
    }

    pub fn add_daily_seed(&self, user_id: &Arc<str>, day: i64, seconds: i64) {
        if seconds <= 0 {
            return;
        }
        *self
            .lock()
            .daily_seed
            .entry((user_id.clone(), day))
            .or_default() += seconds;
    }

    /// One answer per member, torrent and call; the first day seen wins.
    pub fn add_reseed_answer(
        &self,
        user_id: &Arc<str>,
        torrent_id: &Arc<str>,
        call_until: i64,
        day: i64,
    ) {
        self.lock()
            .reseed_answers
            .entry((user_id.clone(), torrent_id.clone(), call_until))
            .or_insert(day);
    }

    /// Rows waiting for the next flush
    pub fn pending_len(&self) -> usize {
        let pending = self.lock();
        pending.users.len()
            + pending.seed_time.len()
            + pending.daily_seed.len()
            + pending.reseed_answers.len()
    }

    /// Credit not written yet, so ratio checks are not behind
    pub fn pending_user(&self, user_id: &Arc<str>) -> UserDelta {
        self.lock().users.get(user_id).copied().unwrap_or_default()
    }

    pub fn take(&self) -> Pending {
        std::mem::take(&mut *self.lock())
    }

    /// Put back deltas a failed flush could not write
    pub fn restore(&self, pending: Pending) {
        self.lock().merge(pending);
    }

    pub async fn flush(&self, pool: &Pool) -> Result<usize, String> {
        let pending = self.take();
        if pending.is_empty() {
            return Ok(0);
        }
        let count = pending.users.len()
            + pending.seed_time.len()
            + pending.daily_seed.len()
            + pending.reseed_answers.len();
        // Two transactions: ratios, bonus points and HnR commit even when the
        // quest tables are missing (tracker started before the migration).
        // Each half is only put back when its own write failed.
        let accounting = write_accounting(pool, &pending).await;
        let quests = write_quests(pool, &pending).await;
        let mut failed = Pending::default();
        let mut errors = Vec::new();
        if let Err(err) = accounting {
            failed.users = pending.users;
            failed.seed_time = pending.seed_time;
            errors.push(err);
        }
        if let Err(err) = quests {
            failed.daily_seed = pending.daily_seed;
            failed.reseed_answers = pending.reseed_answers;
            errors.push(format!("quest activity: {err}"));
        }
        if errors.is_empty() {
            return Ok(count);
        }
        self.restore(failed);
        Err(errors.join("; "))
    }
}

/// Existing accounting: user ratios, bonus points and HnR seed time. These
/// tables always exist, so this transaction must commit even when the quest
/// tables have not been migrated yet.
async fn write_accounting(pool: &Pool, pending: &Pending) -> Result<(), String> {
    if pending.users.is_empty() && pending.seed_time.is_empty() {
        return Ok(());
    }
    let mut client = pool.get().await.map_err(|e| e.to_string())?;
    // Both or neither: a retry must not apply the users half twice
    let tx = client.transaction().await.map_err(|e| e.to_string())?;

    if !pending.users.is_empty() {
        let mut ids = Vec::with_capacity(pending.users.len());
        let mut uploaded = Vec::with_capacity(pending.users.len());
        let mut downloaded = Vec::with_capacity(pending.users.len());
        let mut bonus = Vec::with_capacity(pending.users.len());
        for (id, delta) in &pending.users {
            ids.push(id.as_ref());
            uploaded.push(delta.uploaded);
            downloaded.push(delta.downloaded);
            bonus.push(delta.bonus);
        }
        let statement = tx
            .prepare_cached(
                "UPDATE users AS u SET \
                   uploaded = u.uploaded + v.up, \
                   downloaded = u.downloaded + v.down, \
                   bonus_points = u.bonus_points + v.bonus \
                 FROM unnest($1::text[], $2::int8[], $3::int8[], $4::float8[]) AS v(id, up, down, bonus) \
                 WHERE u.id = v.id",
            )
            .await
            .map_err(|e| e.to_string())?;
        tx.execute(&statement, &[&ids, &uploaded, &downloaded, &bonus])
            .await
            .map_err(|e| e.to_string())?;
    }

    if !pending.seed_time.is_empty() {
        let mut user_ids = Vec::with_capacity(pending.seed_time.len());
        let mut torrent_ids = Vec::with_capacity(pending.seed_time.len());
        let mut seconds = Vec::with_capacity(pending.seed_time.len());
        for ((user, torrent), secs) in &pending.seed_time {
            user_ids.push(user.as_ref());
            torrent_ids.push(torrent.as_ref());
            seconds.push(i32::try_from(*secs).unwrap_or(i32::MAX));
        }
        // Same rule as `updateSeedTime`: mark the requirement met once reached;
        // exempt or completed entries are left untouched
        let statement = tx
            .prepare_cached(
                "UPDATE hnr_tracking AS h SET \
                   seed_time = h.seed_time + v.secs, \
                   is_hnr = CASE WHEN h.seed_time + v.secs >= h.required_seed_time THEN false ELSE h.is_hnr END, \
                   completed_at = CASE WHEN h.seed_time + v.secs >= h.required_seed_time THEN now() ELSE h.completed_at END \
                 FROM unnest($1::text[], $2::text[], $3::int4[]) AS v(user_id, torrent_id, secs) \
                 WHERE h.user_id = v.user_id AND h.torrent_id = v.torrent_id \
                   AND h.is_exempt = false AND h.completed_at IS NULL",
            )
            .await
            .map_err(|e| e.to_string())?;
        tx.execute(&statement, &[&user_ids, &torrent_ids, &seconds])
            .await
            .map_err(|e| e.to_string())?;
    }

    tx.commit().await.map_err(|e| e.to_string())
}

/// Quest writes: daily seed activity and reseed answers. These tables may not
/// exist yet, so they run in their own transaction and never roll back the
/// accounting above.
///
/// Deleting an account keeps its row, banned, and removes its activity. The
/// row lock makes this write wait for a deletion in progress and then skip the
/// account, so a late flush cannot bring the activity back.
async fn write_quests(pool: &Pool, pending: &Pending) -> Result<(), String> {
    if pending.daily_seed.is_empty() && pending.reseed_answers.is_empty() {
        return Ok(());
    }
    let mut client = pool.get().await.map_err(|e| e.to_string())?;
    let tx = client.transaction().await.map_err(|e| e.to_string())?;

    // The tracker can still have an old snapshot when a pause commits.
    // Recheck once per batch, on this connection, before writing activity.
    let flags = tx
        .prepare_cached(
            "SELECT key, value FROM settings WHERE key IN ('streaks_mode', 'trophies_enabled')",
        )
        .await
        .map_err(|e| e.to_string())?;
    let rows = tx.query(&flags, &[]).await.map_err(|e| e.to_string())?;
    let settings = rows.iter().map(|row| (row.get(0), row.get(1))).collect();
    if !crate::settings::Settings::from_map(&settings).quests_enabled {
        return tx.commit().await.map_err(|e| e.to_string());
    }

    if !pending.daily_seed.is_empty() {
        let mut user_ids = Vec::with_capacity(pending.daily_seed.len());
        let mut days = Vec::with_capacity(pending.daily_seed.len());
        let mut seconds = Vec::with_capacity(pending.daily_seed.len());
        for ((user, day), secs) in &pending.daily_seed {
            user_ids.push(user.as_ref());
            days.push(i32::try_from(*day).unwrap_or(i32::MAX));
            seconds.push(*secs);
        }
        let statement = tx
            .prepare_cached(
                "WITH members AS ( \
                   SELECT id FROM users WHERE id = ANY($1::text[]) AND NOT is_banned \
                   ORDER BY id FOR KEY SHARE \
                 ) \
                 INSERT INTO member_daily_activity (user_id, day, seed_seconds) \
                 SELECT v.user_id, DATE '1970-01-01' + v.day, v.seconds \
                 FROM unnest($1::text[], $2::int4[], $3::int8[]) AS v(user_id, day, seconds) \
                 INNER JOIN members m ON m.id = v.user_id \
                 ON CONFLICT (user_id, day) DO UPDATE SET \
                   seed_seconds = member_daily_activity.seed_seconds + EXCLUDED.seed_seconds",
            )
            .await
            .map_err(|e| e.to_string())?;
        tx.execute(&statement, &[&user_ids, &days, &seconds])
            .await
            .map_err(|e| e.to_string())?;
    }

    if !pending.reseed_answers.is_empty() {
        let mut user_ids = Vec::with_capacity(pending.reseed_answers.len());
        let mut torrent_ids = Vec::with_capacity(pending.reseed_answers.len());
        let mut call_untils = Vec::with_capacity(pending.reseed_answers.len());
        let mut days = Vec::with_capacity(pending.reseed_answers.len());
        for ((user, torrent, call_until), day) in &pending.reseed_answers {
            user_ids.push(user.as_ref());
            torrent_ids.push(torrent.as_ref());
            call_untils.push(*call_until);
            days.push(i32::try_from(*day).unwrap_or(i32::MAX));
        }
        // Exclude answers whose parent torrent was deleted after the answer
        // entered the ledger but before the flush. Otherwise the foreign key
        // on reseed_answers.torrent_id fails and rolls back the entire batch,
        // blocking unrelated accounting forever. Also exclude answers whose
        // Source Watch call has been cancelled: the ledger checks call
        // eligibility at the durable handoff so a cancelled reseed call cannot
        // award quest credit even if the tracker's cache is stale.
        let statement = tx
            .prepare_cached(
                "WITH members AS ( \
                   SELECT id FROM users WHERE id = ANY($1::text[]) AND NOT is_banned \
                   ORDER BY id FOR KEY SHARE \
                 ), incoming(user_id, torrent_id, call_until, day) AS ( \
                   SELECT * FROM unnest($1::text[], $2::text[], $3::int8[], $4::int4[]) \
                 ), valid AS ( \
                   SELECT i.user_id, i.torrent_id, i.call_until, i.day \
                   FROM incoming i \
                   INNER JOIN members m ON m.id = i.user_id \
                   INNER JOIN torrents t ON t.id = i.torrent_id \
                   INNER JOIN source_watch sw ON sw.torrent_id = i.torrent_id \
                      AND sw.call_until IS NOT NULL AND sw.call_until = i.call_until \
                 ), inserted AS ( \
                   INSERT INTO reseed_answers (user_id, torrent_id, call_until, day) \
                   SELECT user_id, torrent_id, call_until, DATE '1970-01-01' + day FROM valid \
                   ON CONFLICT (user_id, torrent_id, call_until) DO NOTHING \
                   RETURNING user_id, day \
                 ) \
                 INSERT INTO member_daily_activity (user_id, day, reseed_answers) \
                 SELECT user_id, day, count(*)::int FROM inserted GROUP BY user_id, day \
                 ON CONFLICT (user_id, day) DO UPDATE SET \
                   reseed_answers = member_daily_activity.reseed_answers + EXCLUDED.reseed_answers",
            )
            .await
            .map_err(|e| e.to_string())?;
        tx.execute(&statement, &[&user_ids, &torrent_ids, &call_untils, &days])
            .await
            .map_err(|e| e.to_string())?;
    }

    tx.commit().await.map_err(|e| e.to_string())
}

/// Record a snatch: also the proof the user holds the torrent (bonus points),
/// so it is created even when HnR is disabled, as exempt (`createHnrEntry`).
/// False when the user had snatched this torrent already.
pub async fn create_hnr_entry(
    pool: &Pool,
    user_id: &str,
    torrent_id: &str,
    hnr_enabled: bool,
    required_seed_time: i32,
) -> Result<bool, String> {
    let client = pool.get().await.map_err(|e| e.to_string())?;
    let statement = client
        .prepare_cached(
            "INSERT INTO hnr_tracking \
               (id, user_id, torrent_id, downloaded_at, seed_time, required_seed_time, is_hnr, is_exempt) \
             VALUES (gen_random_uuid()::text, $1, $2, now(), 0, $3, false, $4) \
             ON CONFLICT (user_id, torrent_id) DO NOTHING",
        )
        .await
        .map_err(|e| e.to_string())?;
    let inserted = client
        .execute(
            &statement,
            &[&user_id, &torrent_id, &required_seed_time, &!hnr_enabled],
        )
        .await
        .map_err(|e| e.to_string())?;
    Ok(inserted > 0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    #[ignore = "requires a test DATABASE_URL and DB_POOL_MAX=1 for temporary tables"]
    async fn pause_skips_pending_quest_batches_without_replaying_them() {
        assert_eq!(std::env::var("DB_POOL_MAX").as_deref(), Ok("1"));
        assert!(std::env::var("DATABASE_URL").is_ok());
        let pool = crate::db::pool().unwrap();
        let db = pool.get().await.unwrap();
        db.batch_execute(
            "CREATE TEMP TABLE settings (key text, value text);
             CREATE TEMP TABLE users (id text PRIMARY KEY, is_banned boolean);
             CREATE TEMP TABLE member_daily_activity (user_id text, day date, seed_seconds bigint, UNIQUE(user_id, day));
             INSERT INTO users VALUES ('u1', false);
             INSERT INTO settings VALUES ('streaks_mode', 'off');",
        ).await.unwrap();
        drop(db);

        let ledger = Ledger::default();
        let id = Arc::from("u1");
        ledger.add_daily_seed(&id, 1, 100);
        ledger.flush(&pool).await.unwrap();
        let db = pool.get().await.unwrap();
        db.batch_execute("UPDATE settings SET value = 'trophies_only'")
            .await
            .unwrap();
        drop(db);
        ledger.add_daily_seed(&id, 1, 30);
        ledger.flush(&pool).await.unwrap();
        let db = pool.get().await.unwrap();
        let row = db
            .query_one("SELECT seed_seconds FROM member_daily_activity", &[])
            .await
            .unwrap();
        assert_eq!(row.get::<_, i64>(0), 30);
    }

    #[test]
    fn merges_deltas_and_restores() {
        let ledger = Ledger::default();
        let user: Arc<str> = Arc::from("u1");
        let torrent: Arc<str> = Arc::from("t1");
        ledger.add_user(
            &user,
            UserDelta {
                uploaded: 10,
                downloaded: 5,
                bonus: 0.5,
            },
        );
        ledger.add_user(
            &user,
            UserDelta {
                uploaded: 1,
                downloaded: 0,
                bonus: 0.25,
            },
        );
        ledger.add_user(&user, UserDelta::default());
        ledger.add_seed_time(&user, &torrent, 30);
        ledger.add_seed_time(&user, &torrent, 30);
        ledger.add_daily_seed(&user, 10, 30);
        ledger.add_daily_seed(&user, 10, 15);
        ledger.add_daily_seed(&user, 10, -5);
        ledger.add_reseed_answer(&user, &torrent, 999, 12);
        assert_eq!(
            ledger.pending_user(&user),
            UserDelta {
                uploaded: 11,
                downloaded: 5,
                bonus: 0.75
            }
        );

        let taken = ledger.take();
        assert_eq!(ledger.pending_user(&user), UserDelta::default());
        assert_eq!(taken.seed_time[&(user.clone(), torrent.clone())], 60);
        assert_eq!(taken.daily_seed[&(user.clone(), 10)], 45);
        assert_eq!(
            taken.reseed_answers[&(user.clone(), torrent.clone(), 999)],
            12
        );

        // A failed flush puts them back, merged with newer deltas
        ledger.add_user(
            &user,
            UserDelta {
                uploaded: 1,
                downloaded: 1,
                bonus: 0.0,
            },
        );
        ledger.add_daily_seed(&user, 10, 5);
        ledger.add_reseed_answer(&user, &torrent, 999, 11);
        ledger.restore(taken);
        assert_eq!(
            ledger.pending_user(&user),
            UserDelta {
                uploaded: 12,
                downloaded: 6,
                bonus: 0.75
            }
        );
        let merged = ledger.take();
        assert_eq!(merged.daily_seed[&(user.clone(), 10)], 50);
        assert_eq!(
            merged.reseed_answers[&(user.clone(), torrent.clone(), 999)],
            11,
            "restored answers keep the earliest day"
        );
    }

    #[test]
    fn day_indexes_are_utc_days() {
        assert_eq!(utc_day(0), 0);
        assert_eq!(utc_day(DAY_MS - 1), 0);
        assert_eq!(utc_day(DAY_MS), 1);
        assert_eq!(utc_day(1_735_689_600_000), 20_089);
    }
}
