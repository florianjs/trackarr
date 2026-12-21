//! Swarms saved on graceful shutdown and loaded on start, so a deploy loses
//! neither peer lists nor credit baselines (the first announce after a
//! restart would otherwise only set a new baseline).
//!
//! Binary format, little endian:
//!   magic "TRKSNAP" + version u8, saved_at u64 (ms), count u64, then per peer:
//!   info_hash [20], peer_id [20], user id (u16 len + bytes), ip (u8 4|6 +
//!   octets), port u16, uploaded u64, downloaded u64, left (u8 0|1 + u64),
//!   updated_at u64, seeder u8
//!
//! The file holds raw peer IPs (as the tracker's memory does): keep it on a
//! local volume only.

use std::io::{BufReader, Read};
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};
use std::path::Path;

use crate::config::Intervals;
use crate::owners::Owners;
use crate::query::Hash;
use crate::swarms::{Peer, Swarms};

const MAGIC: &[u8; 7] = b"TRKSNAP";
const VERSION: u8 = 1;

/// A peer with its owner as a user id: interned owners differ between runs
#[cfg(test)]
#[derive(Debug, Clone, PartialEq)]
struct Entry {
    pub info_hash: Hash,
    pub peer_id: Hash,
    pub user_id: String,
    pub peer: Peer,
    pub seeder: bool,
}

pub struct Snapshot {
    pub saved_at: u64,
    pub count: usize,
    pub swarms: Swarms,
    pub owners: Owners,
}

fn header(saved_at: u64, count: u64) -> Vec<u8> {
    let mut out = Vec::with_capacity(24);
    out.extend_from_slice(MAGIC);
    out.push(VERSION);
    out.extend_from_slice(&saved_at.to_le_bytes());
    out.extend_from_slice(&count.to_le_bytes());
    out
}

fn encode_peer(
    out: &mut Vec<u8>,
    info_hash: &Hash,
    peer_id: &Hash,
    user_id: &str,
    peer: &Peer,
    seeder: bool,
) {
    out.extend_from_slice(info_hash);
    out.extend_from_slice(peer_id);
    let id = user_id.as_bytes();
    out.extend_from_slice(&(id.len().min(u16::MAX as usize) as u16).to_le_bytes());
    out.extend_from_slice(&id[..id.len().min(u16::MAX as usize)]);
    match peer.ip {
        IpAddr::V4(ip) => {
            out.push(4);
            out.extend_from_slice(&ip.octets());
        }
        IpAddr::V6(ip) => {
            out.push(6);
            out.extend_from_slice(&ip.octets());
        }
    }
    out.extend_from_slice(&peer.port.to_le_bytes());
    out.extend_from_slice(&peer.uploaded.to_le_bytes());
    out.extend_from_slice(&peer.downloaded.to_le_bytes());
    match peer.left_le {
        Some(left) => {
            out.push(1);
            out.extend_from_slice(&left);
        }
        None => {
            out.push(0);
            out.extend_from_slice(&0u64.to_le_bytes());
        }
    }
    out.extend_from_slice(&peer.updated_at.to_le_bytes());
    out.push(u8::from(seeder));
}

fn read<const N: usize>(input: &mut impl Read) -> Result<[u8; N], String> {
    let mut bytes = [0; N];
    input
        .read_exact(&mut bytes)
        .map_err(|error| error.to_string())?;
    Ok(bytes)
}

/// Decode into private tables. Only a fully validated file can be installed.
/// The byte buffer and owner scratch space are independent of peer count.
pub fn restore(
    mut input: impl Read,
    max_peers: u16,
    intervals: Intervals,
    now: u64,
) -> Result<Snapshot, String> {
    if &read::<7>(&mut input)? != MAGIC {
        return Err("not a tracker snapshot".into());
    }
    let [version] = read(&mut input)?;
    if version != VERSION {
        return Err(format!("unsupported snapshot version {version}"));
    }
    let saved_at = u64::from_le_bytes(read(&mut input)?);
    let records = u64::from_le_bytes(read(&mut input)?);
    let swarms = Swarms::with_intervals(max_peers, intervals);
    let owners = Owners::default();
    let mut count = 0;
    let mut id = Vec::new();
    for _ in 0..records {
        let hash = read(&mut input)?;
        let peer_id = read(&mut input)?;
        let len = u16::from_le_bytes(read(&mut input)?) as usize;
        id.resize(len, 0);
        input
            .read_exact(&mut id)
            .map_err(|error| error.to_string())?;
        let user = std::str::from_utf8(&id).map_err(|_| "invalid user id")?;
        let ip = match read::<1>(&mut input)?[0] {
            4 => IpAddr::V4(Ipv4Addr::from(read::<4>(&mut input)?)),
            6 => IpAddr::V6(Ipv6Addr::from(read::<16>(&mut input)?)),
            other => return Err(format!("invalid ip tag {other}")),
        };
        let port = u16::from_le_bytes(read(&mut input)?);
        let uploaded = u64::from_le_bytes(read(&mut input)?);
        let downloaded = u64::from_le_bytes(read(&mut input)?);
        let [has_left] = read(&mut input)?;
        let left = read(&mut input)?;
        let updated_at = u64::from_le_bytes(read(&mut input)?);
        let [role] = read(&mut input)?;
        if role > 1 || has_left > 1 {
            return Err("invalid snapshot flag".into());
        }
        let seeder = role == 1;
        if now.saturating_sub(updated_at) >= intervals.ttl_ms(seeder) {
            continue;
        }
        let peer = Peer {
            owner: owners.intern_str(user),
            ip,
            port,
            uploaded,
            downloaded,
            left_le: (has_left == 1).then_some(left),
            updated_at,
        };
        swarms.restore(hash, peer_id, peer, seeder);
        count += 1;
    }
    if input.read(&mut [0]).map_err(|error| error.to_string())? != 0 {
        return Err("trailing bytes in snapshot".into());
    }
    Ok(Snapshot {
        saved_at,
        count,
        swarms,
        owners,
    })
}

pub fn load(
    path: &Path,
    max_peers: u16,
    intervals: Intervals,
    now: u64,
) -> Result<Option<Snapshot>, String> {
    let file = match std::fs::File::open(path) {
        Ok(file) => file,
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(err) => return Err(err.to_string()),
    };
    // Consume this snapshot only once, including after a failed restart.
    let _ = std::fs::remove_file(path);
    restore(
        BufReader::with_capacity(64 * 1024, file),
        max_peers,
        intervals,
        now,
    )
    .map(Some)
}

/// Write atomically (a crash mid-write never leaves a half file to load),
/// readable by the tracker user only: the file holds raw peer IPs.
pub fn save(
    path: &Path,
    saved_at: u64,
    swarms: &Swarms,
    owners: &Owners,
) -> std::io::Result<usize> {
    use std::io::{BufWriter, Seek, Write};
    let tmp = path.with_extension("tmp");
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    let mut file = BufWriter::with_capacity(64 * 1024, options.open(&tmp)?);
    let mut count = 0;
    let mut record = Vec::with_capacity(160);
    file.write_all(&header(saved_at, 0))?;
    swarms.visit_peers(|hash, id, peer, seeder| {
        if let Some(user) = owners.user_id(peer.owner) {
            record.clear();
            encode_peer(&mut record, hash, id, &user, peer, seeder);
            file.write_all(&record)?;
            count += 1;
        }
        Ok(())
    })?;
    // The count must describe exactly what was written, even if a sweep
    // removed peers from another shard during shutdown.
    file.rewind()?;
    file.write_all(&header(saved_at, count as u64))?;
    file.flush()?;
    drop(file);
    std::fs::rename(&tmp, path)?;
    Ok(count)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn decode(data: &[u8]) -> Result<Snapshot, String> {
        restore(data, 3, Intervals::new(600, 600).unwrap(), 10_000)
    }

    fn encode(saved_at: u64, entries: &[Entry]) -> Vec<u8> {
        let mut out = header(saved_at, entries.len() as u64);
        for e in entries {
            encode_peer(
                &mut out,
                &e.info_hash,
                &e.peer_id,
                &e.user_id,
                &e.peer,
                e.seeder,
            );
        }
        out
    }

    fn entry(n: u8, ip: &str, left: Option<u64>, updated_at: u64) -> Entry {
        Entry {
            info_hash: [n; 20],
            peer_id: [n + 1; 20],
            user_id: format!("user-{n}"),
            peer: Peer {
                owner: 0,
                ip: ip.parse().unwrap(),
                port: 6881,
                uploaded: 1 << 40,
                downloaded: 12345,
                left_le: left.map(u64::to_le_bytes),
                updated_at,
            },
            seeder: left == Some(0),
        }
    }

    #[test]
    fn round_trip() {
        let entries = vec![
            entry(1, "203.0.113.5", Some(0), 1000),
            entry(2, "2001:db8::1", None, 2000),
            entry(3, "10.0.0.1", Some(77), 3000),
            entry(4, "2001:db8::2", Some(u64::MAX), 4000),
        ];
        let snapshot = decode(&encode(42, &entries)).unwrap();
        assert_eq!(snapshot.saved_at, 42);
        assert_eq!(snapshot.count, entries.len());
        for mut entry in entries {
            let peers = snapshot.swarms.peers(&entry.info_hash);
            assert_eq!(peers.len(), 1);
            let owner = peers[0].0.owner;
            assert_eq!(
                snapshot.owners.user_id(owner).as_deref(),
                Some(entry.user_id.as_str())
            );
            entry.peer.owner = owner;
            assert_eq!(peers[0], (entry.peer, entry.seeder));
        }
    }

    #[test]
    fn rejects_bad_files() {
        let good = encode(1, &[entry(1, "10.0.0.1", Some(0), 1)]);
        assert!(decode(b"garbage").is_err());
        assert!(decode(&good[..good.len() - 3]).is_err(), "truncated");
        let mut extra = good.clone();
        extra.push(0);
        assert!(decode(&extra).is_err(), "trailing bytes");
        let mut version = good.clone();
        version[7] = 99;
        assert!(decode(&version).err().unwrap().contains("version"));
        // A huge count with no data must not allocate or panic
        let mut huge = encode(1, &[]);
        huge[16..24].copy_from_slice(&u64::MAX.to_le_bytes());
        assert!(decode(&huge).is_err());
    }

    #[test]
    fn drops_expired_peers() {
        let data = encode(
            42,
            &[
                entry(1, "10.0.0.1", Some(0), 0),
                entry(2, "10.0.0.2", Some(1), 0),
                entry(3, "10.0.0.3", Some(1), 1_800_000),
            ],
        );
        let restored = restore(
            data.as_slice(),
            3,
            Intervals::new(600, 1800).unwrap(),
            1_800_001,
        )
        .unwrap();
        assert_eq!(restored.count, 2);
        assert_eq!(restored.swarms.totals(), (2, 1, 1));
        assert_eq!(restored.swarms.counts(&[2; 20]), (0, 0));
    }

    #[test]
    fn saves_atomically() {
        let dir = std::env::temp_dir().join(format!("trk-snap-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("swarms.bin");
        let owners = Owners::default();
        let swarms = Swarms::default();
        let e = entry(1, "10.0.0.1", Some(0), 42);
        owners.intern(&e.user_id.as_str().into());
        swarms.restore(e.info_hash, e.peer_id, e.peer.clone(), e.seeder);
        assert_eq!(save(&path, 57, &swarms, &owners).unwrap(), 1);
        assert_eq!(std::fs::read(&path).unwrap(), encode(57, &[e]));
        assert!(!path.with_extension("tmp").exists());
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(&path).unwrap().permissions().mode();
            assert_eq!(mode & 0o777, 0o600);
        }
        std::fs::remove_dir_all(dir).unwrap();
    }
}
