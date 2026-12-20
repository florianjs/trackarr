//! Dense peer lists for small swarms. Most torrents need only a few entries,
//! and keeping a second index and its spare capacity for each role adds up.
//! Promote once, keeping bounded lookup work even for very popular torrents.
use indexmap::IndexMap;

use crate::query::Hash;
use crate::swarms::Peer;

const LINEAR_LIMIT: usize = 48;

pub enum Peers {
    Small(Vec<(Hash, Peer)>),
    Large(Box<IndexMap<Hash, Peer>>),
}

impl Default for Peers {
    fn default() -> Self {
        Self::Small(Vec::new())
    }
}

impl Peers {
    pub fn len(&self) -> usize {
        match self {
            Self::Small(entries) => entries.len(),
            Self::Large(entries) => entries.len(),
        }
    }

    pub fn get(&self, id: &Hash) -> Option<&Peer> {
        match self {
            Self::Small(entries) => entries.iter().find(|(key, _)| key == id).map(|(_, p)| p),
            Self::Large(entries) => entries.get(id),
        }
    }

    pub fn get_index(&self, index: usize) -> Option<(&Hash, &Peer)> {
        match self {
            Self::Small(entries) => entries.get(index).map(|(key, peer)| (key, peer)),
            Self::Large(entries) => entries.get_index(index),
        }
    }

    /// Only for an absent id (the swarm checks ownership and role first).
    pub fn insert_new(&mut self, id: Hash, peer: Peer) {
        debug_assert!(self.get(&id).is_none());
        match self {
            Self::Small(entries) => {
                if entries.len() < LINEAR_LIMIT {
                    if entries.len() == entries.capacity() {
                        let space = (entries.len() / 2).max(1).min(LINEAR_LIMIT - entries.len());
                        entries.reserve_exact(space);
                    }
                    entries.push((id, peer));
                } else {
                    let mut map = IndexMap::with_capacity(entries.len() + 1);
                    map.extend(std::mem::take(entries));
                    map.insert(id, peer);
                    *self = Self::Large(Box::new(map));
                }
            }
            Self::Large(entries) => {
                entries.insert(id, peer);
            }
        }
    }

    /// Renew a live peer without disturbing the random selection window.
    pub fn replace(&mut self, id: &Hash, peer: Peer) {
        let slot = match self {
            Self::Small(entries) => entries
                .iter_mut()
                .find(|(key, _)| key == id)
                .map(|(_, p)| p),
            Self::Large(entries) => entries.get_mut(id),
        };
        *slot.expect("live peer must still exist under the same shard lock") = peer;
    }

    pub fn swap_remove(&mut self, id: &Hash) -> Option<Peer> {
        match self {
            Self::Small(entries) => {
                let i = entries.iter().position(|(key, _)| key == id)?;
                Some(entries.swap_remove(i).1)
            }
            Self::Large(entries) => entries.swap_remove(id),
        }
    }

    pub fn retain(&mut self, mut keep: impl FnMut(&Peer) -> bool) {
        match self {
            Self::Small(entries) => entries.retain(|(_, p)| keep(p)),
            Self::Large(entries) => entries.retain(|_, p| keep(p)),
        }
        // Reclaim capacity left by a burst, outside of the announce path.
        if self.len() == 0 {
            *self = Self::default();
        } else if let Self::Large(entries) = self
            && entries.len() <= LINEAR_LIMIT / 2
        {
            *self = Self::Small(entries.drain(..).collect());
        }
    }

    pub fn iter(&self) -> impl Iterator<Item = (&Hash, &Peer)> {
        (0..self.len()).map(|i| self.get_index(i).unwrap())
    }

    pub fn values(&self) -> impl Iterator<Item = &Peer> {
        self.iter().map(|(_, peer)| peer)
    }
}
