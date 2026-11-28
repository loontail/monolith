//! `claude auth status` fixtures through the parser and the identity check. The 2.1.330 ones are
//! synthetic, built from the documented shapes in cli-reference.md; the 2.1.331 one is the object
//! that version's own code prints for a `claude.ai` login (its keys and their order, read from the
//! CLI's embedded source; the values are placeholders, and `loginExpiresAt` is null as it is when
//! the CLI knows no end of the login). No fixture is a capture.

#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::path::Path;

use monolith_adapter_claude::auth::{check_identity, parse_auth_report, parse_auth_status};
use monolith_adapter_claude::facts::AccountFacts;
use monolith_core::Timestamp;
use serde_json::Value;

fn text(version: &str, name: &str) -> String {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures").join(version).join(name);
    let value: Value =
        serde_json::from_str(&std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display())))
            .unwrap();
    serde_json::to_string(&value).unwrap()
}

#[test]
fn auth_status_fixtures_and_identity() {
    let dir = Path::new(r"C:\Users\<user>\AppData\Local\Monolith\profiles\ab12cd34\claude");
    let signed_in = parse_auth_status(&text("2.1.330", "auth-status-signed-in.json"), Some(0)).unwrap();
    assert_eq!(check_identity(&signed_in, Some(dir)), Ok(()));
    assert_eq!(signed_in.expires_at, Some(Timestamp(1_796_119_200_000)));
    let out = parse_auth_status(&text("2.1.330", "auth-status-signed-out.json"), Some(1)).unwrap();
    assert!(check_identity(&out, Some(dir)).is_err());
    let key = parse_auth_status(&text("2.1.330", "auth-status-api-key.json"), Some(0)).unwrap();
    assert!(check_identity(&key, Some(dir)).unwrap_err().to_string().contains("api_key"));
}

#[test]
fn the_claude_ai_login_of_2_1_331_names_its_account() {
    let dir = Path::new(r"C:\Users\<user>\AppData\Local\Monolith\profiles\ab12cd34\claude");
    let report = parse_auth_report(&text("2.1.331", "auth-status-claude-ai.json"), Some(0)).unwrap();
    assert_eq!(check_identity(&report.status, Some(dir)), Ok(()));
    assert_eq!(report.status.organization.as_deref(), Some("00000000-0000-4000-8000-000000000001"));
    assert_eq!(report.status.plan.as_deref(), Some("max"));
    assert_eq!(report.status.expires_at, None, "null: the CLI knows no end");
    let facts = AccountFacts::of(&report);
    assert_eq!(facts.email.as_deref(), Some("user1@example.com"));
    assert_eq!(facts.organization.as_deref(), Some("Example Org"));
}
