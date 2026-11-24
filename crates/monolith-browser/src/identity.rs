//! Browser identities (docs/design/browser.md "Identities"): whose sign-ins a tab uses. One per
//! Git profile, Private, and those of local pages. Each has its own data folder
//! `<MONOLITH_HOME>\browser\<folder>\` (brief §9.6), its own WebView2 environment and so its
//! own browser processes: no page, cookie or DevTools target is shared between two of them.
//!
//! This module is the data model only; the UI that picks one is the desktop's, and which Git
//! profiles there are is asked by the host.

use monolith_core::GitProfileId;
use serde::{Deserialize, Serialize};

/// Who a tab browses as.
#[derive(Clone, Debug, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(tag = "kind", content = "id", rename_all = "camelCase")]
pub enum Identity {
    /// The identity of a Git profile: a normal profile. Its data goes when Monolith closes
    /// unless the user chose to keep it ([`IdentityPrefs::keep_data`]).
    Git(GitProfileId),
    /// No Git profile: InPrivate, one environment for all Private tabs, never kept.
    Private,
    /// Local HTML opened from a chat or the Files view: InPrivate and offline, never kept.
    /// Never offered as a choice, so a local page sees no profile's cookies.
    LocalPages,
    /// One local page the user let load from named web sites ("Load from the web"): InPrivate,
    /// never kept, never offered. A slot of its own ([`LOCAL_WEB_SLOTS`]), so its environment
    /// resolves that page's sites and nothing else.
    LocalWeb(u8),
}

const GIT_PREFIX: &str = "git-";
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
            Identity::Git(id) if id.is_valid() => Some(format!("{GIT_PREFIX}{id}")),
            Identity::Git(_) => None,
            Identity::Private => Some(PRIVATE.to_string()),
            Identity::LocalPages => Some(LOCAL.to_string()),
            Identity::LocalWeb(slot) if (1..=LOCAL_WEB_SLOTS).contains(slot) => {
                Some(format!("{LOCAL_WEB_PREFIX}{slot}"))
            }
            Identity::LocalWeb(_) => None,
        }
    }

    /// The identity a folder name stands for (the start and exit sweeps). Folders of earlier
    /// versions' identities stand for none ([`crate::data::legacy_account`]).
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
                let id = GitProfileId::new(name.strip_prefix(GIT_PREFIX)?);
                id.is_valid().then_some(Identity::Git(id))
            }
        }
    }

    /// The engine writes no browsing data to disk for this identity.
    pub fn in_private(&self) -> bool {
        !matches!(self, Identity::Git(_))
    }

    /// The profile name inside the identity's own environment. The folder already tells the
    /// identities apart; a fixed name keeps the profile's id out of it.
    pub fn profile_name(&self) -> &'static str {
        match self {
            // Historic: the runtime's folder is `WV2Profile_account`. Another name would leave
            // the sign-ins moved from an earlier version's identity behind in it.
            Identity::Git(_) => "account",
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

    /// The Git profile it belongs to.
    pub fn git(&self) -> Option<&GitProfileId> {
        match self {
            Identity::Git(id) => Some(id),
            Identity::Private | Identity::LocalPages | Identity::LocalWeb(_) => None,
        }
    }

    /// The name for logs and settings keys: the folder name.
    pub fn key(&self) -> String {
        self.folder().unwrap_or_else(|| "invalid".to_string())
    }
}

/// The user's choices for one identity.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase", default)]
pub struct IdentityPrefs {
    /// "Stay signed in": its data stays when Monolith closes. Off by default (D4). Ignored for
    /// the InPrivate identities.
    pub keep_data: bool,
}

impl IdentityPrefs {
    /// Whether the identity's browsing data survives the app.
    pub fn keeps(self, identity: &Identity) -> bool {
        self.keep_data && !identity.in_private()
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    fn profile(id: &str) -> Identity {
        Identity::Git(GitProfileId::new(id))
    }

    #[test]
    fn every_identity_has_its_own_folder_and_back() {
        let all = [
            profile("ab12cd34"),
            profile("g1"),
            profile("ab12cd35"),
            Identity::Private,
            Identity::LocalPages,
            Identity::LocalWeb(1),
            Identity::LocalWeb(LOCAL_WEB_SLOTS),
        ];
        let folders: Vec<String> = all.iter().map(|i| i.folder().unwrap()).collect();
        assert_eq!(
            folders,
            ["git-ab12cd34", "git-g1", "git-ab12cd35", "private", "local", "local-web-1", "local-web-12"]
        );
        for (identity, folder) in all.iter().zip(&folders) {
            assert_eq!(Identity::from_folder(folder).as_ref(), Some(identity));
        }
        // A profile called "private" or "local" is not the private or the local identity.
        assert_eq!(profile("private").folder().unwrap(), "git-private");
        assert_eq!(profile("local").folder().unwrap(), "git-local");
        assert_eq!(profile("ab12cd34").git().unwrap().as_str(), "ab12cd34");
        assert!(all[3..].iter().all(|i| i.git().is_none()));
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
            "git-",
            "git-..",
            "git-A",
            "Git-a",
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

    /// The identities of earlier versions (one per AI account, and "clean") are none of these:
    /// no folder of theirs opens, and none of these has such a folder.
    #[test]
    fn old_identities_are_not_identities() {
        for old in ["clean", "acct-ab12cd34", "acct-default", "acct-", "acct-git-x"] {
            assert_eq!(Identity::from_folder(old), None, "{old}");
        }
        for wire in [r#"{ "kind": "account", "id": "ab12cd34" }"#, r#"{ "kind": "clean" }"#] {
            assert!(serde_json::from_str::<Identity>(wire).is_err(), "{wire}");
        }
        for identity in [profile("ab12cd34"), profile("clean"), Identity::Private, Identity::LocalPages] {
            let folder = identity.folder().unwrap();
            assert!(!folder.starts_with("acct-") && folder != "clean", "{folder}");
        }
        // What is moved from one stays readable: the runtime's profile folder has its name.
        assert_eq!(profile("ab12cd34").profile_name(), "account");
    }

    #[test]
    fn only_profiles_keep_data_and_only_when_chosen() {
        let keep = IdentityPrefs { keep_data: true };
        assert!(!IdentityPrefs::default().keep_data, "off by default (D4)");
        // As earlier versions stored it, and an empty one.
        let old: IdentityPrefs = serde_json::from_str(r#"{ "keepData": true, "keepAsked": true }"#).unwrap();
        assert_eq!(old, keep);
        assert_eq!(serde_json::from_str::<IdentityPrefs>("{}").unwrap(), IdentityPrefs::default());
        assert_eq!(serde_json::to_value(keep).unwrap(), serde_json::json!({ "keepData": true }));
        assert!(keep.keeps(&profile("ab12cd34")));
        assert!(!IdentityPrefs::default().keeps(&profile("ab12cd34")));
        assert!(!keep.keeps(&Identity::Private));
        assert!(!keep.keeps(&Identity::LocalPages) && !keep.keeps(&Identity::LocalWeb(1)));
        assert!(Identity::Private.in_private() && Identity::LocalPages.in_private());
        assert!(Identity::LocalWeb(1).in_private() && !Identity::LocalWeb(1).is_choosable());
        assert!(!profile("ab12cd34").in_private());
        assert!(!Identity::LocalPages.is_choosable() && Identity::Private.is_choosable());
    }

    #[test]
    fn the_wire_shape_is_tagged() {
        let v = serde_json::to_value(profile("ab12cd34")).unwrap();
        assert_eq!(v, serde_json::json!({ "kind": "git", "id": "ab12cd34" }));
        assert_eq!(serde_json::to_value(Identity::Private).unwrap(), serde_json::json!({ "kind": "private" }));
        assert_eq!(serde_json::from_value::<Identity>(v).unwrap(), profile("ab12cd34"));
        let v = serde_json::to_value(Identity::LocalWeb(3)).unwrap();
        assert_eq!(v, serde_json::json!({ "kind": "localWeb", "id": 3 }));
    }
}
