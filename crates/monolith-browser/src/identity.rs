//! Browser identities (docs/design/browser.md "Identities"): whose sign-ins a tab uses. One per
//! browser profile, Private, and those of local pages. Each has its own data folder
//! `<MONOLITH_HOME>\browser\<folder>\` (brief §9.6), its own WebView2 environment and so its
//! own browser processes: no page, cookie or DevTools target is shared between two of them.
//!
//! This module is the data model only; which browser profiles there are, whether one stays signed
//! in, and the UI that picks one are the desktop's.

use monolith_core::BrowserProfileId;
use serde::{Deserialize, Serialize};

/// Who a tab browses as.
#[derive(Clone, Debug, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(tag = "kind", content = "id", rename_all = "camelCase")]
pub enum Identity {
    /// A browser profile. Its data goes when Monolith closes unless the user chose that it stays
    /// signed in.
    Profile(BrowserProfileId),
    /// No profile: InPrivate, one environment for all Private tabs, never kept.
    Private,
    /// Local HTML opened from a chat or the Files view: InPrivate and offline, never kept.
    /// Never offered as a choice, so a local page sees no profile's cookies.
    LocalPages,
    /// One local page the user let load from named web sites ("Load from the web"): InPrivate,
    /// never kept, never offered. A slot of its own ([`LOCAL_WEB_SLOTS`]), so its environment
    /// resolves that page's sites and nothing else.
    LocalWeb(u8),
}

const PROFILE_PREFIX: &str = "profile-";
const PRIVATE: &str = "private";
const LOCAL: &str = "local";
const LOCAL_WEB_PREFIX: &str = "local-web-";

/// The slots of [`Identity::LocalWeb`]: 1 to this (as many as there can be tabs).
pub const LOCAL_WEB_SLOTS: u8 = 12;

impl Identity {
    /// The folder name under `<MONOLITH_HOME>\browser\`; `None` when the profile's id is not
    /// safe as a folder name.
    pub fn folder(&self) -> Option<String> {
        match self {
            Identity::Profile(id) if id.is_valid() => Some(format!("{PROFILE_PREFIX}{id}")),
            Identity::Profile(_) => None,
            Identity::Private => Some(PRIVATE.to_string()),
            Identity::LocalPages => Some(LOCAL.to_string()),
            Identity::LocalWeb(slot) if (1..=LOCAL_WEB_SLOTS).contains(slot) => {
                Some(format!("{LOCAL_WEB_PREFIX}{slot}"))
            }
            Identity::LocalWeb(_) => None,
        }
    }

    /// The identity a folder name stands for (the start and exit sweeps).
    pub fn from_folder(name: &str) -> Option<Identity> {
        match name {
            PRIVATE => Some(Identity::Private),
            LOCAL => Some(Identity::LocalPages),
            _ if name.starts_with(LOCAL_WEB_PREFIX) => {
                let slot: u8 = name.strip_prefix(LOCAL_WEB_PREFIX)?.parse().ok()?;
                // Only the spelling `folder` gives.
                let identity = Identity::LocalWeb(slot);
                (identity.folder().as_deref() == Some(name)).then_some(identity)
            }
            _ => {
                let id = BrowserProfileId::new(name.strip_prefix(PROFILE_PREFIX)?);
                id.is_valid().then_some(Identity::Profile(id))
            }
        }
    }

    /// The engine writes no browsing data to disk for this identity.
    pub fn in_private(&self) -> bool {
        !matches!(self, Identity::Profile(_))
    }

    /// The profile name inside the identity's own environment. The folder already tells the
    /// identities apart; a fixed name keeps the profile's id out of it.
    pub fn profile_name(&self) -> &'static str {
        match self {
            Identity::Profile(_) => "profile",
            Identity::Private => PRIVATE,
            Identity::LocalPages => LOCAL,
            Identity::LocalWeb(_) => "local-web",
        }
    }

    /// Whether the user may pick it (local pages are opened by the app only).
    pub fn is_choosable(&self) -> bool {
        !self.is_local()
    }

    /// An identity for local pages.
    pub fn is_local(&self) -> bool {
        matches!(self, Identity::LocalPages | Identity::LocalWeb(_))
    }

    /// The browser profile it is.
    pub fn profile(&self) -> Option<&BrowserProfileId> {
        match self {
            Identity::Profile(id) => Some(id),
            Identity::Private | Identity::LocalPages | Identity::LocalWeb(_) => None,
        }
    }

    /// The name for logs and settings keys: the folder name.
    pub fn key(&self) -> String {
        self.folder().unwrap_or_else(|| "invalid".to_string())
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    fn profile(id: &str) -> Identity {
        Identity::Profile(BrowserProfileId::new(id))
    }

    #[test]
    fn every_identity_has_its_own_folder_and_back() {
        let all = [
            profile("ab12cd34"),
            profile("b1"),
            profile("ab12cd35"),
            Identity::Private,
            Identity::LocalPages,
            Identity::LocalWeb(1),
            Identity::LocalWeb(LOCAL_WEB_SLOTS),
        ];
        let folders: Vec<String> = all.iter().map(|i| i.folder().unwrap()).collect();
        assert_eq!(
            folders,
            ["profile-ab12cd34", "profile-b1", "profile-ab12cd35", "private", "local", "local-web-1", "local-web-12"]
        );
        for (identity, folder) in all.iter().zip(&folders) {
            assert_eq!(Identity::from_folder(folder).as_ref(), Some(identity));
        }
        // A profile called "private" or "local" is not the private or the local identity.
        assert_eq!(profile("private").folder().unwrap(), "profile-private");
        assert_eq!(profile("local").folder().unwrap(), "profile-local");
        assert_eq!(profile("ab12cd34").profile().unwrap().as_str(), "ab12cd34");
        assert!(all[3..].iter().all(|i| i.profile().is_none()));
    }

    #[test]
    fn unsafe_profile_ids_have_no_folder() {
        for bad in ["", "..", "a/b", r"a\b", "A", "a b", "-a", "c:", "nul.txt", &"a".repeat(33)] {
            assert_eq!(profile(bad).folder(), None, "{bad:?}");
        }
        assert_eq!(Identity::LocalWeb(0).folder(), None);
        assert_eq!(Identity::LocalWeb(LOCAL_WEB_SLOTS + 1).folder(), None);
        for bad in [
            "",
            "profile",
            "profile-",
            "profile-..",
            "profile-A",
            "Profile-a",
            "wv2",
            "EBWebView",
            "private ",
            "Private",
            "import-tmp",
            "local-web-",
            "local-web-0",
            "local-web-01",
            "local-web-13",
            "local-web-+1",
            "local-web-x",
        ] {
            assert_eq!(Identity::from_folder(bad), None, "{bad:?}");
        }
    }

    #[test]
    fn only_profiles_write_to_disk_and_local_pages_are_not_offered() {
        assert!(Identity::Private.in_private() && Identity::LocalPages.in_private());
        assert!(Identity::LocalWeb(1).in_private() && !Identity::LocalWeb(1).is_choosable());
        assert!(!profile("ab12cd34").in_private());
        assert!(!Identity::LocalPages.is_choosable() && Identity::Private.is_choosable());
    }

    #[test]
    fn the_wire_shape_is_tagged() {
        let v = serde_json::to_value(profile("ab12cd34")).unwrap();
        assert_eq!(v, serde_json::json!({ "kind": "profile", "id": "ab12cd34" }));
        assert_eq!(serde_json::to_value(Identity::Private).unwrap(), serde_json::json!({ "kind": "private" }));
        assert_eq!(serde_json::from_value::<Identity>(v).unwrap(), profile("ab12cd34"));
        let v = serde_json::to_value(Identity::LocalWeb(3)).unwrap();
        assert_eq!(v, serde_json::json!({ "kind": "localWeb", "id": 3 }));
    }
}
