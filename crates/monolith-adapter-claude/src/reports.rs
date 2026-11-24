//! What each profile's CLI last reported about itself in `system/init`: its version and its
//! `capabilities` (W2-04).
//!
//! - **Gating before the first init.** 2.1.330 sends `system/init` only after the first
//!   user message (protocol.md §0 item 1), so a new process has no capabilities of its own
//!   until then. Until its first init, the control client gates on the profile's record,
//!   but only when the record's version is the running CLI's; without a record, or with
//!   another version, a gated request is refused as `notOffered`, as before
//!   (`structured::control`).
//! - **The CLI-version notice** (brief §8.2): when an init reports a version other than the
//!   one the profile reported last (or, without a record, one newer than
//!   [`VERIFIED_CLI_VERSION`]), the chat gets a `cliVersionChanged` event, and one notice
//!   while that version is newer than the verified one ([`newer_than_verified`]): an older
//!   version the gate admits has nothing to re-verify, and an update to the verified one is
//!   no news. The record is updated at once, so the notice comes once per profile and version.
//!
//! The desktop keeps each record in its settings (`profile.cli.<id>`, beside the model
//! catalog) and seeds it here before a chat of the profile runs; everything after that
//! happens here, from the chats' inits.

use std::collections::HashMap;
use std::sync::Mutex;

use monolith_core::ProfileId;
use serde::{Deserialize, Serialize};

use crate::detect::Version;

/// The Claude Code version Monolith was verified with (the notice names it; V1,
/// docs/research/discovery-2026-11-22/spike-v1.md).
pub const VERIFIED_CLI_VERSION: &str = "2.1.331";

/// Most capabilities a record keeps (2.1.330 reports 22).
const MAX_CAPABILITIES: usize = 200;

/// One profile's last report (camelCase in the desktop's settings).
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct CliReport {
    /// `claude_code_version` of the init.
    pub cli_version: String,
    /// Its `capabilities`.
    pub capabilities: Vec<String>,
}

impl CliReport {
    /// A report as stored: names of at most 100 characters from `A-Z a-z 0-9 _ . -`, at most
    /// [`MAX_CAPABILITIES`] of them; `None` without a usable version.
    pub fn new(cli_version: &str, capabilities: &[String]) -> Option<CliReport> {
        let ok = |s: &str| {
            (1..=100).contains(&s.len()) && s.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '.' | '-'))
        };
        if !ok(cli_version) {
            return None;
        }
        let capabilities =
            capabilities.iter().filter(|c| ok(c)).take(MAX_CAPABILITIES).cloned().collect::<Vec<String>>();
        Some(CliReport { cli_version: cli_version.to_string(), capabilities })
    }

    /// Whether the record lists `capability`.
    pub fn offers(&self, capability: &str) -> bool {
        self.capabilities.iter().any(|c| c == capability)
    }
}

/// Whether an init that reports `version` is a change, given the profile's record before it
/// (`cliVersionChanged`).
pub fn version_changed(previous: Option<&CliReport>, version: &str) -> bool {
    match previous {
        Some(p) => p.cli_version != version,
        None => newer_than_verified(version),
    }
}

/// Whether `version` is newer than [`VERIFIED_CLI_VERSION`] (the notice asks to re-verify);
/// one that cannot be read as `x.y.z` counts as newer.
pub fn newer_than_verified(version: &str) -> bool {
    match (Version::parse(version), Version::parse(VERIFIED_CLI_VERSION)) {
        (Some(v), Some(verified)) => v > verified,
        _ => version != VERIFIED_CLI_VERSION,
    }
}

/// The notice's text.
pub fn version_notice(version: &str) -> String {
    format!("Claude Code updated to {version}; Monolith was verified with {VERIFIED_CLI_VERSION}")
}

/// The records of all profiles, shared by their chats.
#[derive(Debug, Default)]
pub struct CliReports(Mutex<HashMap<ProfileId, CliReport>>);

impl CliReports {
    fn map(&self) -> std::sync::MutexGuard<'_, HashMap<ProfileId, CliReport>> {
        self.0.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    /// The stored record of `profile` (from the desktop's settings), unless a chat of this
    /// run reported a newer one already.
    pub fn seed(&self, profile: &ProfileId, report: CliReport) {
        self.map().entry(profile.clone()).or_insert(report);
    }

    pub fn get(&self, profile: &ProfileId) -> Option<CliReport> {
        self.map().get(profile).cloned()
    }

    /// Records what an init reported; returns the record before it.
    pub fn update(&self, profile: &ProfileId, report: CliReport) -> Option<CliReport> {
        self.map().insert(profile.clone(), report)
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]

    use super::*;

    #[test]
    fn a_version_change_is_noticed_once_per_profile_and_version() {
        let reports = CliReports::default();
        let a = ProfileId::new("aaaa1111");
        let caps = vec!["interrupt_cancel_queued_v1".to_string()];
        // No record: only a version other than the verified one is news.
        assert!(!version_changed(reports.get(&a).as_ref(), VERIFIED_CLI_VERSION));
        assert!(version_changed(None, "2.1.400"));
        let before = reports.update(&a, CliReport::new("2.1.400", &caps).unwrap());
        assert!(version_changed(before.as_ref(), "2.1.400"));
        // The same version again (another chat, another process): no second notice.
        let before = reports.update(&a, CliReport::new("2.1.400", &caps).unwrap());
        assert!(!version_changed(before.as_ref(), "2.1.400"));
        // A change back is a change too.
        assert!(version_changed(reports.get(&a).as_ref(), VERIFIED_CLI_VERSION));
        // A stored record never replaces one this run reported.
        reports.seed(&a, CliReport::new("2.1.330", &[]).unwrap());
        assert_eq!(reports.get(&a).unwrap().cli_version, "2.1.400");
        let b = ProfileId::new("bbbb2222");
        reports.seed(&b, CliReport::new("2.1.330", &caps).unwrap());
        assert!(reports.get(&b).unwrap().offers("interrupt_cancel_queued_v1"));
        assert_eq!(version_notice("2.1.400"), "Claude Code updated to 2.1.400; Monolith was verified with 2.1.331");
    }

    /// V1 moved the verified version to 2.1.331 while the gate stays at 2.1.330: a user who is
    /// still on 2.1.330 hears nothing (nothing updated), and their update to 2.1.331 is a
    /// change without a notice.
    #[test]
    fn a_user_on_an_older_admitted_version_gets_no_notice() {
        assert_eq!(VERIFIED_CLI_VERSION, "2.1.331");
        assert!(Version::parse(VERIFIED_CLI_VERSION).unwrap().meets_gate());
        assert!(!version_changed(None, "2.1.330"));
        assert!(!newer_than_verified("2.1.330") && !newer_than_verified("2.1.331"));
        assert!(newer_than_verified("2.1.332") && newer_than_verified("2.2.0") && newer_than_verified("3.0"));
        let old = CliReport::new("2.1.330", &[]).unwrap();
        assert!(!version_changed(Some(&old), "2.1.330"));
        assert!(version_changed(Some(&old), "2.1.331"), "the record follows");
        assert!(version_changed(Some(&old), "2.1.400"));
    }

    #[test]
    fn reports_keep_plain_names_only() {
        assert!(CliReport::new("", &[]).is_none());
        assert!(CliReport::new("2.1.330 (Claude Code)", &[]).is_none());
        let r = CliReport::new("2.1.330", &["ok_v1".into(), "bad name".into(), "x\u{202e}".into()]).unwrap();
        assert_eq!(r.capabilities, ["ok_v1"]);
        let json = serde_json::to_value(&r).unwrap();
        assert_eq!(json, serde_json::json!({ "cliVersion": "2.1.330", "capabilities": ["ok_v1"] }));
    }
}
