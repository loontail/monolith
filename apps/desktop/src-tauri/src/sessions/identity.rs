//! The identity a chat started under (profiles.md T10): `Session.started_identity` is the
//! fingerprint of its profile's identity pin at the chat's first launch
//! (`identity::pin_fingerprint`: method, organization id and e-mail hash, hashed). The
//! adapter refuses a launch under a pin with another fingerprint (`chatIdentityChanged`),
//! so "Use the new account" never moves the profile's older chats silently. Only stored
//! values are used: nothing new is read from the CLI or the profile folder (C2).

use monolith_adapter_claude::identity::pin_fingerprint;
use monolith_core::Profile;

/// The fingerprint a new chat of `profile` starts under (its pin now).
pub(crate) fn current(profile: &Profile) -> Option<String> {
    profile.identity_pin.as_ref().map(pin_fingerprint)
}

#[cfg(test)]
mod tests {
    use super::*;
    use monolith_core::{IdentityPin, ProfileId, ProviderId, Timestamp};

    #[test]
    fn a_chat_starts_under_its_profiles_pin() {
        let profile = |email_hash: Option<&str>| Profile {
            id: ProfileId::new("ab12cd34"),
            provider_id: ProviderId::new("claude"),
            label: "Work".into(),
            color: "#4f9fd5".into(),
            home_dir: None,
            env_allowlist: vec![],
            identity_pin: email_hash.map(|h| IdentityPin {
                auth_method: "claude.ai".into(),
                config_directory: "C:\\p".into(),
                organization_id: Some("org".into()),
                email_hash: Some(h.into()),
                pinned_at: Timestamp(1),
            }),
            policy_flags: Default::default(),
            created_at: Timestamp(1),
        };
        let a = current(&profile(Some("hash-a")));
        assert!(a.is_some());
        assert_eq!(a, current(&profile(Some("hash-a"))));
        assert_ne!(a, current(&profile(Some("hash-b"))), "another account");
        assert_eq!(current(&profile(None)), None, "nothing pinned yet");
    }
}
