//! Bencoded tracker responses (BEP 3, BEP 23 compact peers, BEP 7 IPv6, BEP 48 scrape).

use std::io::Write;
use std::net::{IpAddr, SocketAddr};

use crate::bencode::Value;
use crate::query::Hash;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ResponsePeer {
    pub peer_id: Hash,
    pub ip: IpAddr,
    pub port: u16,
}

pub struct ScrapeEntry {
    pub info_hash: Hash,
    pub complete: u32,
    pub incomplete: u32,
    pub downloaded: u32,
}

pub fn failure(reason: &str) -> Vec<u8> {
    Value::dict([("failure reason", Value::str(reason))]).encode()
}

// Compact responses can carry extra endpoints without inventing peer ids.
// Inline so the normal announce path can eliminate both empty loops.
#[inline]
pub fn compact_announce(
    interval: u32,
    complete: u32,
    incomplete: u32,
    peers: &[ResponsePeer],
    extra: &[SocketAddr],
) -> Vec<u8> {
    // The keys have a fixed byte order. Write directly into the HTTP
    // body instead of allocating a dictionary and two binary strings.
    let v4 = peers.iter().filter(|p| p.ip.is_ipv4()).count()
        + extra.iter().filter(|p| p.is_ipv4()).count();
    let v6 = peers.len() + extra.len() - v4;
    let mut out = Vec::with_capacity(112 + 6 * v4 + 18 * v6);
    write!(
        out,
        "d8:completei{complete}e10:incompletei{incomplete}e8:intervali{interval}e5:peers{}:",
        6 * v4
    )
    .unwrap();
    for peer in peers {
        if let IpAddr::V4(ip) = peer.ip {
            out.extend_from_slice(&ip.octets());
            out.extend_from_slice(&peer.port.to_be_bytes());
        }
    }
    for peer in extra {
        if let SocketAddr::V4(addr) = peer {
            out.extend_from_slice(&addr.ip().octets());
            out.extend_from_slice(&addr.port().to_be_bytes());
        }
    }
    write!(out, "6:peers6{}:", 18 * v6).unwrap();
    if v6 > 0 {
        for peer in peers {
            if let IpAddr::V6(ip) = peer.ip {
                out.extend_from_slice(&ip.octets());
                out.extend_from_slice(&peer.port.to_be_bytes());
            }
        }
        for peer in extra {
            if let SocketAddr::V6(addr) = peer {
                out.extend_from_slice(&addr.ip().octets());
                out.extend_from_slice(&addr.port().to_be_bytes());
            }
        }
    }
    out.push(b'e');
    out
}

pub fn announce(
    interval: u32,
    complete: u32,
    incomplete: u32,
    peers: &[ResponsePeer],
    compact: bool,
) -> Vec<u8> {
    if compact {
        return compact_announce(interval, complete, incomplete, peers, &[]);
    }
    // BEP 3 dictionaries need real peer ids. Only local peers have them.
    let list = peers
        .iter()
        .map(|peer| {
            Value::dict([
                ("peer id", Value::Bytes(peer.peer_id.to_vec())),
                ("ip", Value::str(&peer.ip.to_string())),
                ("port", Value::Int(peer.port.into())),
            ])
        })
        .collect();
    Value::dict([
        ("interval", Value::Int(interval.into())),
        ("complete", Value::Int(complete.into())),
        ("incomplete", Value::Int(incomplete.into())),
        ("peers", Value::List(list)),
    ])
    .encode()
}

pub fn scrape(entries: &[ScrapeEntry]) -> Vec<u8> {
    let files = Value::dict(entries.iter().map(|entry| {
        (
            entry.info_hash,
            Value::dict([
                ("complete", Value::Int(entry.complete.into())),
                ("incomplete", Value::Int(entry.incomplete.into())),
                ("downloaded", Value::Int(entry.downloaded.into())),
            ]),
        )
    }));
    Value::dict([("files", files)]).encode()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn peer(ip: &str, port: u16) -> ResponsePeer {
        ResponsePeer {
            peer_id: *b"-qB4650-abcdefghijkl",
            ip: ip.parse().unwrap(),
            port,
        }
    }

    #[test]
    fn failure_reason() {
        assert_eq!(
            failure("Invalid passkey"),
            b"d14:failure reason15:Invalid passkeye"
        );
    }

    #[test]
    fn compact_splits_families() {
        let body = announce(600, 1, 2, &[peer("10.0.0.1", 6881), peer("::1", 80)], true);
        let mut expected = b"d8:completei1e10:incompletei2e8:intervali600e5:peers6:".to_vec();
        expected.extend_from_slice(&[10, 0, 0, 1, 0x1a, 0xe1]);
        expected.extend_from_slice(b"6:peers618:");
        expected.extend_from_slice(&[0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 80]);
        expected.push(b'e');
        assert_eq!(body, expected);
    }

    #[test]
    fn compact_matches_reference_for_empty_and_large_responses() {
        for n in [0, 1, 50, 82] {
            let peers = vec![peer("127.0.0.1", 65535); n];
            let expected = Value::dict([
                ("interval", Value::Int(1800)),
                ("complete", Value::Int(u32::MAX.into())),
                ("incomplete", Value::Int(0)),
                ("peers", Value::Bytes([127, 0, 0, 1, 255, 255].repeat(n))),
                ("peers6", Value::Bytes(vec![])),
            ])
            .encode();
            assert_eq!(announce(1800, u32::MAX, 0, &peers, true), expected);
        }
    }

    #[test]
    fn non_compact_lists_dicts() {
        let body = announce(600, 0, 1, &[peer("10.0.0.1", 6881)], false);
        assert_eq!(
            body,
            b"d8:completei0e10:incompletei1e8:intervali600e5:peersld2:ip8:10.0.0.17:peer id20:-qB4650-abcdefghijkl4:porti6881eeee"
        );
    }

    #[test]
    fn scrape_files_keyed_by_raw_hash() {
        let body = scrape(&[ScrapeEntry {
            info_hash: [b'a'; 20],
            complete: 3,
            incomplete: 4,
            downloaded: 5,
        }]);
        assert_eq!(
            body,
            b"d5:filesd20:aaaaaaaaaaaaaaaaaaaad8:completei3e10:downloadedi5e10:incompletei4eeee"
        );
    }
}
