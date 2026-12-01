//! Zoom, per site and identity ([`crate::zoom::ZoomBook`]), as WebKit's page zoom. Each document
//! gets its site's size when it is committed. WebKit zooms only when told (no pinch, no keys of
//! its own), so every size comes from the host.

use std::sync::Arc;

use url::Url;

use super::{Shared, from_engine, ui, update_tab, view_of};
use crate::approvals::SiteOrigin;
use crate::engine::{EngineError, EngineResult, NO_ZOOM, TabId, ZOOM};
use crate::identity::Identity;

/// The site a tab shows; a blank page is none.
fn site(id: TabId) -> Option<SiteOrigin> {
    let view = view_of(id).ok()?;
    // SAFETY: plain getters on the main thread.
    let address = unsafe { view.URL() }?.absoluteString()?.to_string();
    Url::parse(&from_engine(&address)).ok().as_ref().and_then(SiteOrigin::of)
}

/// The nearest size a page may have.
fn within(percent: u16) -> u16 {
    percent.clamp(*ZOOM.start(), *ZOOM.end())
}

fn identity_and_size(id: TabId) -> Option<(Identity, u16)> {
    ui(|u| u.tabs.get(&id).map(|t| (t.info.identity.clone(), t.info.zoom)))
}

/// The user set the size of a tab's page. Returns what it is now.
pub fn set(shared: &Arc<Shared>, id: TabId, percent: u16) -> EngineResult<u16> {
    let percent = within(percent);
    let (identity, _) = identity_and_size(id).ok_or(EngineError::NoTab)?;
    apply(shared, id, percent);
    let Some(site_of_it) = site(id) else { return Ok(percent) };
    shared.config.zooms.set(&identity, &site_of_it, percent);
    // Its other pages that are open.
    let others: Vec<TabId> =
        ui(|u| u.tabs.iter().filter(|(o, t)| **o != id && t.info.identity == identity).map(|(o, _)| *o).collect());
    for other in others {
        if identity_and_size(other).is_some_and(|(_, size)| size != percent)
            && site(other).as_ref() == Some(&site_of_it)
        {
            apply(shared, other, percent);
        }
    }
    Ok(percent)
}

/// A document was committed: it is shown as its site is.
pub fn document(shared: &Arc<Shared>, id: TabId) {
    let Some((identity, now)) = identity_and_size(id) else { return };
    let wanted = site(id).map_or(NO_ZOOM, |s| shared.config.zooms.of(&identity, &s));
    if wanted != now {
        apply(shared, id, wanted);
    }
}

fn apply(shared: &Arc<Shared>, id: TabId, percent: u16) {
    let Ok(view) = view_of(id) else { return };
    update_tab(shared, id, |info| info.zoom = percent);
    // SAFETY: a plain setter on the main thread.
    unsafe { view.setPageZoom(f64::from(percent) / 100.0) };
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sizes_stay_within_what_a_page_may_have() {
        assert_eq!((within(0), within(25), within(110), within(500), within(u16::MAX)), (25, 25, 110, 500, 500));
    }
}
