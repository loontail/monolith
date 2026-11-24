//! The engine of platforms without an implementation (ADR 0019: refuse, never approximate).
//! Every capability is off and every call that would do something refuses with
//! [`EngineError::Unsupported`].

use std::collections::BTreeSet;
use std::time::Duration;

use url::Url;

use crate::engine::{
    BrowserEngine, EngineCapabilities, EngineError, EngineResult, HistoryAction, OpenTab, PixelRect, TabId, TabInfo,
};
use crate::grant::EnvironmentCleared;
use crate::identity::Identity;

#[derive(Debug, Default)]
pub struct UnsupportedEngine;

impl BrowserEngine for UnsupportedEngine {
    fn capabilities(&self) -> EngineCapabilities {
        EngineCapabilities::default()
    }

    fn open_tab(&self, cleared: EnvironmentCleared, _tab: OpenTab) -> EngineResult<TabInfo> {
        cleared.spend();
        Err(EngineError::Unsupported)
    }

    fn close_tab(&self, _tab: TabId) -> EngineResult<()> {
        Err(EngineError::Unsupported)
    }

    fn tabs(&self) -> EngineResult<Vec<TabInfo>> {
        Err(EngineError::Unsupported)
    }

    fn navigate(&self, _tab: TabId, _url: &Url) -> EngineResult<()> {
        Err(EngineError::Unsupported)
    }

    fn history(&self, _tab: TabId, _action: HistoryAction) -> EngineResult<()> {
        Err(EngineError::Unsupported)
    }

    fn place(&self, _rect: Option<PixelRect>, _active: Option<TabId>) -> EngineResult<()> {
        Err(EngineError::Unsupported)
    }

    fn window_moved(&self) {}

    fn window_minimized(&self, _minimized: bool) {}

    fn focus(&self, _tab: TabId) -> EngineResult<()> {
        Err(EngineError::Unsupported)
    }

    fn suspend(&self, _tab: TabId, _suspended: bool) -> EngineResult<()> {
        Err(EngineError::Unsupported)
    }

    fn capture(&self, _tab: TabId) -> EngineResult<Vec<u8>> {
        Err(EngineError::Unsupported)
    }

    fn stop_identity(&self, _identity: &Identity, _grace: Duration) -> EngineResult<()> {
        Err(EngineError::Unsupported)
    }

    fn started(&self) -> BTreeSet<Identity> {
        BTreeSet::new()
    }

    fn shutdown(&self, _grace_for: &dyn Fn(&Identity) -> Duration) {}
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;
    use crate::engine::TabContent;
    use crate::grant::GuardProof;

    struct Proof;
    impl GuardProof for Proof {}

    #[test]
    fn everything_refuses() {
        let e = UnsupportedEngine;
        assert_eq!(e.capabilities(), EngineCapabilities::default());
        let open = OpenTab {
            identity: Identity::Clean,
            content: TabContent::Page(Url::parse("about:blank").unwrap()),
            smart_screen: false,
        };
        assert_eq!(e.open_tab(EnvironmentCleared::new(Proof), open).unwrap_err(), EngineError::Unsupported);
        assert_eq!(e.tabs().unwrap_err(), EngineError::Unsupported);
        assert_eq!(e.place(None, None).unwrap_err(), EngineError::Unsupported);
        assert_eq!(e.capture(TabId(1)).unwrap_err(), EngineError::Unsupported);
        assert_eq!(e.history(TabId(1), HistoryAction::Stop).unwrap_err(), EngineError::Unsupported);
        assert!(e.started().is_empty());
    }
}
