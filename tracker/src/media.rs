//! Read-only BEP 3 client on the authenticated internal listener. The caller
//! supplies geometry from the stored torrent and verifies every piece before
//! serving any of it. Never follow peer suggestions or torrent URLs.
use crate::{
    discovery::endpoint,
    internal::{InternalState, authorized},
    invalidate::parse_hex_hash,
    query::Hash,
};
use axum::{
    body::Body,
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode},
};
use futures_util::stream::{FuturesUnordered, StreamExt};
use std::{
    io::{self, ErrorKind::InvalidData},
    net::SocketAddr,
    sync::Arc,
    time::Duration,
};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::TcpStream,
    sync::Semaphore,
    time::timeout,
};

static SLOTS: Semaphore = Semaphore::const_new(16);
const BLOCK: usize = 16384;
const HEADER: &[u8] = b"\x13BitTorrent protocol";

#[derive(serde::Deserialize)]
pub struct Range {
    first: u32,
    last: u32,
    length: u32,
    total: u64,
}

pub async fn read(
    State(state): State<Arc<InternalState>>,
    headers: HeaderMap,
    Path(hash): Path<String>,
    Query(range): Query<Range>,
) -> Result<Body, StatusCode> {
    authorized(&state, &headers)?;
    if !state.tracker.settings().media_enabled {
        return Err(StatusCode::NOT_FOUND);
    }
    let hash = parse_hex_hash(&hash).ok_or(StatusCode::BAD_REQUEST)?;
    if !(1..=16 * 1024 * 1024).contains(&range.length)
        || range.first > range.last
        || range.last == u32::MAX
        || u64::from(range.last) * u64::from(range.length) >= range.total
    {
        return Err(StatusCode::BAD_REQUEST);
    }
    let permit = SLOTS
        .try_acquire()
        .map_err(|_| StatusCode::TOO_MANY_REQUESTS)?;
    let mut seeds: Vec<_> = state
        .tracker
        .swarms
        .peers(&hash)
        .into_iter()
        .filter(|(p, seed)| *seed && p.port >= 1024)
        .filter_map(|(p, _)| endpoint(p.ip, p.port, true).map(|e| e.addr))
        .collect();
    fastrand::shuffle(&mut seeds);
    seeds.truncate(4);
    let socket = first_ready(seeds, &hash)
        .await
        .ok_or(StatusCode::SERVICE_UNAVAILABLE)?;
    let stream = futures_util::stream::try_unfold(
        (socket, range.first, permit),
        move |(mut s, i, permit)| async move {
            if i > range.last {
                return Ok::<_, io::Error>(None);
            }
            let len =
                (range.total - u64::from(i) * u64::from(range.length)).min(u64::from(range.length));
            let piece = timeout(Duration::from_secs(45), piece(&mut s, i, len as usize)).await??;
            Ok(Some((piece, (s, i + 1, permit))))
        },
    );
    Ok(Body::from_stream(stream))
}

// Ask up to four seeds together and keep the first one ready to send.
// Transmission only accepts new peers every 10 seconds, so a connected seed
// gets more time than one that does not answer at all.
async fn first_ready(seeds: Vec<SocketAddr>, hash: &Hash) -> Option<TcpStream> {
    let mut attempts: FuturesUnordered<_> = seeds
        .into_iter()
        .map(|addr| async move {
            let mut s = timeout(Duration::from_secs(3), TcpStream::connect(addr)).await??;
            timeout(Duration::from_secs(12), handshake(&mut s, hash)).await??;
            Ok::<_, io::Error>(s)
        })
        .collect();
    while let Some(attempt) = attempts.next().await {
        if let Ok(s) = attempt {
            return Some(s);
        }
    }
    None
}

async fn handshake(s: &mut TcpStream, hash: &Hash) -> io::Result<()> {
    let mut buf = [0; 68];
    buf[..20].copy_from_slice(HEADER);
    buf[28..48].copy_from_slice(hash);
    buf[48..56].copy_from_slice(b"-TA0100-");
    getrandom::fill(&mut buf[56..]).map_err(|_| io::Error::other("peer id"))?;
    s.write_all(&buf).await?;
    s.read_exact(&mut buf).await?;
    if &buf[..20] != HEADER || &buf[28..48] != hash {
        return Err(InvalidData.into());
    }
    s.write_all(&[0, 0, 0, 1, 2]).await?; // interested
    for _ in 0..128 {
        match message(s).await?.as_slice() {
            [1] => return Ok(()),
            [7, ..] => return Err(InvalidData.into()),
            _ => {}
        }
    }
    Err(InvalidData.into())
}

async fn message(s: &mut TcpStream) -> io::Result<Vec<u8>> {
    let length = s.read_u32().await? as usize;
    if length > 256 * 1024 {
        return Err(InvalidData.into());
    }
    let mut packet = vec![0; length];
    s.read_exact(&mut packet).await?;
    Ok(packet)
}

// Keep requests in flight over one TCP connection. A peer can return blocks
// out of order, but a duplicate, unsolicited or short block fails the piece.
async fn piece(s: &mut TcpStream, index: u32, len: usize) -> io::Result<Vec<u8>> {
    let mut data = vec![0; len];
    let mut pending = vec![false; len.div_ceil(BLOCK)];
    let (mut sent, mut received) = (0, 0);
    let mut skipped = 0;
    while received < pending.len() {
        let mut requests = Vec::new();
        while sent < pending.len() && sent - received < 32 {
            let offset = sent * BLOCK;
            requests.extend_from_slice(&[0, 0, 0, 13, 6]);
            for word in [index, offset as u32, (len - offset).min(BLOCK) as u32] {
                requests.extend_from_slice(&word.to_be_bytes());
            }
            pending[sent] = true;
            sent += 1;
        }
        s.write_all(&requests).await?;
        let msg = message(s).await?;
        if msg.first() != Some(&7) {
            skipped += 1;
            if skipped > 128 || msg == [0] {
                return Err(InvalidData.into());
            }
            continue;
        }
        if msg.len() < 9 || msg[1..5] != index.to_be_bytes() {
            return Err(InvalidData.into());
        }
        let offset = u32::from_be_bytes(msg[5..9].try_into().unwrap()) as usize;
        if offset >= len
            || !offset.is_multiple_of(BLOCK)
            || !pending[offset / BLOCK]
            || msg.len() != 9 + (len - offset).min(BLOCK)
        {
            return Err(InvalidData.into());
        }
        data[offset..offset + msg.len() - 9].copy_from_slice(&msg[9..]);
        pending[offset / BLOCK] = false;
        received += 1;
    }
    Ok(data)
}

#[cfg(test)]
mod tests {
    use super::*;

    // The first seed never accepts, the second one refuses, the third one takes
    // longer than the connection limit, like Transmission.
    #[tokio::test]
    async fn waits_for_the_first_seed_that_accepts() {
        let mut seeds = Vec::new();
        for (n, wait) in [None, Some(0), Some(3500)].into_iter().enumerate() {
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            seeds.push(listener.local_addr().unwrap());
            tokio::spawn(async move {
                let (mut seed, _) = listener.accept().await.unwrap();
                if n == 1 {
                    return;
                }
                let mut buf = [0; 68];
                seed.read_exact(&mut buf).await.unwrap();
                seed.write_all(&buf).await.unwrap();
                if let Some(wait) = wait {
                    tokio::time::sleep(Duration::from_millis(wait)).await;
                    seed.write_all(&[0, 0, 0, 1, 1]).await.unwrap();
                }
                let _ = seed.read_to_end(&mut Vec::new()).await;
            });
        }
        let slow = seeds[2];
        let ready = first_ready(seeds.clone(), &[8; 20]).await.unwrap();
        assert_eq!(ready.peer_addr().unwrap(), slow);
        assert!(first_ready(vec![], &[8; 20]).await.is_none());
    }

    #[tokio::test]
    async fn read_out_of_order_then_reject_duplicate() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let mut client = TcpStream::connect(listener.local_addr().unwrap())
            .await
            .unwrap();
        let (mut seed, _) = listener.accept().await.unwrap();
        tokio::spawn(async move {
            let mut buf = [0; 68];
            seed.read_exact(&mut buf).await.unwrap();
            seed.write_all(&buf).await.unwrap();
            assert_eq!(message(&mut seed).await.unwrap(), [2]);
            seed.write_all(&[0, 0, 0, 1, 1]).await.unwrap();
            for index in 1..=2 {
                for _ in 0..2 {
                    assert_eq!(message(&mut seed).await.unwrap()[0], 6);
                }
                for offset in [BLOCK, if index == 1 { 0 } else { BLOCK }] {
                    let n = if offset == 0 { BLOCK } else { 3 };
                    seed.write_u32(9 + n as u32).await.unwrap();
                    seed.write_u8(7).await.unwrap();
                    seed.write_u32(index).await.unwrap();
                    seed.write_u32(offset as u32).await.unwrap();
                    seed.write_all(&vec![if offset == 0 { 4 } else { 5 }; n])
                        .await
                        .unwrap();
                }
            }
        });
        handshake(&mut client, &[8; 20]).await.unwrap();
        let bytes = piece(&mut client, 1, BLOCK + 3).await.unwrap();
        assert_eq!(&bytes[BLOCK - 1..], &[4, 5, 5, 5]);
        assert!(piece(&mut client, 2, BLOCK + 3).await.is_err());
    }
}
