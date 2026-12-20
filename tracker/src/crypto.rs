//! IP hashing, identical to `hashIP` in `server/utils/crypto.ts`: HMAC-SHA256
//! keyed with `IP_HASH_SECRET` over `<YYYY-MM-DD>:<ip>`, truncated to 16 hex
//! chars. Raw IPs never leave the tracker.

use std::net::IpAddr;

use sha2::{Digest, Sha256};
use time::OffsetDateTime;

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

/// RFC 2104 HMAC-SHA256 using `sha2::Sha256` (no extra crate dependency).
fn hmac_sha256(key: &[u8], message: &[u8]) -> [u8; 32] {
    const BLOCK_SIZE: usize = 64;
    let mut padded_key = [0u8; BLOCK_SIZE];
    if key.len() > BLOCK_SIZE {
        let digest = Sha256::digest(key);
        padded_key[..digest.len()].copy_from_slice(&digest);
    } else {
        padded_key[..key.len()].copy_from_slice(key);
    }

    let mut ipad = [0x36u8; BLOCK_SIZE];
    let mut opad = [0x5cu8; BLOCK_SIZE];
    for i in 0..BLOCK_SIZE {
        ipad[i] ^= padded_key[i];
        opad[i] ^= padded_key[i];
    }

    let mut inner = Sha256::new();
    inner.update(ipad);
    inner.update(message);
    let inner_digest = inner.finalize();

    let mut outer = Sha256::new();
    outer.update(opad);
    outer.update(inner_digest);
    outer.finalize().into()
}

pub fn hash_ip(secret: &str, ip: IpAddr, now: OffsetDateTime) -> String {
    let message = format!("{}:{ip}", now.to_offset(time::UtcOffset::UTC).date());
    let digest = hmac_sha256(secret.as_bytes(), message.as_bytes());
    hex(&digest[..8])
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
        // From Node: createHmac("sha256", secret).update("2026-10-19:<ip>").digest("hex").slice(0, 16)
        let now = OffsetDateTime::parse(
            "2026-10-20T01:30:00+02:00",
            &time::format_description::well_known::Rfc3339,
        )
        .unwrap();
        assert_eq!(
            hash_ip("secret-value", "1.2.3.4".parse().unwrap(), now),
            "a3a270d1356c9471"
        );
        assert_eq!(
            hash_ip("secret-value", "2001:db8::1".parse().unwrap(), now),
            "327812ae81f6ab14"
        );
        // Key longer than SHA-256 block size (64 bytes)
        let long_secret = "a".repeat(80);
        assert_eq!(
            hash_ip(&long_secret, "1.2.3.4".parse().unwrap(), now),
            "1b492e7f04c97495"
        );
    }

    #[test]
    fn compares_tokens() {
        assert!(secure_eq(b"abc", b"abc"));
        assert!(!secure_eq(b"abc", b"abd"));
        assert!(!secure_eq(b"abc", b"ab"));
    }
}
