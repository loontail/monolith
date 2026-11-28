//! What `claude auth status` says about an account besides its sign-in, for the account's page:
//! its e-mail and its organization's name, when the CLI reports them.
//!
//! The facts of the last check whose account is the pinned one stay in memory while the app runs
//! ([`FactsMemory`]): they are never written anywhere, never logged (`Debug` is redacted) and go
//! only to the app's own window. Nothing else of the output is kept, and it is read only through
//! the CLI's command, never from an account file (hard constraint 2).

use std::collections::HashMap;
use std::fmt;
use std::sync::{Mutex, PoisonError};

use monolith_core::ProfileId;

use crate::auth::AuthReport;
use crate::stream::hidden;

/// The longest organization name that is shown, in characters.
pub const MAX_ORGANIZATION_CHARS: usize = 120;

/// What one `auth status` run said about the account. Both are hostile text: they are shown only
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
    /// The facts of a report: an e-mail that is one plain word, and a plain organization name.
    pub fn of(report: &AuthReport) -> AccountFacts {
        let email = report
            .email
            .as_ref()
            .map(|e| e.expose().to_string())
            .filter(|e| plain(e) && !e.chars().any(char::is_whitespace));
        let organization = report
            .organization_name
            .as_deref()
            .map(str::trim)
            .filter(|o| !o.is_empty() && plain(o) && o.chars().count() <= MAX_ORGANIZATION_CHARS)
            .map(str::to_string);
        AccountFacts { email, organization }
    }

    pub fn is_empty(&self) -> bool {
        self.email.is_none() && self.organization.is_none()
    }
}

/// Each account's facts of this run.
#[derive(Debug, Default)]
pub struct FactsMemory {
    facts: Mutex<HashMap<ProfileId, AccountFacts>>,
}

impl FactsMemory {
    pub fn get(&self, id: &ProfileId) -> Option<AccountFacts> {
        self.facts.lock().unwrap_or_else(PoisonError::into_inner).get(id).cloned()
    }

    /// The facts of a check that saw the account's own sign-in; none are kept when it said none.
    pub fn record(&self, id: &ProfileId, facts: AccountFacts) {
        let mut all = self.facts.lock().unwrap_or_else(PoisonError::into_inner);
        if facts.is_empty() {
            all.remove(id);
        } else {
            all.insert(id.clone(), facts);
        }
    }

    /// The account is signed out, signed in as someone else, or gone.
    pub fn forget(&self, id: &ProfileId) {
        self.facts.lock().unwrap_or_else(PoisonError::into_inner).remove(id);
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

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
        let f = facts(
            r#"{"loggedIn":true,"account":{"emailAddress":"a@example.com"},"organization":{"id":"o1","name":" Example "}}"#,
        );
        assert_eq!((f.email.as_deref(), f.organization.as_deref()), (Some("a@example.com"), Some("Example")));
        assert_eq!(facts(r#"{"loggedIn":true,"organizationName":"Example"}"#).organization.as_deref(), Some("Example"));
        // An id is no name.
        assert!(facts(r#"{"loggedIn":true,"organization":"o1","organizationId":"o2"}"#).is_empty());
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

    #[test]
    fn nothing_of_them_is_printed() {
        let f = facts(r#"{"loggedIn":true,"email":"a@example.com","orgName":"Example Org"}"#);
        let printed = format!("{f:?}");
        assert!(!printed.contains("example") && !printed.contains("Example"), "{printed}");
    }

    #[test]
    fn the_memory_keeps_the_last_facts_and_forgets_them() {
        let memory = FactsMemory::default();
        let id = ProfileId::new("ab12cd34");
        assert_eq!(memory.get(&id), None);
        memory.record(&id, facts(r#"{"loggedIn":true,"email":"a@example.com"}"#));
        assert_eq!(memory.get(&id).and_then(|f| f.email).as_deref(), Some("a@example.com"));
        memory.record(&id, facts(r#"{"loggedIn":true,"email":"b@example.com"}"#));
        assert_eq!(memory.get(&id).and_then(|f| f.email).as_deref(), Some("b@example.com"));
        // A check that says nothing about them leaves none.
        memory.record(&id, facts(r#"{"loggedIn":true}"#));
        assert_eq!(memory.get(&id), None);
        memory.record(&id, facts(r#"{"loggedIn":true,"email":"a@example.com"}"#));
        memory.forget(&id);
        assert_eq!(memory.get(&id), None);
    }
}
