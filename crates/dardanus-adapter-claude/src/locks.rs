//! Launch locks (brief §5.7, B2 CLN-19, CLN-102).
//!
//! - [`SessionLocks`]: one process per conversation (two processes on one conversation
//!   lose messages) and a configurable per-profile cap on running sessions (concurrent
//!   sessions of one profile have corrupted `.claude.json` on Windows). A
//!   [`LaunchGuard`] holds both until the session's process has exited.
//! - [`CliLocks`]: short CLI commands of one profile (`auth status`, `auth logout`) run one
//!   at a time and never overlap a launch of the same profile, because `auth status` takes
//!   part in token refresh and writes account state. A command Dardanus stopped waiting for
//!   keeps the lock until its process exits ([`CliHold`], [`HeldLock::detach`]); meanwhile
//!   the profile's CLI commands and launches are refused with `authStillRunning`.

use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;

use dardanus_core::ProfileId;

/// The default per-profile cap on running sessions (brief §5.7; configurable).
pub const DEFAULT_PROFILE_CAP: usize = 4;

#[derive(Clone, Debug, PartialEq, Eq, thiserror::Error)]
pub enum LockError {
    #[error("this conversation is already open in another session; fork it for a parallel view")]
    ConversationOpen(String),
    #[error("profile {profile} already runs {cap} sessions (the per-profile limit)")]
    ProfileCap { profile: ProfileId, cap: usize },
}

#[derive(Debug, Default)]
struct Inner {
    conversations: HashSet<String>,
    running: HashMap<ProfileId, usize>,
}

/// Conversation locks and per-profile counters.
#[derive(Debug)]
pub struct SessionLocks {
    cap: usize,
    inner: Mutex<Inner>,
}

fn lock(m: &Mutex<Inner>) -> MutexGuard<'_, Inner> {
    m.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

impl SessionLocks {
    /// `cap` is clamped to at least 1.
    pub fn new(cap: usize) -> Arc<SessionLocks> {
        Arc::new(SessionLocks { cap: cap.max(1), inner: Mutex::new(Inner::default()) })
    }

    pub fn cap(&self) -> usize {
        self.cap
    }

    /// Takes every key in `conversations` (the Dardanus session id and the vendor
    /// conversation id) and one slot of `profile`, or nothing at all.
    pub fn acquire(self: &Arc<Self>, profile: &ProfileId, conversations: &[String]) -> Result<LaunchGuard, LockError> {
        let mut inner = lock(&self.inner);
        if let Some(busy) = conversations.iter().find(|k| inner.conversations.contains(*k)) {
            return Err(LockError::ConversationOpen(busy.clone()));
        }
        let running = inner.running.get(profile).copied().unwrap_or(0);
        if running >= self.cap {
            return Err(LockError::ProfileCap { profile: profile.clone(), cap: self.cap });
        }
        let mut keys: Vec<String> = conversations.to_vec();
        keys.sort();
        keys.dedup();
        for k in &keys {
            inner.conversations.insert(k.clone());
        }
        inner.running.insert(profile.clone(), running + 1);
        Ok(LaunchGuard { locks: Arc::clone(self), profile: profile.clone(), keys })
    }

    /// Running sessions of `profile`.
    pub fn running(&self, profile: &ProfileId) -> usize {
        lock(&self.inner).running.get(profile).copied().unwrap_or(0)
    }

    /// Whether `conversation` is locked.
    pub fn is_open(&self, conversation: &str) -> bool {
        lock(&self.inner).conversations.contains(conversation)
    }
}

/// Released on drop.
#[derive(Debug)]
pub struct LaunchGuard {
    locks: Arc<SessionLocks>,
    profile: ProfileId,
    keys: Vec<String>,
}

impl Drop for LaunchGuard {
    fn drop(&mut self) {
        let mut inner = lock(&self.locks.inner);
        for k in &self.keys {
            inner.conversations.remove(k);
        }
        if let Some(n) = inner.running.get_mut(&self.profile) {
            *n = n.saturating_sub(1);
            if *n == 0 {
                inner.running.remove(&self.profile);
            }
        }
    }
}

#[derive(Debug, Default)]
struct CliState {
    mutex: Arc<tokio::sync::Mutex<()>>,
    /// The guard belongs to a command Dardanus no longer waits for (it still runs).
    orphaned: AtomicBool,
}

/// One short CLI command per profile at a time (async; held across the blocking run).
#[derive(Debug, Default)]
pub struct CliLocks {
    map: std::sync::Mutex<HashMap<ProfileId, Arc<CliState>>>,
}

/// The profile's CLI command is still running after Dardanus stopped waiting for it.
#[derive(Clone, Debug, PartialEq, Eq, thiserror::Error)]
#[error("a CLI command of this profile is still running; try again when it has finished")]
pub struct CliStillRunning;

impl CliLocks {
    /// Waits up to `wait` for the profile's CLI lock. Refused at once while a command
    /// that timed out still runs, and after `wait`.
    pub async fn lock(&self, profile: &ProfileId, wait: Duration) -> Result<CliGuard, CliStillRunning> {
        let state = {
            let mut map = self.map.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
            Arc::clone(map.entry(profile.clone()).or_default())
        };
        if state.orphaned.load(Ordering::Acquire) {
            return Err(CliStillRunning);
        }
        let guard =
            tokio::time::timeout(wait, Arc::clone(&state.mutex).lock_owned()).await.map_err(|_| CliStillRunning)?;
        Ok(CliGuard { _guard: guard, state })
    }

    /// True while a command of `profile` that timed out still runs.
    pub fn still_running(&self, profile: &ProfileId) -> bool {
        let map = self.map.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        map.get(profile).is_some_and(|s| s.orphaned.load(Ordering::Acquire))
    }
}

/// A profile's CLI lock (released on drop).
#[derive(Debug)]
pub struct CliGuard {
    _guard: tokio::sync::OwnedMutexGuard<()>,
    state: Arc<CliState>,
}

impl Drop for CliGuard {
    fn drop(&mut self) {
        self.state.orphaned.store(false, Ordering::Release);
    }
}

/// Owns a [`CliGuard`] for the length of an operation and releases it on drop, unless a
/// command runner detached it ([`HeldLock::detach`]) because the command outlived its wait.
#[derive(Debug)]
pub struct CliHold {
    cell: HeldLock,
}

impl CliHold {
    pub fn new(guard: CliGuard) -> CliHold {
        CliHold { cell: HeldLock(Arc::new(Mutex::new(Some(guard)))) }
    }

    /// The handle a [`crate::runner::RunRequest`] carries.
    pub fn handle(&self) -> HeldLock {
        self.cell.clone()
    }
}

impl Drop for CliHold {
    fn drop(&mut self) {
        drop(self.cell.take());
    }
}

/// A shared handle to a held CLI lock (clones of a request share it).
#[derive(Clone, Debug)]
pub struct HeldLock(Arc<Mutex<Option<CliGuard>>>);

impl HeldLock {
    fn take(&self) -> Option<CliGuard> {
        self.0.lock().unwrap_or_else(std::sync::PoisonError::into_inner).take()
    }

    /// Takes the guard for a command that keeps running after its wait ended: the caller
    /// drops it when the process has exited. Until then the profile counts as busy.
    pub fn detach(&self) -> Option<CliGuard> {
        let guard = self.take();
        if let Some(g) = &guard {
            g.state.orphaned.store(true, Ordering::Release);
        }
        guard
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    #[test]
    fn conversations_and_caps_are_enforced_and_released() {
        let locks = SessionLocks::new(2);
        let p = ProfileId::new("ab12cd34");
        let a = locks.acquire(&p, &["s1".into(), "conv-1".into()]).unwrap();
        assert_eq!(
            locks.acquire(&p, &["s2".into(), "conv-1".into()]).unwrap_err(),
            LockError::ConversationOpen("conv-1".into())
        );
        let b = locks.acquire(&p, &["s2".into(), "conv-2".into()]).unwrap();
        assert_eq!(locks.running(&p), 2);
        assert!(matches!(locks.acquire(&p, &["s3".into()]), Err(LockError::ProfileCap { cap: 2, .. })));
        // Another profile has its own budget.
        let other = locks.acquire(&ProfileId::new("zz99yy88"), &["s9".into()]).unwrap();
        drop(a);
        assert!(!locks.is_open("conv-1"));
        assert_eq!(locks.running(&p), 1);
        let c = locks.acquire(&p, &["s1".into(), "conv-1".into()]).unwrap();
        drop((b, c, other));
        assert_eq!(locks.running(&p), 0);
        assert_eq!(SessionLocks::new(0).cap(), 1);
    }

    const WAIT: Duration = Duration::from_secs(10);

    #[tokio::test]
    async fn cli_locks_serialize_one_profile() {
        let locks = Arc::new(CliLocks::default());
        let p = ProfileId::new("ab12cd34");
        let g = locks.lock(&p, WAIT).await.unwrap();
        let l2 = Arc::clone(&locks);
        let p2 = p.clone();
        let waiter = tokio::spawn(async move {
            let _g = l2.lock(&p2, WAIT).await.unwrap();
        });
        tokio::time::sleep(std::time::Duration::from_millis(30)).await;
        assert!(!waiter.is_finished());
        // Another profile is not blocked.
        let _other = locks.lock(&ProfileId::new("zz99yy88"), WAIT).await.unwrap();
        drop(g);
        waiter.await.unwrap();
        assert!(locks.lock(&p, Duration::from_millis(1)).await.is_ok());
    }

    /// Review finding 8: a command that outlived its wait keeps the lock until it exits.
    #[tokio::test]
    async fn a_detached_lock_stays_held_and_refuses_at_once() {
        let locks = CliLocks::default();
        let p = ProfileId::new("ab12cd34");
        let hold = CliHold::new(locks.lock(&p, WAIT).await.unwrap());
        let detached = hold.handle().detach().expect("the guard");
        drop(hold);
        assert!(locks.still_running(&p));
        let started = std::time::Instant::now();
        assert_eq!(locks.lock(&p, WAIT).await.unwrap_err(), CliStillRunning);
        assert!(started.elapsed() < Duration::from_secs(1), "refused at once, not after the wait");
        drop(detached);
        assert!(!locks.still_running(&p));
        let again = CliHold::new(locks.lock(&p, WAIT).await.unwrap());
        // A hold that was not detached releases on drop.
        drop(again);
        assert!(locks.lock(&p, Duration::from_millis(10)).await.is_ok());
    }
}
