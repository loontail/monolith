//! Zoom, per site and identity ([`crate::zoom::ZoomBook`]). A size the host sets stays with the tab
//! through every navigation; one the user makes with the wheel ends with the page, so the host sets
//! that one too. Each document gets its site's size when it begins to load.

use std::sync::Arc;

use url::Url;
use webview2_com::Microsoft::Web::WebView2::Win32::{ICoreWebView2, ICoreWebView2Controller};

use super::com::{self, text};
use super::{Shared, ui, update_tab};
use crate::approvals::SiteOrigin;
use crate::engine::{EngineError, EngineResult, NO_ZOOM, TabId, ZOOM};
use crate::identity::Identity;

struct Zoomed {
    controller: ICoreWebView2Controller,
    core: ICoreWebView2,
    identity: Identity,
    /// What it is now.
    percent: u16,
}

fn zoomed(id: TabId) -> Option<Zoomed> {
    ui(|u| {
        let t = u.tabs.get(&id)?;
        Some(Zoomed {
            controller: t.controller.clone(),
            core: t.core.clone(),
            identity: t.info.identity.clone(),
            percent: t.info.zoom,
        })
    })
}

/// The site a tab shows; a blank page is none.
fn site(core: &ICoreWebView2) -> Option<SiteOrigin> {
    // SAFETY: reads an out-parameter on the UI thread.
    Url::parse(&text(|p| unsafe { core.Source(p) })).ok().as_ref().and_then(SiteOrigin::of)
}

/// The nearest size a page may have.
fn within(percent: u16) -> u16 {
    percent.clamp(*ZOOM.start(), *ZOOM.end())
}

/// A factor of the engine as a size.
fn percent_of(factor: f64) -> u16 {
    if factor.is_finite() { within((factor * 100.0).round().clamp(0.0, 10_000.0) as u16) } else { NO_ZOOM }
}

/// The user set the size of a tab's page. Returns what it is now.
pub fn set(shared: &Arc<Shared>, id: TabId, percent: u16) -> EngineResult<u16> {
    let percent = within(percent);
    let tab = zoomed(id).ok_or(EngineError::NoTab)?;
    apply(shared, id, &tab.controller, percent).map_err(|e| com::os(&e))?;
    let Some(site_of_it) = site(&tab.core) else { return Ok(percent) };
    shared.config.zooms.set(&tab.identity, &site_of_it, percent);
    // Its other pages that are open.
    let others: Vec<TabId> =
        ui(|u| u.tabs.iter().filter(|(o, t)| **o != id && t.info.identity == tab.identity).map(|(o, _)| *o).collect());
    for other in others {
        let Some(o) = zoomed(other).filter(|o| o.percent != percent && site(&o.core).as_ref() == Some(&site_of_it))
        else {
            continue;
        };
        if let Err(e) = apply(shared, other, &o.controller, percent) {
            tracing::debug!(tab = other.0, error = %e, "browser: a page keeps its size");
        }
    }
    Ok(percent)
}

/// A document begins to load: it is shown as its site is.
pub fn document(shared: &Arc<Shared>, id: TabId) {
    let Some(tab) = zoomed(id) else { return };
    let wanted = site(&tab.core).map_or(NO_ZOOM, |s| shared.config.zooms.of(&tab.identity, &s));
    if wanted != tab.percent
        && let Err(e) = apply(shared, id, &tab.controller, wanted)
    {
        tracing::debug!(tab = id.0, error = %e, "browser: a page has not its size");
    }
}

/// The user turned the wheel with Ctrl, or pinched.
pub fn by_hand(shared: &Arc<Shared>, id: TabId) {
    let Some(tab) = zoomed(id) else { return };
    let mut factor = 1.0f64;
    // SAFETY: reads an out-parameter on the UI thread.
    if unsafe { tab.controller.ZoomFactor(&mut factor) }.is_err() {
        return;
    }
    let percent = percent_of(factor);
    // What the host set comes back when the engine made it fit.
    if percent != tab.percent
        && let Err(e) = set(shared, id, percent)
    {
        tracing::debug!(tab = id.0, code = e.code(), "browser: a size is not kept");
    }
}

fn apply(
    shared: &Arc<Shared>,
    id: TabId,
    controller: &ICoreWebView2Controller,
    percent: u16,
) -> windows::core::Result<()> {
    let mut before = NO_ZOOM;
    // Said first: the engine may answer with an event at once.
    update_tab(shared, id, |info| before = std::mem::replace(&mut info.zoom, percent));
    // SAFETY: COM call on the UI thread.
    let set = unsafe { controller.SetZoomFactor(f64::from(percent) / 100.0) };
    set.inspect_err(|_| update_tab(shared, id, |info| info.zoom = before))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sizes_stay_within_what_a_page_may_have() {
        for (factor, percent) in [
            (1.0, 100),
            (1.1, 110),
            (0.333_333, 33),
            (0.1, 25),
            (9.0, 500),
            (-1.0, 25),
            (1e12, 500),
            (f64::NAN, 100),
            (f64::INFINITY, 100),
        ] {
            assert_eq!(percent_of(factor), percent, "{factor}");
        }
        assert_eq!((within(0), within(25), within(500), within(u16::MAX)), (25, 25, 500, 500));
    }
}
