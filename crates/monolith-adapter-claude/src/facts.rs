//! What the CLI says about an account besides its sign-in, for the account's page: its e-mail and
//! its organization's name, when it names them.
//!
//! Two of the CLI's own outputs name them: a chat's `initialize` response (`account.email`,
//! `account.organization`, the name; 2.1.331 sets both for a `claude.ai` login whose account
//! record it has) as soon as the chat's process starts, and `auth status` (`email`, `orgName`),
//! which every launch and every sign-in check runs. The facts of the account whose sign-in is the
//! pinned one stay in memory while the app runs ([`FactsMemory`]): a fact a later output names
//! replaces the kept one, one it does not name stays. They are never written anywhere, never
//! logged (`Debug` is redacted) and go only to the app's own window. Nothing else of the output is
//! kept, and it is read only through the CLI, never from an account file (hard constraint 2).

use std::collections::HashMap;
use std::fmt;
use std::sync::{Mutex, OnceLock, PoisonError};

use monolith_core::ProfileId;
use serde_json::Value;

use crate::auth::{AuthReport, account_email};
use crate::stream::hidden;

/// The longest organization name that is shown, in characters.
pub const MAX_ORGANIZATION_CHARS: usize = 120;

/// What one output of the CLI said about the account. Both are hostile text: they are shown only
/// when they are plain (no hidden or control character, no line break).
#[derive(Clone, Default, PartialEq, Eq)]
pub struct AccountFacts {
    pub email: Option<String>,
    pub organization: Option<String>,
}

impl fmt::Debug for AccountFacts {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("AccountFacts")
            .field("email", &self.email.as_ref().map(|_| "[redacted]"))
            .field("organization", &self.organization.as_ref().map(|_| "[redacted]"))
            .finish()
    }
}

/// Plain text of one line: nothing hidden, no control character.
fn plain(text: &str) -> bool {
    !text.chars().any(|c| hidden(c) || c.is_control())
}

impl AccountFacts {
    /// The facts of an `auth status` report.
    pub fn of(report: &AuthReport) -> AccountFacts {
        AccountFacts::shown(report.email.as_ref().map(|e| e.expose()), report.organization_name.as_deref())
    }

    /// The facts of an `initialize` response's `account` object: `email` and `organization`
    /// (the organization's name, not its id).
    pub fn of_account(account: &Value) -> AccountFacts {
        let email = account.get("email").and_then(Value::as_str).and_then(account_email);
        AccountFacts::shown(email.as_ref().map(|e| e.expose()), account.get("organization").and_then(Value::as_str))
    }

    /// An e-mail that is one plain word, and a plain organization name.
    fn shown(email: Option<&str>, organization: Option<&str>) -> AccountFacts {
        let email = email.filter(|e| plain(e) && !e.chars().any(char::is_whitespace)).map(str::to_string);
        let organization = organization
            .map(str::trim)
            .filter(|o| !o.is_empty() && plain(o) && o.chars().count() <= MAX_ORGANIZATION_CHARS)
            .map(str::to_string);
        AccountFacts { email, organization }
    }

    pub fn is_empty(&self) -> bool {
        self.email.is_none() && self.organization.is_none()
    }
}

type Tell = Box<dyn Fn(&ProfileId) + Send + Sync>;

/// Each account's facts of this run, and who is told when they change.
#[derive(Default)]
pub struct FactsMemory {
    facts: Mutex<HashMap<ProfileId, AccountFacts>>,
    tell: OnceLock<Tell>,
}

impl fmt::Debug for FactsMemory {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let known = self.facts.lock().unwrap_or_else(PoisonError::into_inner).len();
        f.debug_struct("FactsMemory").field("accounts", &known).finish()
    }
}

impl FactsMemory {
    pub fn get(&self, id: &ProfileId) -> Option<AccountFacts> {
        self.facts.lock().unwrap_or_else(PoisonError::into_inner).get(id).cloned()
    }

    /// Who is told of an account whose facts changed (the desktop's window); the first one stays.
    pub fn on_change(&self, tell: Tell) {
        let _ = self.tell.set(tell);
    }

    /// The facts an output of the account's own sign-in named: each one it names replaces the kept
    /// one, one it does not name stays (the account is the same, so what an earlier output said
    /// of it still holds). True when that changed what is kept.
    pub fn record(&self, id: &ProfileId, facts: AccountFacts) -> bool {
        let changed = {
            let mut all = self.facts.lock().unwrap_or_else(PoisonError::into_inner);
            let before = all.get(id).cloned().unwrap_or_default();
            let after = AccountFacts {
                email: facts.email.or_else(|| before.email.clone()),
                organization: facts.organization.or_else(|| before.organization.clone()),
            };
            let changed = after != before;
            if !after.is_empty() {
                all.insert(id.clone(), after);
            }
            changed
        };
        if changed {
            self.told(id);
        }
        changed
    }

    /// The account is signed out, signed in as someone else, or gone.
    pub fn forget(&self, id: &ProfileId) -> bool {
        let gone = self.facts.lock().unwrap_or_else(PoisonError::into_inner).remove(id).is_some();
        if gone {
            self.told(id);
        }
        gone
    }

    fn told(&self, id: &ProfileId) {
        if let Some(tell) = self.tell.get() {
            tell(id);
        }
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use std::sync::Arc;

    use serde_json::json;

    use super::*;
    use crate::auth::parse_auth_report;

    fn facts(json: &str) -> AccountFacts {
        AccountFacts::of(&parse_auth_report(json, Some(0)).unwrap())
    }

    #[test]
    fn the_email_and_the_organization_are_taken_only_when_plain() {
        let f = facts(r#"{"loggedIn":true,"email":"a@example.com","orgName":"Example Org"}"#);
        assert_eq!(f.email.as_deref(), Some("a@example.com"));
        assert_eq!(f.organization.as_deref(), Some("Example Org"));
        assert_eq!(facts(r#"{"loggedIn":true,"orgName":" Example "}"#).organization.as_deref(), Some("Example"));
        // An id is no name.
        assert!(facts(r#"{"loggedIn":true,"orgId":"o2"}"#).is_empty());
        for bad in ["a@exa\u{202e}mple.com", "a@example.com\nb", "a b@example.com", "a@exam\u{200b}ple.com"] {
            let json = serde_json::json!({ "loggedIn": true, "email": bad }).to_string();
            assert_eq!(facts(&json).email, None, "{bad:?}");
        }
        let long = "x".repeat(MAX_ORGANIZATION_CHARS + 1);
        for bad in ["", "  ", "Org\u{202e}", "Org\nX", long.as_str()] {
            let json = serde_json::json!({ "loggedIn": true, "orgName": bad }).to_string();
            assert_eq!(facts(&json).organization, None, "{bad:?}");
        }
    }

    /// 2.1.331's `initialize` response: `account {email?, organization?, subscriptionType?,
    /// tokenSource?, apiKeySource?, apiProvider}`, `organization` being the name.
    #[test]
    fn the_account_of_an_initialize_response_names_them_too() {
        let account = json!({ "email": "a@example.com", "organization": "Example Org", "subscriptionType": "Claude Max",
                              "apiProvider": "firstParty" });
        let f = AccountFacts::of_account(&account);
        assert_eq!((f.email.as_deref(), f.organization.as_deref()), (Some("a@example.com"), Some("Example Org")));
        // The recorded 2.1.331 shape names neither (a1-control:2).
        assert!(
            AccountFacts::of_account(&json!({ "subscriptionType": "Claude Max", "apiProvider": "firstParty" }))
                .is_empty()
        );
        let odd = json!({ "email": "nobody", "organization": { "name": "Example" } });
        assert!(AccountFacts::of_account(&odd).is_empty());
        let odd = json!({ "email": "a@exa\u{202e}mple.com", "organization": "Org\nX" });
        assert!(AccountFacts::of_account(&odd).is_empty());
    }

    #[test]
    fn nothing_of_them_is_printed() {
        let f = facts(r#"{"loggedIn":true,"email":"a@example.com","orgName":"Example Org"}"#);
        let printed = format!("{f:?}");
        assert!(!printed.contains("example") && !printed.contains("Example"), "{printed}");
        let memory = FactsMemory::default();
        memory.record(&ProfileId::new("ab12cd34"), f);
        let printed = format!("{memory:?}");
        assert!(!printed.contains("example") && !printed.contains("Example"), "{printed}");
    }

    #[test]
    fn the_memory_keeps_the_last_facts_and_forgets_them() {
        let memory = FactsMemory::default();
        let id = ProfileId::new("ab12cd34");
        let told = Arc::new(Mutex::new(Vec::<ProfileId>::new()));
        let seen = Arc::clone(&told);
        memory.on_change(Box::new(move |id| seen.lock().unwrap().push(id.clone())));
        assert_eq!(memory.get(&id), None);
        assert!(memory.record(&id, facts(r#"{"loggedIn":true,"email":"a@example.com"}"#)));
        assert_eq!(memory.get(&id).and_then(|f| f.email).as_deref(), Some("a@example.com"));
        assert!(memory.record(&id, facts(r#"{"loggedIn":true,"email":"b@example.com"}"#)));
        assert_eq!(memory.get(&id).and_then(|f| f.email).as_deref(), Some("b@example.com"));
        // An output that names neither leaves what is known; one that names only the organization
        // adds it.
        assert!(!memory.record(&id, facts(r#"{"loggedIn":true}"#)));
        assert!(memory.record(&id, facts(r#"{"loggedIn":true,"orgName":"Example"}"#)));
        let kept = memory.get(&id).unwrap();
        assert_eq!((kept.email.as_deref(), kept.organization.as_deref()), (Some("b@example.com"), Some("Example")));
        assert!(!memory.record(&id, kept), "the same facts again are no news");
        assert!(memory.forget(&id));
        assert!(!memory.forget(&id));
        assert_eq!(memory.get(&id), None);
        assert!(!memory.record(&id, AccountFacts::default()), "nothing known, nothing kept");
        assert_eq!(told.lock().unwrap().len(), 4, "told of each change, and only then");
    }
}
