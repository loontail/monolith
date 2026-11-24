//! Browser identities (D4; docs/design/browser.md "Identities"): one per Monolith account,
//! one clean, and one for local pages. Each has its own data folder
//! `<MONOLITH_HOME>\browser\<folder>\` (brief §9.6), its own WebView2 environment and so its
//! own browser processes: no page, cookie or DevTools target is shared between two of them.
//!
//! This module is the data model only; the UI that picks one is the desktop's.

use monolith_core::ProfileId;
use serde::{Deserialize, Serialize};

/// Who a tab browses as.
#[derive(Clone, Debug, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(tag = "kind", content = "id", rename_all = "camelCase")]
pub enum Identity {
    /// The identity of a Monolith account: a normal profile. Its data goes when Monolith
    /// closes unless the user chose to keep it ([`IdentityPrefs::keep_data`]).
    Account(ProfileId),
    /// No account: InPrivate, never kept.
    Clean,
    /// Local HTML opened from a chat or the Files view: InPrivate and offline, never kept.
    /// Never offered as a choice, so a local page sees no account's cookies.
    LocalPages,
    /// One local page the user let load from named web sites ("Load from the web"): InPrivate,
    /// never kept, never offered. A slot of its own ([`LOCAL_WEB_SLOTS`]), so its environment
    /// resolves that page's sites and nothing else.
    LocalWeb(u8),
}

const ACCOUNT_PREFIX: &str = "acct-";
const CLEAN: &str = "clean";
const LOCAL: &str = "local";
const LOCAL_WEB_PREFIX: &str = "local-web-";

/// The slots of [`Identity::LocalWeb`]: 1 to this (as many as there can be tabs).
pub const LOCAL_WEB_SLOTS: u8 = 12;

impl Identity {
    /// The folder name under `<MONOLITH_HOME>\browser\`; `None` when the account id is not
    /// safe as a folder name.
    pub fn folder(&self) -> Option<String> {
        match self {
            Identity::Account(id) if id.is_valid() => Some(format!("{ACCOUNT_PREFIX}{id}")),
            Identity::Account(_) => None,
            Identity::Clean => Some(CLEAN.to_string()),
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
            CLEAN => Some(Identity::Clean),
            LOCAL => Some(Identity::LocalPages),
            _ if name.starts_with(LOCAL_WEB_PREFIX) => {
                let slot: u8 = name.strip_prefix(LOCAL_WEB_PREFIX)?.parse().ok()?;
                // Only the spelling `folder` gives.
                let identity = Identity::LocalWeb(slot);
                (identity.folder().as_deref() == Some(name)).then_some(identity)
            }
            _ => {
                let id = ProfileId::new(name.strip_prefix(ACCOUNT_PREFIX)?);
                id.is_valid().then_some(Identity::Account(id))
            }
        }
    }

    /// The engine writes no browsing data to disk for this identity.
    pub fn in_private(&self) -> bool {
        !matches!(self, Identity::Account(_))
    }

    /// The profile name inside the identity's own environment. The folder already tells the
    /// identities apart; a fixed name keeps the account id out of it.
    pub fn profile_name(&self) -> &'static str {
        match self {
            Identity::Account(_) => "account",
            Identity::Clean => CLEAN,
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

    pub fn account(&self) -> Option<&ProfileId> {
        match self {
            Identity::Account(id) => Some(id),
            Identity::Clean | Identity::LocalPages | Identity::LocalWeb(_) => None,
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
    /// "Keep cookies after Monolith closes": off by default (D4). Ignored for the InPrivate
    /// identities.
    pub keep_data: bool,
    /// The one-time question about it was answered (D4).
    pub keep_asked: bool,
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

    fn account(id: &str) -> Identity {
        Identity::Account(ProfileId::new(id))
    }

    #[test]
    fn every_identity_has_its_own_folder_and_back() {
        let all = [
            account("ab12cd34"),
            account("default"),
            account("ab12cd35"),
            Identity::Clean,
            Identity::LocalPages,
            Identity::LocalWeb(1),
            Identity::LocalWeb(LOCAL_WEB_SLOTS),
        ];
        let folders: Vec<String> = all.iter().map(|i| i.folder().unwrap()).collect();
        assert_eq!(
            folders,
            ["acct-ab12cd34", "acct-default", "acct-ab12cd35", "clean", "local", "local-web-1", "local-web-12"]
        );
        for (identity, folder) in all.iter().zip(&folders) {
            assert_eq!(Identity::from_folder(folder).as_ref(), Some(identity));
        }
        // An account called "clean" or "local" is not the clean or the local identity.
        assert_eq!(account("clean").folder().unwrap(), "acct-clean");
        assert_eq!(account("local").folder().unwrap(), "acct-local");
    }

    #[test]
    fn unsafe_account_ids_have_no_folder() {
        for bad in ["", "..", "a/b", r"a\b", "A", "a b", "-a", "c:", "nul.txt", &"a".repeat(33)] {
            assert_eq!(account(bad).folder(), None, "{bad:?}");
        }
        assert_eq!(Identity::LocalWeb(0).folder(), None);
        assert_eq!(Identity::LocalWeb(LOCAL_WEB_SLOTS + 1).folder(), None);
        for bad in [
            "",
            "acct-",
            "acct-..",
            "acct-A",
            "wv2",
            "EBWebView",
            "clean ",
            "Clean",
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
    fn only_accounts_keep_data_and_only_when_chosen() {
        let keep = IdentityPrefs { keep_data: true, keep_asked: true };
        assert!(!IdentityPrefs::default().keep_data, "off by default (D4)");
        // Stored before the question existed.
        let old: IdentityPrefs = serde_json::from_str(r#"{ "keepData": true }"#).unwrap();
        assert_eq!(old, IdentityPrefs { keep_data: true, keep_asked: false });
        assert!(keep.keeps(&account("ab12cd34")));
        assert!(!IdentityPrefs::default().keeps(&account("ab12cd34")));
        assert!(!keep.keeps(&Identity::Clean));
        assert!(!keep.keeps(&Identity::LocalPages) && !keep.keeps(&Identity::LocalWeb(1)));
        assert!(Identity::Clean.in_private() && Identity::LocalPages.in_private());
        assert!(Identity::LocalWeb(1).in_private() && !Identity::LocalWeb(1).is_choosable());
        assert!(!account("ab12cd34").in_private());
        assert!(!Identity::LocalPages.is_choosable() && Identity::Clean.is_choosable());
    }

    #[test]
    fn the_wire_shape_is_tagged() {
        let v = serde_json::to_value(account("ab12cd34")).unwrap();
        assert_eq!(v, serde_json::json!({ "kind": "account", "id": "ab12cd34" }));
        assert_eq!(serde_json::to_value(Identity::Clean).unwrap(), serde_json::json!({ "kind": "clean" }));
        assert_eq!(serde_json::from_value::<Identity>(v).unwrap(), account("ab12cd34"));
        let v = serde_json::to_value(Identity::LocalWeb(3)).unwrap();
        assert_eq!(v, serde_json::json!({ "kind": "localWeb", "id": 3 }));
    }
}
