//! Per-profile operation state (review finding: profile operations raced with launches).
//!
//! Launches, sign-in checks, the sign-in terminal, logout and removal of one profile take
//! an [`OpGuard`] for as long as they run:
//!
//! | running \ wanted | Launch | Check | Library | SignIn | Logout / Remove |
//! |---|---|---|---|---|---|
//! | Launch | yes | yes | yes | no | no |
//! | Check | yes | yes | yes | yes | no |
//! | Library (a CLI command of the extension library, W4-06) | yes | yes | yes | no | no |
//! | SignIn (terminal open, until its sign-in check is applied) | no | yes | no | no | no |
//! | Logout / Remove | no | no | no | no | no |
//!
//! So a removal never overlaps a launch, a check or a sign-in, and the check that follows a
//! sign-in terminal cannot store a profile that was removed meanwhile.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, MutexGuard};

use monolith_core::ProfileId;

use crate::runtime::CommandError;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ProfileOp {
    Launch,
    Check,
    Library,
    SignIn,
    Logout,
    Remove,
}

impl ProfileOp {
    fn name(self) -> &'static str {
        match self {
            ProfileOp::Launch => "a session start",
            ProfileOp::Check => "a sign-in check",
            ProfileOp::Library => "an extension change",
            ProfileOp::SignIn => "the sign-in terminal",
            ProfileOp::Logout => "a logout",
            ProfileOp::Remove => "the removal",
        }
    }
}

#[derive(Debug, Default)]
struct Counts {
    launch: u32,
    check: u32,
    library: u32,
    sign_in: bool,
    exclusive: Option<ProfileOp>,
}

impl Counts {
    fn idle(&self) -> bool {
        self.launch == 0 && self.check == 0 && self.library == 0 && !self.sign_in && self.exclusive.is_none()
    }
}

#[derive(Debug, Default)]
pub struct ProfileOps {
    inner: Mutex<HashMap<ProfileId, Counts>>,
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

impl ProfileOps {
    /// Starts `op` on `profile`, or refuses with the code of what runs.
    pub fn begin(self: &Arc<Self>, profile: &ProfileId, op: ProfileOp) -> Result<OpGuard, CommandError> {
        let mut map = lock(&self.inner);
        let c = map.entry(profile.clone()).or_default();
        let busy = |code: &str, what: &str| {
            Err(CommandError::refused(code, format!("{what} of this profile is still running; try again afterwards")))
        };
        if let Some(running) = c.exclusive {
            return busy("profileOperationRunning", running.name());
        }
        match op {
            ProfileOp::Launch | ProfileOp::Library | ProfileOp::SignIn if c.sign_in => {
                return busy("signInRunning", "the sign-in terminal");
            }
            ProfileOp::SignIn if c.launch > 0 => return busy("sessionsStarting", "a session start"),
            ProfileOp::SignIn if c.library > 0 => return busy("libraryRunning", "an extension change"),
            ProfileOp::Logout | ProfileOp::Remove if !c.idle() => {
                let what = if c.sign_in {
                    return busy("signInRunning", "the sign-in terminal");
                } else if c.launch > 0 {
                    "a session start"
                } else if c.library > 0 {
                    "an extension change"
                } else {
                    "a sign-in check"
                };
                return busy("profileOperationRunning", what);
            }
            _ => {}
        }
        match op {
            ProfileOp::Launch => c.launch += 1,
            ProfileOp::Check => c.check += 1,
            ProfileOp::Library => c.library += 1,
            ProfileOp::SignIn => c.sign_in = true,
            ProfileOp::Logout | ProfileOp::Remove => c.exclusive = Some(op),
        }
        Ok(OpGuard { ops: Arc::clone(self), profile: profile.clone(), op })
    }

    #[cfg(test)]
    fn busy(&self, profile: &ProfileId) -> bool {
        lock(&self.inner).get(profile).is_some_and(|c| !c.idle())
    }
}

/// Ends its operation on drop.
#[derive(Debug)]
pub struct OpGuard {
    ops: Arc<ProfileOps>,
    profile: ProfileId,
    op: ProfileOp,
}

impl Drop for OpGuard {
    fn drop(&mut self) {
        let mut map = lock(&self.ops.inner);
        if let Some(c) = map.get_mut(&self.profile) {
            match self.op {
                ProfileOp::Launch => c.launch = c.launch.saturating_sub(1),
                ProfileOp::Check => c.check = c.check.saturating_sub(1),
                ProfileOp::Library => c.library = c.library.saturating_sub(1),
                ProfileOp::SignIn => c.sign_in = false,
                ProfileOp::Logout | ProfileOp::Remove => c.exclusive = None,
            }
            if c.idle() {
                map.remove(&self.profile);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn code(r: Result<OpGuard, CommandError>) -> Option<String> {
        r.err().and_then(|e| e.code)
    }

    #[test]
    fn removal_never_overlaps_launches_checks_or_sign_in() {
        let ops = Arc::new(ProfileOps::default());
        let p = ProfileId::new("ab12cd34");
        let launch = ops.begin(&p, ProfileOp::Launch).unwrap();
        let launch2 = ops.begin(&p, ProfileOp::Launch).unwrap();
        let check = ops.begin(&p, ProfileOp::Check).unwrap();
        assert_eq!(code(ops.begin(&p, ProfileOp::Remove)).as_deref(), Some("profileOperationRunning"));
        assert_eq!(code(ops.begin(&p, ProfileOp::SignIn)).as_deref(), Some("sessionsStarting"));
        drop((launch, launch2));
        assert_eq!(code(ops.begin(&p, ProfileOp::Logout)).as_deref(), Some("profileOperationRunning"));
        let sign_in = ops.begin(&p, ProfileOp::SignIn).unwrap();
        drop(check);
        let check = ops.begin(&p, ProfileOp::Check).unwrap();
        assert_eq!(code(ops.begin(&p, ProfileOp::Launch)).as_deref(), Some("signInRunning"));
        assert_eq!(code(ops.begin(&p, ProfileOp::Remove)).as_deref(), Some("signInRunning"));
        drop((sign_in, check));
        assert!(!ops.busy(&p));
        let remove = ops.begin(&p, ProfileOp::Remove).unwrap();
        for op in [ProfileOp::Launch, ProfileOp::Check, ProfileOp::SignIn, ProfileOp::Logout] {
            assert_eq!(code(ops.begin(&p, op)).as_deref(), Some("profileOperationRunning"), "{op:?}");
        }
        // W4-06: a library command runs beside launches and checks, never beside a sign-in
        // (both can rewrite the account's login), a logout or a removal.
        drop(remove);
        let library = ops.begin(&p, ProfileOp::Library).unwrap();
        assert!(ops.begin(&p, ProfileOp::Launch).is_ok() && ops.begin(&p, ProfileOp::Check).is_ok());
        assert_eq!(code(ops.begin(&p, ProfileOp::SignIn)).as_deref(), Some("libraryRunning"));
        assert_eq!(code(ops.begin(&p, ProfileOp::Remove)).as_deref(), Some("profileOperationRunning"));
        drop(library);
        let sign_in = ops.begin(&p, ProfileOp::SignIn).unwrap();
        assert_eq!(code(ops.begin(&p, ProfileOp::Library)).as_deref(), Some("signInRunning"));
        drop(sign_in);
        let remove = ops.begin(&p, ProfileOp::Remove).unwrap();
        assert_eq!(code(ops.begin(&p, ProfileOp::Library)).as_deref(), Some("profileOperationRunning"));
        // Another profile is independent.
        assert!(ops.begin(&ProfileId::new("zz99yy88"), ProfileOp::Launch).is_ok());
        drop(remove);
        assert!(ops.begin(&p, ProfileOp::Launch).is_ok());
    }
}
