//! Identifier newtypes and timestamps.

use serde::{Deserialize, Serialize};

macro_rules! id_type {
    ($(#[$meta:meta])* $name:ident) => {
        $(#[$meta])*
        #[derive(Clone, Debug, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
        #[cfg_attr(feature = "specta", derive(specta::Type))]
        #[serde(transparent)]
        pub struct $name(pub String);

        impl $name {
            pub fn new(value: impl Into<String>) -> Self {
                Self(value.into())
            }

            pub fn as_str(&self) -> &str {
                &self.0
            }
        }

        impl std::fmt::Display for $name {
            fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
                f.write_str(&self.0)
            }
        }

        impl From<&str> for $name {
            fn from(value: &str) -> Self {
                Self(value.to_string())
            }
        }

        impl From<String> for $name {
            fn from(value: String) -> Self {
                Self(value)
            }
        }
    };
}

id_type!(
    /// A vendor, e.g. "claude" or "codex". Only adapters know what it means.
    ProviderId
);
id_type!(
    /// A Monolith profile (brief 5.1): 8 lowercase alphanumerics, or "default" for the
    /// adopted default login.
    ProfileId
);
id_type!(ProjectId);
id_type!(WorktreeId);
id_type!(
    /// A Monolith session. Stable across the vendor conversations it hosts (A.9).
    SessionId
);
id_type!(TurnId);
id_type!(ItemId);
id_type!(
    /// An open interaction request (approval, question, plan, elicitation).
    RequestId
);
id_type!(TaskId);
id_type!(
    /// A workspace root (a folder or one picked file Monolith may serve), valid for one app
    /// run; built only in Rust (`monolith-workspace`).
    RootId
);
id_type!(
    /// A Git profile: who commits and pushes. An id is never used again after its profile was
    /// removed.
    GitProfileId
);
id_type!(
    /// A browser profile: whose sign-ins a page of the browser uses. It names a browser data
    /// folder, so an id is never used again after its profile was removed.
    BrowserProfileId
);
id_type!(
    /// One host a Git profile signs in to.
    GitHostId
);

/// 1-32 lowercase letters, digits and dashes, no dash first: safe as (a part of) a folder name.
fn names_a_folder(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 32
        && id.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
        && !id.starts_with('-')
}

/// 40 bits as 8 characters that nobody mistakes for each other.
fn short_id(bytes: [u8; 5]) -> String {
    const ALPHABET: &[u8; 32] = b"abcdefghijkmnpqrstuvwxyz23456789";
    let mut bits: u64 = 0;
    for b in bytes {
        bits = (bits << 8) | u64::from(b);
    }
    (0..8).rev().map(|i| char::from(ALPHABET[((bits >> (i * 5)) & 31) as usize])).collect()
}

impl ProfileId {
    /// The id of the adopted default login (brief 5.1): spawns with CLAUDE_CONFIG_DIR unset.
    pub const DEFAULT: &'static str = "default";

    /// A new random profile id from 5 random bytes (40 bits -> 8 base32 characters).
    pub fn from_random(bytes: [u8; 5]) -> ProfileId {
        ProfileId(short_id(bytes))
    }

    pub fn is_default(&self) -> bool {
        self.0 == Self::DEFAULT
    }

    /// True for "default" or 1-32 lowercase letters, digits and dashes (dev ids such as
    /// "spike-a" included); such ids are safe as folder names.
    pub fn is_valid(&self) -> bool {
        names_a_folder(&self.0)
    }
}

impl GitProfileId {
    /// A new random id, as [`ProfileId::from_random`].
    pub fn from_random(bytes: [u8; 5]) -> GitProfileId {
        GitProfileId(short_id(bytes))
    }

    /// The rule of [`ProfileId::is_valid`]: such ids are safe as folder names.
    pub fn is_valid(&self) -> bool {
        names_a_folder(&self.0)
    }
}

impl GitHostId {
    /// A new random id, as [`ProfileId::from_random`].
    pub fn from_random(bytes: [u8; 5]) -> GitHostId {
        GitHostId(short_id(bytes))
    }
}

impl BrowserProfileId {
    /// A new random id, as [`ProfileId::from_random`].
    pub fn from_random(bytes: [u8; 5]) -> BrowserProfileId {
        BrowserProfileId(ProfileId::from_random(bytes).0)
    }

    /// The rule of [`ProfileId::is_valid`]: such ids are safe as folder names.
    pub fn is_valid(&self) -> bool {
        names_a_folder(&self.0)
    }
}

/// Milliseconds since the Unix epoch (UTC).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(transparent)]
pub struct Timestamp(pub i64);

impl Timestamp {
    pub fn from_unix_seconds(s: i64) -> Timestamp {
        Timestamp(s.saturating_mul(1000))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn random_profile_ids_are_valid_and_eight_chars() {
        let id = ProfileId::from_random([0xde, 0xad, 0xbe, 0xef, 0x01]);
        assert_eq!(id.as_str().len(), 8);
        assert!(id.is_valid());
        assert_ne!(id, ProfileId::from_random([0, 0, 0, 0, 1]));
        assert_eq!(GitProfileId::from_random([0xde, 0xad, 0xbe, 0xef, 0x01]).as_str(), id.as_str());
        assert_eq!(GitHostId::from_random([0, 0, 0, 0, 1]).as_str(), "aaaaaaab");
        assert_eq!(BrowserProfileId::from_random([0xde, 0xad, 0xbe, 0xef, 0x01]).as_str(), id.as_str());
        assert!(ProfileId::new("default").is_default());
        assert!(!ProfileId::new("Bad_Id").is_valid());
        assert!(!ProfileId::new("..").is_valid());
    }

    #[test]
    fn ids_that_name_folders_are_plain() {
        let longest = "a".repeat(32);
        for good in ["g1", "default", "spike-a", "0", "ab12cd34", longest.as_str()] {
            assert!(ProfileId::new(good).is_valid() && GitProfileId::new(good).is_valid(), "{good:?}");
            assert!(BrowserProfileId::new(good).is_valid(), "{good:?}");
        }
        let too_long = "a".repeat(33);
        for bad in ["", "-a", "..", "a/b", r"a\b", "A", "a b", "a.b", "c:", "\u{e4}", too_long.as_str()] {
            assert!(!ProfileId::new(bad).is_valid() && !GitProfileId::new(bad).is_valid(), "{bad:?}");
            assert!(!BrowserProfileId::new(bad).is_valid(), "{bad:?}");
        }
    }
}
