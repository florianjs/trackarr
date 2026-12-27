//! Admin settings the tracker depends on, from the `settings` table.
//! Parsing and defaults mirror `server/utils/settings.ts`.

use std::collections::HashMap;

use deadpool_postgres::Pool;
use time::{OffsetDateTime, format_description::well_known::Rfc3339};

const KEYS: &[&str] = &[
    "media_player",
    "min_ratio",
    "freeleech_enabled",
    "freeleech_until",
    "bonus_enabled",
    "bonus_points_per_seed_day",
    "bonus_max_seeding_torrents",
    "hnr_enabled",
    "hnr_required_seed_time",
    "streaks_mode",
    "trophies_enabled",
];

#[derive(Debug, Clone, PartialEq)]
pub struct Settings {
    pub media_enabled: bool,
    pub min_ratio: f64,
    pub freeleech_enabled: bool,
    pub freeleech_until: Option<String>,
    pub bonus_enabled: bool,
    pub bonus_points_per_seed_day: f64,
    pub bonus_max_seeding_torrents: usize,
    pub hnr_enabled: bool,
    pub hnr_required_seed_time: i32,
    /// Off: no daily activity is kept. Quests live on the trophies page
    pub quests_enabled: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Settings::from_map(&HashMap::new())
    }
}

/// `parseNumberSetting`: finite and non-negative, else the fallback
fn number(value: Option<&String>, fallback: f64) -> f64 {
    value
        .and_then(|v| v.trim().parse::<f64>().ok())
        .filter(|n| n.is_finite() && *n >= 0.0)
        .unwrap_or(fallback)
}

impl Settings {
    pub fn from_map(map: &HashMap<String, String>) -> Self {
        Settings {
            media_enabled: map
                .get("media_player")
                .and_then(|s| serde_json::from_str::<serde_json::Value>(s).ok())
                .is_some_and(|v| v["enabled"] == true),
            min_ratio: map
                .get("min_ratio")
                .and_then(|v| v.trim().parse::<f64>().ok())
                .filter(|n| n.is_finite())
                .unwrap_or(0.0),
            freeleech_enabled: map.get("freeleech_enabled").map(String::as_str) == Some("true"),
            freeleech_until: map
                .get("freeleech_until")
                .filter(|v| !v.is_empty())
                .cloned(),
            bonus_enabled: map.get("bonus_enabled").map(String::as_str) != Some("false"),
            bonus_points_per_seed_day: number(map.get("bonus_points_per_seed_day"), 10.0),
            bonus_max_seeding_torrents: number(map.get("bonus_max_seeding_torrents"), 100.0).floor()
                as usize,
            hnr_enabled: map.get("hnr_enabled").map(String::as_str) == Some("true"),
            hnr_required_seed_time: map
                .get("hnr_required_seed_time")
                .and_then(|v| v.trim().parse().ok())
                .unwrap_or(86400),
            quests_enabled: map.get("streaks_mode").map(|v| v.trim()) != Some("off")
                && map.get("trophies_enabled").map(String::as_str) != Some("false"),
        }
    }

    /// `isFreeleechActive`: an unreadable end date means no freeleech
    pub fn freeleech_active(&self, now: OffsetDateTime) -> bool {
        if !self.freeleech_enabled {
            return false;
        }
        match &self.freeleech_until {
            None => true,
            Some(until) => OffsetDateTime::parse(until, &Rfc3339).is_ok_and(|end| now < end),
        }
    }

    pub async fn load(pool: &Pool) -> Result<Self, String> {
        let client = pool.get().await.map_err(|e| e.to_string())?;
        let statement = client
            .prepare_cached("SELECT key, value FROM settings WHERE key = ANY($1)")
            .await
            .map_err(|e| e.to_string())?;
        let rows = client
            .query(&statement, &[&KEYS])
            .await
            .map_err(|e| e.to_string())?;
        let map = rows
            .iter()
            .map(|row| (row.get::<_, String>(0), row.get::<_, String>(1)))
            .collect();
        Ok(Settings::from_map(&map))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn settings(pairs: &[(&str, &str)]) -> Settings {
        Settings::from_map(
            &pairs
                .iter()
                .map(|(k, v)| (k.to_string(), v.to_string()))
                .collect(),
        )
    }

    #[test]
    fn defaults_match_node() {
        let s = Settings::default();
        assert_eq!(s.min_ratio, 0.0);
        assert!(!s.media_enabled);
        assert!(!s.freeleech_enabled);
        assert!(s.bonus_enabled);
        assert_eq!(s.bonus_points_per_seed_day, 10.0);
        assert_eq!(s.bonus_max_seeding_torrents, 100);
        assert!(!s.hnr_enabled);
        assert_eq!(s.hnr_required_seed_time, 86400);
        assert!(s.quests_enabled);
    }

    #[test]
    fn only_explicit_media_opt_in() {
        for raw in [
            "true",
            "{}",
            r#"{"enabled":"true"}"#,
            r#"{"enabled":false}"#,
        ] {
            assert!(!settings(&[("media_player", raw)]).media_enabled);
        }
        assert!(
            settings(&[(
                "media_player",
                r#"{"enabled":true,"billing":"pieces","percent":50,"intro":true}"#
            )])
            .media_enabled
        );
    }

    #[test]
    fn parses_values() {
        let s = settings(&[
            ("min_ratio", "0.5"),
            ("bonus_enabled", "false"),
            ("bonus_points_per_seed_day", "-3"),
            ("bonus_max_seeding_torrents", "12.7"),
            ("hnr_enabled", "true"),
            ("hnr_required_seed_time", "3600"),
        ]);
        assert_eq!(s.min_ratio, 0.5);
        assert!(!s.bonus_enabled);
        assert_eq!(s.bonus_points_per_seed_day, 10.0, "negative falls back");
        assert_eq!(s.bonus_max_seeding_torrents, 12);
        assert!(s.hnr_enabled);
        assert_eq!(s.hnr_required_seed_time, 3600);
        assert!(!settings(&[("streaks_mode", "off")]).quests_enabled);
        assert!(!settings(&[("trophies_enabled", "false")]).quests_enabled);
        assert!(settings(&[("streaks_mode", "trophies_only")]).quests_enabled);
    }

    #[test]
    fn freeleech_window() {
        let now = OffsetDateTime::parse("2026-10-19T12:00:00.000Z", &Rfc3339).unwrap();
        assert!(!settings(&[]).freeleech_active(now));
        // Expiry is exclusive, including dates with an explicit UTC offset.
        assert!(
            !settings(&[
                ("freeleech_enabled", "true"),
                ("freeleech_until", "2026-10-19T14:00:00+02:00"),
            ])
            .freeleech_active(now)
        );
        assert!(settings(&[("freeleech_enabled", "true")]).freeleech_active(now));
        assert!(
            settings(&[("freeleech_enabled", "true"), ("freeleech_until", "")])
                .freeleech_active(now)
        );
        assert!(
            settings(&[
                ("freeleech_enabled", "true"),
                ("freeleech_until", "2026-10-19T13:00:00.000Z")
            ])
            .freeleech_active(now)
        );
        assert!(
            !settings(&[
                ("freeleech_enabled", "true"),
                ("freeleech_until", "2026-10-19T11:00:00.000Z")
            ])
            .freeleech_active(now)
        );
        assert!(
            !settings(&[
                ("freeleech_enabled", "true"),
                ("freeleech_until", "garbage")
            ])
            .freeleech_active(now)
        );
    }
}
