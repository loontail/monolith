//! Browser identities (D4; docs/design/browser.md "Identities"): one per Dardanus account,
//! one clean, and one for local pages. Each has its own data folder
//! `<DARDANUS_HOME>\browser\<folder>\` (brief §9.6), its own WebView2 environment and so its
//! own browser processes: no page, cookie or DevTools target is shared between two of them.
//!
//! This module is the data model only; choosing an identity in the UI is W4-08b.

use dardanus_core::ProfileId;
use serde::{Deserialize, Serialize};

/// Who a tab browses as.
#[derive(Clone, Debug, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(tag = "kind", content = "id", rename_all = "camelCase")]
pub enum Identity {
    /// The identity of a Dardanus account: a normal profile. Its data goes when Dardanus
    /// closes unless the user chose to keep it ([`IdentityPrefs::keep_data`]).
    Account(ProfileId),
    /// No account: InPrivate, never kept.
    Clean,
    /// Local HTML opened from a chat or the Files view: InPrivate and offline, never kept.
    /// Never offered as a choice, so a local page sees no account's cookies.
    LocalPages,
}

const ACCOUNT_PREFIX: &str = "acct-";
const CLEAN: &str = "clean";
const LOCAL: &str = "local";

impl Identity {
    /// The folder name under `<DARDANUS_HOME>\browser\`; `None` when the account id is not
    /// safe as a folder name.
    pub fn folder(&self) -> Option<String> {
        match self {
            Identity::Account(id) if id.is_valid() => Some(format!("{ACCOUNT_PREFIX}{id}")),
            Identity::Account(_) => None,
            Identity::Clean => Some(CLEAN.to_string()),
            Identity::LocalPages => Some(LOCAL.to_string()),
        }
    }

    /// The identity a folder name stands for (the start and exit sweeps).
    pub fn from_folder(name: &str) -> Option<Identity> {
        match name {
            CLEAN => Some(Identity::Clean),
            LOCAL => Some(Identity::LocalPages),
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
        }
    }

    /// Whether the user may pick it (local pages are opened by the app only).
    pub fn is_choosable(&self) -> bool {
        !matches!(self, Identity::LocalPages)
    }

    pub fn account(&self) -> Option<&ProfileId> {
        match self {
            Identity::Account(id) => Some(id),
            Identity::Clean | Identity::LocalPages => None,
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
#[serde(rename_all = "camelCase")]
pub struct IdentityPrefs {
    /// "Keep cookies after Dardanus closes": off by default (D4). Ignored for the InPrivate
    /// identities.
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

    fn account(id: &str) -> Identity {
        Identity::Account(ProfileId::new(id))
    }

    #[test]
    fn every_identity_has_its_own_folder_and_back() {
        let all = [account("ab12cd34"), account("default"), account("ab12cd35"), Identity::Clean, Identity::LocalPages];
        let folders: Vec<String> = all.iter().map(|i| i.folder().unwrap()).collect();
        assert_eq!(folders, ["acct-ab12cd34", "acct-default", "acct-ab12cd35", "clean", "local"]);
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
        for bad in ["", "acct-", "acct-..", "acct-A", "wv2", "EBWebView", "clean ", "Clean", "import-tmp"] {
            assert_eq!(Identity::from_folder(bad), None, "{bad:?}");
        }
    }

    #[test]
    fn only_accounts_keep_data_and_only_when_chosen() {
        let keep = IdentityPrefs { keep_data: true };
        assert!(!IdentityPrefs::default().keep_data, "off by default (D4)");
        assert!(keep.keeps(&account("ab12cd34")));
        assert!(!IdentityPrefs::default().keeps(&account("ab12cd34")));
        assert!(!keep.keeps(&Identity::Clean));
        assert!(!keep.keeps(&Identity::LocalPages));
        assert!(Identity::Clean.in_private() && Identity::LocalPages.in_private());
        assert!(!account("ab12cd34").in_private());
        assert!(!Identity::LocalPages.is_choosable() && Identity::Clean.is_choosable());
    }

    #[test]
    fn the_wire_shape_is_tagged() {
        let v = serde_json::to_value(account("ab12cd34")).unwrap();
        assert_eq!(v, serde_json::json!({ "kind": "account", "id": "ab12cd34" }));
        assert_eq!(serde_json::to_value(Identity::Clean).unwrap(), serde_json::json!({ "kind": "clean" }));
        assert_eq!(serde_json::from_value::<Identity>(v).unwrap(), account("ab12cd34"));
    }
}
