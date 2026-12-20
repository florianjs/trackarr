//! IP hashing, identical to `hashIP` in `server/utils/crypto.ts`:
//! HMAC-SHA256 under `IP_HASH_SECRET` with the date in the message, 16 hex
//! chars. Raw IPs never leave the tracker.

use std::net::IpAddr;

use chrono::{DateTime, Utc};
use hmac::{Hmac, KeyInit, Mac};
use sha2::Sha256;

use crate::config::read_secret;

/// Placeholder shipped in old `.env.example` files: public, so brute-forceable
const PLACEHOLDER_SECRET: &str = "trackarr-default-secret-change-me";

/// `IP_HASH_SECRET`, with the same production rules as the web app.
/// Outside production a random per-process secret is used when unset.
pub fn ip_hash_secret() -> Result<String, String> {
    let secret = read_secret("IP_HASH_SECRET");
    if std::env::var("NODE_ENV").as_deref() == Ok("production") {
        return match secret {
            Some(s) if s != PLACEHOLDER_SECRET && s.len() >= 32 => Ok(s),
            _ => {
                Err("IP_HASH_SECRET must be set to a random value of at least 32 characters".into())
            }
        };
    }
    if let Some(secret) = secret {
        return Ok(secret);
    }
    tracing::warn!("IP_HASH_SECRET not set, using a random dev secret");
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).map_err(|err| format!("no OS randomness: {err}"))?;
    Ok(hex(&bytes))
}

pub fn hash_ip(secret: &str, ip: IpAddr, now: DateTime<Utc>) -> String {
    // HMAC takes a key of any length: this never fails
    let mut mac =
        Hmac::<Sha256>::new_from_slice(secret.as_bytes()).expect("HMAC key of any length");
    mac.update(format!("{}:{ip}", now.format("%Y-%m-%d")).as_bytes());
    hex(&mac.finalize().into_bytes()[..8])
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// Constant-time comparison for the internal API token
pub fn secure_eq(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matches_node_hash_ip() {
        // Same vectors as tests/ip-hash.test.ts:
        // hmac_sha256("secret-value", "2026-10-19:<ip>"), first 16 hex chars
        let now = DateTime::parse_from_rfc3339("2026-10-19T23:30:00Z")
            .unwrap()
            .with_timezone(&Utc);
        assert_eq!(
            hash_ip("secret-value", "1.2.3.4".parse().unwrap(), now),
            "a3a270d1356c9471"
        );
        assert_eq!(
            hash_ip("secret-value", "2001:db8::1".parse().unwrap(), now),
            "327812ae81f6ab14"
        );
    }

    #[test]
    fn compares_tokens() {
        assert!(secure_eq(b"abc", b"abc"));
        assert!(!secure_eq(b"abc", b"abd"));
        assert!(!secure_eq(b"abc", b"ab"));
    }
}
