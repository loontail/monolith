//! Identity pins.
//!
//! A pin records what a profile's login looked like when the user signed in: the
//! `authMethod`, the reported configuration folder, the organization id and a salted
//! SHA-256 of the account e-mail, when `claude auth status` reports them. The raw e-mail
//! is never stored: the pin has its hash (the account's page shows it from memory,
//! [`crate::facts`]). "The same account" means the
//! same organization id and the same e-mail hash; when either is missing,
//! two profiles cannot be compared.
//!
//! Before every launch [`check_pin`] compares the fresh `auth status` with the pin, after
//! [`crate::auth::check_identity`] has checked the method and the folder.

use std::fmt;

use monolith_core::{AuthStatus, IdentityPin, Timestamp};
use sha2::{Digest, Sha256};

use crate::auth::AuthReport;
use crate::facts::AccountFacts;

/// Lowercase hex of SHA-256(`salt` ":" `email` trimmed and lowercased). The salt is a
/// per-installation random value the caller keeps (the desktop stores it in its settings).
pub fn email_hash(salt: &str, email: &str) -> String {
    let mut h = Sha256::new();
    h.update(salt.as_bytes());
    h.update(b":");
    h.update(email.trim().to_lowercase().as_bytes());
    let digest = h.finalize();
    let mut out = String::with_capacity(64);
    for b in digest.iter() {
        out.push(char::from(b"0123456789abcdef"[usize::from(b >> 4)]));
        out.push(char::from(b"0123456789abcdef"[usize::from(b & 0x0f)]));
    }
    out
}

/// What one `auth status` run showed, with the e-mail already hashed.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ObservedIdentity {
    pub status: AuthStatus,
    pub email_hash: Option<String>,
}

impl ObservedIdentity {
    /// Hashes the report's e-mail (if any) with `salt` and drops the raw value.
    pub fn from_report(report: AuthReport, salt: &str) -> ObservedIdentity {
        ObservedIdentity::with_facts(report, salt).0
    }

    /// [`ObservedIdentity::from_report`], and what the report says of the account to show it.
    pub fn with_facts(report: AuthReport, salt: &str) -> (ObservedIdentity, AccountFacts) {
        let facts = AccountFacts::of(&report);
        let email_hash = report.email.as_ref().map(|e| email_hash(salt, e.expose()));
        (ObservedIdentity { status: report.status, email_hash }, facts)
    }

    /// A new pin from this observation. Call only after the identity check passed.
    pub fn pin(&self, now: Timestamp) -> IdentityPin {
        IdentityPin {
            auth_method: self.status.method.clone().unwrap_or_default(),
            config_directory: self.status.config_directory.clone().unwrap_or_default(),
            organization_id: self.status.organization.clone(),
            email_hash: self.email_hash.clone(),
            pinned_at: now,
        }
    }
}

/// Why a fresh observation does not match the pin.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum PinMismatch {
    /// The pinned organization is reported as another one, or no longer reported.
    Organization { reported: bool },
    /// The account e-mail hash differs, or the e-mail is no longer reported.
    Account { reported: bool },
    /// The pinned sign-in method differs (the method check normally catches this first).
    AuthMethod,
}

impl fmt::Display for PinMismatch {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            PinMismatch::Organization { reported: true } => {
                f.write_str("the CLI is signed in to another organization than the one pinned for this profile")
            }
            PinMismatch::Organization { reported: false } => {
                f.write_str("the CLI no longer reports the organization pinned for this profile; check the sign-in")
            }
            PinMismatch::Account { reported: true } => {
                f.write_str("the CLI is signed in to another account than the one pinned for this profile")
            }
            PinMismatch::Account { reported: false } => {
                f.write_str("the CLI no longer reports the account pinned for this profile; check the sign-in")
            }
            PinMismatch::AuthMethod => f.write_str("the sign-in method differs from the one pinned for this profile"),
        }
    }
}

impl std::error::Error for PinMismatch {}

/// Compares a fresh observation with the pin. Values the pin does not hold are not
/// compared; a pinned value that is missing now counts as a mismatch (refuse
/// on any mismatch and show why).
pub fn check_pin(pin: &IdentityPin, observed: &ObservedIdentity) -> Result<(), PinMismatch> {
    if observed.status.method.as_deref() != Some(pin.auth_method.as_str()) {
        return Err(PinMismatch::AuthMethod);
    }
    if let Some(org) = &pin.organization_id {
        match &observed.status.organization {
            Some(now) if now == org => {}
            Some(_) => return Err(PinMismatch::Organization { reported: true }),
            None => return Err(PinMismatch::Organization { reported: false }),
        }
    }
    if let Some(hash) = &pin.email_hash {
        match &observed.email_hash {
            Some(now) if now == hash => {}
            Some(_) => return Err(PinMismatch::Account { reported: true }),
            None => return Err(PinMismatch::Account { reported: false }),
        }
    }
    Ok(())
}

/// True when two pins name the same account: both carry an organization id and an
/// e-mail hash, and both match. Used for the "two profiles, one account"
/// warning.
pub fn same_account(a: &IdentityPin, b: &IdentityPin) -> bool {
    match (&a.organization_id, &b.organization_id, &a.email_hash, &b.email_hash) {
        (Some(oa), Some(ob), Some(ea), Some(eb)) => oa == ob && ea == eb,
        _ => false,
    }
}

/// A short fingerprint of a pin's account (method, organization id, e-mail hash; never the
/// e-mail): the UI shows a changed identity with it, and accepting the change requires the
/// fresh observation to have the same fingerprint (review finding: check-then-act).
pub fn pin_fingerprint(pin: &IdentityPin) -> String {
    let mut h = Sha256::new();
    h.update(b"monolith-pin-fingerprint\0");
    h.update(pin.auth_method.as_bytes());
    h.update(b"\0");
    h.update(pin.organization_id.as_deref().unwrap_or("").as_bytes());
    h.update(b"\0");
    h.update(pin.email_hash.as_deref().unwrap_or("").as_bytes());
    h.finalize().iter().take(12).map(|b| format!("{b:02x}")).collect()
}

/// A fresh per-installation salt: 32 random bytes from the OS CSPRNG as hex.
pub fn new_salt() -> Result<String, String> {
    let mut raw = [0u8; 32];
    getrandom::fill(&mut raw).map_err(|e| e.to_string())?;
    Ok(raw.iter().map(|b| format!("{b:02x}")).collect())
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;
    use crate::auth::parse_auth_report;

    fn observed(org: Option<&str>, email: Option<&str>) -> ObservedIdentity {
        let mut json = serde_json::json!({ "loggedIn": true, "authMethod": "claude.ai", "configDirectory": "C:\\p" });
        if let Some(o) = org {
            json["organizationId"] = o.into();
        }
        if let Some(e) = email {
            json["email"] = e.into();
        }
        ObservedIdentity::from_report(parse_auth_report(&json.to_string(), Some(0)).unwrap(), "salt")
    }

    #[test]
    fn hashes_are_salted_normalized_and_hide_the_email() {
        let a = email_hash("s1", "Someone@Example.com ");
        assert_eq!(a, email_hash("s1", "someone@example.com"));
        assert_ne!(a, email_hash("s2", "someone@example.com"));
        assert_eq!(a.len(), 64);
        assert!(!a.contains("example"));
        let o = observed(Some("org-1"), Some("a@example.com"));
        assert!(!format!("{o:?}").contains("example.com"));
        let pin = o.pin(Timestamp(5));
        assert_eq!(pin.auth_method, "claude.ai");
        assert_eq!(pin.organization_id.as_deref(), Some("org-1"));
        assert_eq!(pin.email_hash, o.email_hash);
        assert!(!serde_json::to_string(&pin).unwrap().contains("example.com"));
    }

    #[test]
    fn pins_refuse_every_change() {
        let pin = observed(Some("org-1"), Some("a@example.com")).pin(Timestamp(1));
        assert_eq!(check_pin(&pin, &observed(Some("org-1"), Some("A@example.com"))), Ok(()));
        assert_eq!(
            check_pin(&pin, &observed(Some("org-2"), Some("a@example.com"))),
            Err(PinMismatch::Organization { reported: true })
        );
        assert_eq!(
            check_pin(&pin, &observed(None, Some("a@example.com"))),
            Err(PinMismatch::Organization { reported: false })
        );
        assert_eq!(
            check_pin(&pin, &observed(Some("org-1"), Some("b@example.com"))),
            Err(PinMismatch::Account { reported: true })
        );
        assert_eq!(check_pin(&pin, &observed(Some("org-1"), None)), Err(PinMismatch::Account { reported: false }));
        // A pin without organization or e-mail compares the method only.
        let bare = observed(None, None).pin(Timestamp(1));
        assert_eq!(check_pin(&bare, &observed(Some("org-9"), Some("x@example.com"))), Ok(()));
        let mut other = observed(None, None);
        other.status.method = Some("api_key".into());
        assert_eq!(check_pin(&bare, &other), Err(PinMismatch::AuthMethod));
    }

    #[test]
    fn same_account_needs_both_values() {
        let a = observed(Some("org-1"), Some("a@example.com")).pin(Timestamp(1));
        let b = observed(Some("org-1"), Some("a@example.com")).pin(Timestamp(2));
        let c = observed(Some("org-1"), None).pin(Timestamp(3));
        assert!(same_account(&a, &b));
        assert!(!same_account(&a, &c));
        assert!(!same_account(&c, &c));
        assert_eq!(new_salt().unwrap().len(), 64);
        // Fingerprints follow the account, not the time it was pinned, and hide the values.
        assert_eq!(pin_fingerprint(&a), pin_fingerprint(&b));
        assert_ne!(pin_fingerprint(&a), pin_fingerprint(&c));
        assert_eq!(pin_fingerprint(&a).len(), 24);
        assert!(!pin_fingerprint(&a).contains("org-1"));
    }
}
