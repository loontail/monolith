//! Launch locks (brief §5.7, B2 CLN-19, CLN-102).
//!
//! - [`SessionLocks`]: one process per conversation (two processes on one conversation
//!   lose messages) and a configurable per-profile cap on running sessions (concurrent
//!   sessions of one profile have corrupted `.claude.json` on Windows). A
//!   [`LaunchGuard`] holds both until the session's process has exited.
//! - [`CliLocks`]: short CLI commands of one profile (`auth status`, `auth logout`) run one
//!   at a time and never overlap a launch of the same profile, because `auth status` takes
//!   part in token refresh and writes account state.

use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex, MutexGuard};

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

/// One short CLI command per profile at a time (async; held across the blocking run).
#[derive(Debug, Default)]
pub struct CliLocks {
    map: std::sync::Mutex<HashMap<ProfileId, Arc<tokio::sync::Mutex<()>>>>,
}

impl CliLocks {
    pub async fn lock(&self, profile: &ProfileId) -> tokio::sync::OwnedMutexGuard<()> {
        let m = {
            let mut map = self.map.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
            Arc::clone(map.entry(profile.clone()).or_default())
        };
        m.lock_owned().await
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

    #[tokio::test]
    async fn cli_locks_serialize_one_profile() {
        let locks = Arc::new(CliLocks::default());
        let p = ProfileId::new("ab12cd34");
        let g = locks.lock(&p).await;
        let l2 = Arc::clone(&locks);
        let p2 = p.clone();
        let waiter = tokio::spawn(async move {
            let _g = l2.lock(&p2).await;
        });
        tokio::time::sleep(std::time::Duration::from_millis(30)).await;
        assert!(!waiter.is_finished());
        // Another profile is not blocked.
        let _other = locks.lock(&ProfileId::new("zz99yy88")).await;
        drop(g);
        waiter.await.unwrap();
    }
}
