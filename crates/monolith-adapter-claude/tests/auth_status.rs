//! `claude auth status` fixtures (synthetic, built from the documented shapes in
//! cli-reference.md for 2.1.330) through the parser and the identity check.

#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::path::Path;

use monolith_adapter_claude::auth::{check_identity, parse_auth_status};
use monolith_core::Timestamp;
use serde_json::Value;

fn text(name: &str) -> String {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/2.1.330").join(name);
    let value: Value =
        serde_json::from_str(&std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display())))
            .unwrap();
    serde_json::to_string(&value).unwrap()
}

#[test]
fn auth_status_fixtures_and_identity() {
    let dir = Path::new(r"C:\Users\<user>\AppData\Local\Monolith\profiles\ab12cd34\claude");
    let signed_in = parse_auth_status(&text("auth-status-signed-in.json"), Some(0)).unwrap();
    assert_eq!(check_identity(&signed_in, Some(dir)), Ok(()));
    assert_eq!(signed_in.expires_at, Some(Timestamp(1_796_119_200_000)));
    let out = parse_auth_status(&text("auth-status-signed-out.json"), Some(1)).unwrap();
    assert!(check_identity(&out, Some(dir)).is_err());
    let key = parse_auth_status(&text("auth-status-api-key.json"), Some(0)).unwrap();
    assert!(check_identity(&key, Some(dir)).unwrap_err().to_string().contains("api_key"));
}
