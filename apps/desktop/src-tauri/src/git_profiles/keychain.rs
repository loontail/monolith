//! Monolith's own entries in the OS keychain: the tokens of its browser sign-in to Git hosts,
//! one entry per host row (`host:<id>`), and nothing else. A release build keeps them in the
//! system's store (`platform::keychain_*`: the login keychain on macOS, Credential Manager on
//! Windows); tests and debug builds in memory, so that neither reaches the real one.
//!
//! What an entry holds is a [`Secret`] from the moment it is read; it never reaches a log line,
//! an event, IPC or a file.

use std::collections::HashMap;
use std::io;
use std::sync::{Arc, Mutex};

use monolith_core::GitHostId;
use monolith_git::credential::Secret;

/// Where Monolith keeps its own entries.
pub(crate) trait Keychain: Send + Sync {
    /// What the entry holds; `None` when there is none.
    fn read(&self, name: &str) -> io::Result<Option<Secret>>;
    /// Keeps `value` in place of what the entry held.
    fn write(&self, name: &str, value: &Secret) -> io::Result<()>;
    /// `false` when there was none.
    fn delete(&self, name: &str) -> io::Result<bool>;
}

/// The name of a host's entry.
pub(crate) fn entry_of(host: &GitHostId) -> String {
    format!("host:{host}")
}

/// The keychain of this build: the system's in a release build, else memory.
pub(crate) fn for_this_build() -> Arc<dyn Keychain> {
    if cfg!(debug_assertions) { Arc::new(MemoryKeychain::default()) } else { Arc::new(SystemKeychain) }
}

/// The system's store.
pub(crate) struct SystemKeychain;

impl Keychain for SystemKeychain {
    fn read(&self, name: &str) -> io::Result<Option<Secret>> {
        let Some(bytes) = crate::platform::keychain_read(name)? else { return Ok(None) };
        match String::from_utf8(bytes) {
            Ok(text) => Ok(Some(Secret::from_typed(text))),
            Err(e) => {
                let mut bytes = e.into_bytes();
                bytes.iter_mut().for_each(|b| *b = 0);
                Ok(None)
            }
        }
    }

    fn write(&self, name: &str, value: &Secret) -> io::Result<()> {
        crate::platform::keychain_write(name, value.reveal().as_bytes())
    }

    fn delete(&self, name: &str) -> io::Result<bool> {
        crate::platform::keychain_delete(name)
    }
}

/// Entries in memory, for tests and debug builds: gone with the process.
#[derive(Default)]
pub(crate) struct MemoryKeychain {
    entries: Mutex<HashMap<String, Secret>>,
    /// Tests: every write fails.
    #[cfg(test)]
    pub refuse: std::sync::atomic::AtomicBool,
}

impl Keychain for MemoryKeychain {
    fn read(&self, name: &str) -> io::Result<Option<Secret>> {
        Ok(super::lock(&self.entries).get(name).map(Secret::duplicate))
    }

    fn write(&self, name: &str, value: &Secret) -> io::Result<()> {
        #[cfg(test)]
        if self.refuse.load(std::sync::atomic::Ordering::SeqCst) {
            return Err(io::Error::other("the keychain refused"));
        }
        super::lock(&self.entries).insert(name.to_string(), value.duplicate());
        Ok(())
    }

    fn delete(&self, name: &str) -> io::Result<bool> {
        Ok(super::lock(&self.entries).remove(name).is_some())
    }
}

#[cfg(test)]
impl MemoryKeychain {
    /// The names it holds.
    pub fn names(&self) -> Vec<String> {
        let mut names: Vec<String> = super::lock(&self.entries).keys().cloned().collect();
        names.sort();
        names
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn memory_keeps_reads_and_forgets() {
        let k = MemoryKeychain::default();
        let name = entry_of(&GitHostId::new("ab12"));
        assert_eq!(name, "host:ab12");
        assert!(k.read(&name).unwrap().is_none());
        k.write(&name, &Secret::from_typed("t1".into())).unwrap();
        k.write(&name, &Secret::from_typed("t2".into())).unwrap();
        assert_eq!(k.read(&name).unwrap().unwrap().reveal(), "t2");
        assert!(k.delete(&name).unwrap() && !k.delete(&name).unwrap());
        assert!(k.names().is_empty());
    }
}
