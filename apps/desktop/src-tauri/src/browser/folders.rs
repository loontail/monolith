//! Who uses an identity's folder now.
//!
//! A tab that opens, and what reads or writes a file of the identity, uses the folder together
//! with others. What ends its browser and then deletes, moves or replaces the folder has it alone
//! from before its checks to its last step. So a page never opens on a folder that is going, two
//! of these never meet (each deletes "until it is gone", and would take what the other has just
//! put there), and what is checked is still so when it is done.
//!
//! A folder that nobody uses costs nothing; another identity's is never waited for.

use std::collections::BTreeMap;
use std::sync::{Condvar, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use super::lock;

#[derive(Default)]
struct Use {
    together: usize,
    alone: bool,
}

type Uses = BTreeMap<String, Use>;

/// The folders in use, by name.
#[derive(Default)]
pub struct Folders {
    uses: Mutex<Uses>,
    freed: Condvar,
}

/// Uses a folder together with others, until dropped.
#[must_use]
pub struct Together<'a> {
    folders: &'a Folders,
    name: String,
}

/// Has folders alone, until dropped.
#[must_use]
pub struct Alone<'a> {
    folders: &'a Folders,
    names: Vec<String>,
}

impl Folders {
    /// Waits for whoever has the folder alone, or waits to.
    pub fn together(&self, name: &str) -> Together<'_> {
        let mut uses = lock(&self.uses);
        while uses.get(name).is_some_and(|u| u.alone) {
            uses = self.freed.wait(uses).unwrap_or_else(PoisonError::into_inner);
        }
        uses.entry(name.to_string()).or_default().together += 1;
        Together { folders: self, name: name.to_string() }
    }

    /// Waits for everyone who uses one of the folders; who comes later waits for this one.
    pub fn alone(&self, names: &[&str]) -> Alone<'_> {
        loop {
            // Without a deadline it is only a matter of time.
            if let Some(alone) = self.claim(names, None) {
                return alone;
            }
        }
    }

    /// The same, unless it takes longer than `within`.
    pub fn alone_within(&self, names: &[&str], within: Duration) -> Option<Alone<'_>> {
        self.claim(names, Some(Instant::now() + within))
    }

    fn claim(&self, names: &[&str], until: Option<Instant>) -> Option<Alone<'_>> {
        let mut uses = lock(&self.uses);
        // All at once, so that no two wait for what the other has.
        while names.iter().any(|n| uses.get(*n).is_some_and(|u| u.alone)) {
            uses = self.wait(uses, until)?;
        }
        for name in names {
            uses.entry((*name).to_string()).or_default().alone = true;
        }
        let mine = Alone { folders: self, names: names.iter().map(ToString::to_string).collect() };
        while names.iter().any(|n| uses.get(*n).is_some_and(|u| u.together > 0)) {
            uses = self.wait(uses, until)?;
        }
        drop(uses);
        Some(mine)
    }

    /// `None`: the time is over.
    fn wait<'a>(&self, uses: MutexGuard<'a, Uses>, until: Option<Instant>) -> Option<MutexGuard<'a, Uses>> {
        let Some(until) = until else {
            return Some(self.freed.wait(uses).unwrap_or_else(PoisonError::into_inner));
        };
        let left = until.saturating_duration_since(Instant::now());
        if left.is_zero() {
            return None;
        }
        Some(self.freed.wait_timeout(uses, left).unwrap_or_else(PoisonError::into_inner).0)
    }

    fn free(&self, name: &str, change: impl FnOnce(&mut Use)) {
        let mut uses = lock(&self.uses);
        if let Some(used) = uses.get_mut(name) {
            change(used);
            if used.together == 0 && !used.alone {
                uses.remove(name);
            }
        }
        drop(uses);
        self.freed.notify_all();
    }

    /// Someone has the folder alone, or waits to.
    #[cfg(test)]
    pub fn is_claimed(&self, name: &str) -> bool {
        lock(&self.uses).get(name).is_some_and(|u| u.alone)
    }
}

impl Drop for Together<'_> {
    fn drop(&mut self) {
        self.folders.free(&self.name, |u| u.together -= 1);
    }
}

impl Drop for Alone<'_> {
    fn drop(&mut self) {
        for name in &self.names {
            self.folders.free(name, |u| u.alone = false);
        }
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;
    use std::sync::atomic::{AtomicUsize, Ordering};

    use super::*;

    const SOON: Duration = Duration::from_millis(60);

    #[test]
    fn many_use_a_folder_together_and_one_alone() {
        let folders = Folders::default();
        let (a, b) = (folders.together("git-a"), folders.together("git-a"));
        // Not while it is used; another folder is never waited for.
        assert!(folders.alone_within(&["git-a"], SOON).is_none());
        assert!(!folders.is_claimed("git-a"), "given up whole");
        drop(folders.alone(&["git-b", "acct-a"]));
        drop(a);
        assert!(folders.alone_within(&["git-b", "git-a"], SOON).is_none());
        assert!(!folders.is_claimed("git-b"));
        drop(b);
        let alone = folders.alone(&["git-b", "git-a"]);
        assert!(folders.is_claimed("git-a") && folders.is_claimed("git-b"));
        assert!(folders.alone_within(&["git-a"], Duration::ZERO).is_none());
        assert!(folders.alone_within(&["git-a", "acct-a"], SOON).is_none());
        drop(alone);
        assert!(lock(&folders.uses).is_empty(), "nothing is left");
    }

    /// Who has it alone has it alone: everyone else waits, in whatever order they come, and all
    /// get their turn (two that name the same folders in another order, too).
    #[test]
    fn whoever_comes_waits_and_gets_its_turn() {
        let folders = Arc::new(Folders::default());
        let inside = Arc::new(AtomicUsize::new(0));
        let mut threads = Vec::new();
        for n in 0..12 {
            let (folders, inside) = (Arc::clone(&folders), Arc::clone(&inside));
            threads.push(std::thread::spawn(move || {
                for _ in 0..40 {
                    let names: [&str; 2] = if n % 2 == 0 { ["git-a", "git-b"] } else { ["git-b", "git-a"] };
                    if n < 6 {
                        let _alone = folders.alone(&names);
                        assert_eq!(inside.fetch_add(100, Ordering::SeqCst), 0, "someone else is there");
                        std::thread::yield_now();
                        inside.fetch_sub(100, Ordering::SeqCst);
                    } else {
                        let _together = folders.together(names[0]);
                        assert!(inside.fetch_add(1, Ordering::SeqCst) < 100, "someone has it alone");
                        std::thread::yield_now();
                        inside.fetch_sub(1, Ordering::SeqCst);
                    }
                }
            }));
        }
        for thread in threads {
            thread.join().unwrap();
        }
        assert!(lock(&folders.uses).is_empty());
    }

    /// One that waits to have a folder alone is not passed by who comes later.
    #[test]
    fn who_comes_later_does_not_pass() {
        let folders = Arc::new(Folders::default());
        let first = folders.together("git-a");
        let order = Arc::new(Mutex::new(Vec::new()));
        let spawn = |name: &'static str, alone: bool| {
            let (folders, order) = (Arc::clone(&folders), Arc::clone(&order));
            std::thread::spawn(move || {
                if alone {
                    let _used = folders.alone(&["git-a"]);
                    lock(&order).push(name);
                } else {
                    let _used = folders.together("git-a");
                    lock(&order).push(name);
                }
            })
        };
        let alone = spawn("alone", true);
        while !folders.is_claimed("git-a") {
            std::thread::yield_now();
        }
        let late = spawn("late", false);
        std::thread::sleep(SOON);
        assert!(lock(&order).is_empty());
        drop(first);
        alone.join().unwrap();
        late.join().unwrap();
        assert_eq!(*lock(&order), ["alone", "late"]);
    }
}
