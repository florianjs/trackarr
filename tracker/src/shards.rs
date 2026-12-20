//! Independent locks for in-memory accounting. Maintenance takes one lock at
//! a time so an expiry scan doesn't block unrelated announces.

use std::sync::{Mutex, MutexGuard};

const COUNT: usize = 64;

pub struct Shards<T>(Box<[Mutex<T>]>);

impl<T: Default> Default for Shards<T> {
    fn default() -> Self {
        Self((0..COUNT).map(|_| Mutex::default()).collect())
    }
}

impl<T> Shards<T> {
    pub fn lock(&self, key: usize) -> MutexGuard<'_, T> {
        self.0[key % COUNT]
            .lock()
            .unwrap_or_else(|p| p.into_inner())
    }

    #[cfg(test)]
    pub fn is_locked(&self, key: usize) -> bool {
        matches!(
            self.0[key % COUNT].try_lock(),
            Err(std::sync::TryLockError::WouldBlock)
        )
    }

    pub fn iter(&self) -> impl Iterator<Item = MutexGuard<'_, T>> {
        (0..COUNT).map(|i| self.lock(i))
    }
}
