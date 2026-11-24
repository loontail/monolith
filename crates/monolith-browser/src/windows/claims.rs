//! One engine per data folder in this process.
//!
//! The runtime's exclusive folder access keeps other *processes* out for as long as the browser
//! process lives. Inside one process it does the opposite: a second environment on the same
//! folder with the same arguments is handed the first one's browser process (with other
//! arguments it fails). An identity's folder must have one owner, so each engine claims the
//! folder before it makes an environment, and the claim ends with the browser process itself:
//! not when its tabs close, its job is closed or its engine is told to stop.
//!
//! The app has one engine; this keeps the rule where a second one would be a mistake.

use std::collections::BTreeMap;
use std::path::Path;
use std::sync::{Arc, Mutex, Weak};

use super::process::Watch;
use super::{Shared, lock};

struct Claim {
    engine: Weak<Shared>,
    /// The folder's browser process, once there is one.
    browser: Option<Watch>,
}

impl Claim {
    /// Someone owns the folder: its browser process runs or, before there is one, its engine
    /// is there to start it.
    fn holds(&self) -> bool {
        self.browser.as_ref().map_or(self.engine.strong_count() > 0, Watch::is_running)
    }
}

static CLAIMS: Mutex<BTreeMap<String, Claim>> = Mutex::new(BTreeMap::new());

fn key(dir: &Path) -> String {
    let dir = std::path::absolute(dir).unwrap_or_else(|_| dir.to_path_buf());
    dir.to_string_lossy().trim_end_matches('\\').to_lowercase()
}

/// Claims `dir` for `engine`; `false` while another engine's browser process may run on it.
pub fn take(dir: &Path, engine: &Arc<Shared>) -> bool {
    let mine = Arc::downgrade(engine);
    let mut all = lock(&CLAIMS);
    // Claims of engines that are gone, with processes that are gone.
    all.retain(|_, c| c.holds());
    match all.get(&key(dir)) {
        Some(claim) => claim.engine.ptr_eq(&mine),
        None => {
            all.insert(key(dir), Claim { engine: mine, browser: None });
            true
        }
    }
}

/// The folder's browser process: the claim lasts as long as it runs.
pub fn runs(dir: &Path, engine: &Arc<Shared>, pid: u32) {
    let mine = Arc::downgrade(engine);
    if let Some(claim) = lock(&CLAIMS).get_mut(&key(dir)).filter(|c| c.engine.ptr_eq(&mine)) {
        claim.browser = Watch::of(pid).or(claim.browser.take());
    }
}

/// Nothing was started on the folder after all.
pub fn give_up(dir: &Path, engine: &Arc<Shared>) {
    let mine = Arc::downgrade(engine);
    let mut all = lock(&CLAIMS);
    let unused = |c: &Claim| c.engine.ptr_eq(&mine) && !c.browser.as_ref().is_some_and(Watch::is_running);
    if all.get(&key(dir)).is_some_and(unused) {
        all.remove(&key(dir));
    }
}
