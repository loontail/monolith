//! The engine of platforms without an implementation (ADR 0019: refuse, never approximate).
//! Every capability is off and every call that would do something refuses with
//! [`EngineError::Unsupported`].

use std::path::PathBuf;
use std::time::Duration;

use url::Url;

use crate::engine::{
    BrowserEngine, Chord, ColorScheme, EngineCapabilities, EngineChoices, EngineError, EngineResult, FindRequest,
    HistoryAction, OpenTab, PixelHole, PixelRect, TabId, TabInfo,
};
use crate::grant::{BrowserClick, EnvironmentCleared};
use crate::identity::Identity;
use crate::prompts::{Answer, DownloadInfo, Prompt, PromptId};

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

    fn place(&self, _rect: Option<PixelRect>, _active: Option<TabId>, _holes: &[PixelHole]) -> EngineResult<()> {
        Err(EngineError::Unsupported)
    }

    fn window_moved(&self) {}

    fn window_minimized(&self, _minimized: bool) {}

    fn focus(&self, _tab: TabId) -> EngineResult<()> {
        Err(EngineError::Unsupported)
    }

    /// No page can have a key here.
    fn set_chords(&self, _chords: Vec<Chord>) {}

    fn find(&self, _tab: TabId, _request: FindRequest) -> EngineResult<()> {
        Err(EngineError::Unsupported)
    }

    fn zoom(&self, _tab: TabId, _percent: u16) -> EngineResult<u16> {
        Err(EngineError::Unsupported)
    }

    /// No page is shown here.
    fn set_color_scheme(&self, _scheme: ColorScheme) {}

    fn suspend(&self, _tab: TabId, _suspended: bool) -> EngineResult<()> {
        Err(EngineError::Unsupported)
    }

    fn answer(&self, _click: &BrowserClick, _tab: TabId, _prompt: PromptId, _answer: Answer) -> EngineResult<()> {
        Err(EngineError::Unsupported)
    }

    fn prompts(&self) -> EngineResult<Vec<Prompt>> {
        Err(EngineError::Unsupported)
    }

    fn downloads(&self) -> EngineResult<Vec<DownloadInfo>> {
        Err(EngineError::Unsupported)
    }

    fn cancel_download(&self, _download: PromptId) -> EngineResult<()> {
        Err(EngineError::Unsupported)
    }

    fn download_path(&self, _download: PromptId) -> EngineResult<PathBuf> {
        Err(EngineError::Unsupported)
    }

    fn open_dev_tools(&self, _tab: TabId) -> EngineResult<()> {
        Err(EngineError::Unsupported)
    }

    fn capture(&self, _tab: TabId) -> EngineResult<Vec<u8>> {
        Err(EngineError::Unsupported)
    }

    fn set_choices(&self, _choices: EngineChoices) -> EngineResult<()> {
        Err(EngineError::Unsupported)
    }

    fn runs_with_other(&self, _choices: EngineChoices) -> bool {
        false
    }

    fn stop_identity(&self, _identity: &Identity, _grace: Duration) -> EngineResult<()> {
        Err(EngineError::Unsupported)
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
            identity: Identity::Private,
            content: TabContent::Page(Url::parse("about:blank").unwrap()),
            choices: EngineChoices::default(),
        };
        assert_eq!(e.open_tab(EnvironmentCleared::new(Proof), open).unwrap_err(), EngineError::Unsupported);
        assert_eq!(e.tabs().unwrap_err(), EngineError::Unsupported);
        assert_eq!(e.place(None, None, &[]).unwrap_err(), EngineError::Unsupported);
        assert_eq!(e.find(TabId(1), FindRequest::Next).unwrap_err(), EngineError::Unsupported);
        assert_eq!(e.zoom(TabId(1), 110).unwrap_err(), EngineError::Unsupported);
        assert_eq!(e.capture(TabId(1)).unwrap_err(), EngineError::Unsupported);
        assert_eq!(
            e.answer(&BrowserClick::clicked("test"), TabId(1), PromptId(1), Answer::Refuse).unwrap_err(),
            EngineError::Unsupported
        );
        assert_eq!(e.prompts().unwrap_err(), EngineError::Unsupported);
        assert_eq!(e.open_dev_tools(TabId(1)).unwrap_err(), EngineError::Unsupported);
        assert_eq!(e.history(TabId(1), HistoryAction::Stop).unwrap_err(), EngineError::Unsupported);
        assert_eq!(e.set_choices(EngineChoices::default()).unwrap_err(), EngineError::Unsupported);
        assert!(!e.runs_with_other(EngineChoices::default()), "nothing runs");
    }
}
