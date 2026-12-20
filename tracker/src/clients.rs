//! Optional BitTorrent client allowlist checked on `/announce` before any
//! database lookup.
//!
//! `peer_id` and `User-Agent` are client-supplied, so this raises the bar
//! against casual spoofing and unsupported clients rather than proving client
//! authenticity. Disabled when both variables are unset or empty.

use std::env;

use crate::query::Event;

#[derive(Debug, Clone, Default)]
pub struct ClientAllowlist {
    peer_id_prefixes: Vec<Vec<u8>>,
    /// Stored lowercase ASCII for case-insensitive prefix matching
    user_agent_prefixes: Vec<String>,
}

impl ClientAllowlist {
    pub fn from_env() -> Self {
        let peer_ids = env::var("TRACKER_ALLOWED_CLIENTS").ok();
        let user_agents = env::var("TRACKER_ALLOWED_USER_AGENTS").ok();
        Self::parse(peer_ids.as_deref(), user_agents.as_deref())
    }

    pub fn parse(peer_ids: Option<&str>, user_agents: Option<&str>) -> Self {
        let peer_id_prefixes = split_list(peer_ids)
            .into_iter()
            .map(String::into_bytes)
            .collect();
        let user_agent_prefixes = split_list(user_agents)
            .into_iter()
            .map(|entry| entry.to_ascii_lowercase())
            .collect();
        Self {
            peer_id_prefixes,
            user_agent_prefixes,
        }
    }

    pub fn allows(&self, peer_id: &[u8; 20], user_agent: Option<&str>) -> bool {
        if !self.peer_id_prefixes.is_empty()
            && !self
                .peer_id_prefixes
                .iter()
                .any(|prefix| peer_id.starts_with(prefix.as_slice()))
        {
            return false;
        }
        if !self.user_agent_prefixes.is_empty() {
            let Some(ua) = user_agent else {
                return false;
            };
            let lower = ua.to_ascii_lowercase();
            if !self
                .user_agent_prefixes
                .iter()
                .any(|prefix| lower.starts_with(prefix))
            {
                return false;
            }
        }
        true
    }

    /// Whether an announce may proceed. `stopped` is always accepted so a
    /// peer announced before the allowlist was enabled (including one restored
    /// from a snapshot) can still withdraw and free its slot; a stopped
    /// announce never adds or refreshes a peer.
    pub fn allows_announce(
        &self,
        event: Event,
        peer_id: &[u8; 20],
        user_agent: Option<&str>,
    ) -> bool {
        event == Event::Stopped || self.allows(peer_id, user_agent)
    }
}

fn split_list(raw: Option<&str>) -> Vec<String> {
    raw.unwrap_or("")
        .split(',')
        .map(str::trim)
        .filter(|entry| !entry.is_empty())
        .map(str::to_owned)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn empty_allowlist_permits_everything() {
        let allowlist = ClientAllowlist::parse(None, None);
        assert!(allowlist.allows(b"-qB4650-abcdefghijkl", None));
        assert!(allowlist.allows(b"arbitrary-peer-id-00", Some("Anything/1.0")));

        let blanks = ClientAllowlist::parse(Some(" , "), Some(""));
        assert!(blanks.allows(b"arbitrary-peer-id-00", None));
    }

    #[test]
    fn filters_by_peer_id_prefix() {
        let allowlist = ClientAllowlist::parse(Some("-qB4, -TR4"), None);
        assert!(allowlist.allows(b"-qB4650-abcdefghijkl", None));
        assert!(allowlist.allows(b"-TR4050-123456789012", None));
        assert!(!allowlist.allows(b"-qB3300-abcdefghijkl", None));
        assert!(!allowlist.allows(b"-UT3550-abcdefghijkl", None));
    }

    #[test]
    fn filters_by_user_agent_prefix_case_insensitively() {
        let allowlist = ClientAllowlist::parse(None, Some("qBittorrent/, Transmission/"));
        assert!(allowlist.allows(b"-qB4650-abcdefghijkl", Some("qBittorrent/4.6.5")));
        assert!(allowlist.allows(b"-TR4050-123456789012", Some("transmission/4.0.5")));
        assert!(!allowlist.allows(b"-qB4650-abcdefghijkl", Some("curl/8.5.0")));
        assert!(!allowlist.allows(b"-qB4650-abcdefghijkl", None));
    }

    #[test]
    fn requires_both_when_both_are_set() {
        let allowlist = ClientAllowlist::parse(Some("-qB4"), Some("qBittorrent/4."));
        assert!(allowlist.allows(b"-qB4650-abcdefghijkl", Some("qBittorrent/4.6.5")));
        assert!(!allowlist.allows(b"-qB4650-abcdefghijkl", Some("curl/8.5.0")));
        assert!(!allowlist.allows(b"-TR4050-123456789012", Some("qBittorrent/4.6.5")));
    }

    #[test]
    fn stopped_announces_bypass_allowlist() {
        let allowlist = ClientAllowlist::parse(Some("-qB4"), Some("qBittorrent/"));
        let old_peer = b"-DE2900-abcdefghijkl";
        assert!(allowlist.allows_announce(Event::Stopped, old_peer, Some("Deluge/2.1")));
        assert!(allowlist.allows_announce(Event::Stopped, old_peer, None));
        assert!(!allowlist.allows_announce(Event::Update, old_peer, Some("Deluge/2.1")));
        assert!(!allowlist.allows_announce(Event::Started, old_peer, None));
        assert!(allowlist.allows_announce(
            Event::Update,
            b"-qB4650-abcdefghijkl",
            Some("qBittorrent/4.6.5")
        ));
    }
}
