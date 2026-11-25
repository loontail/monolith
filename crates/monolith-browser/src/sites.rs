//! What the user allowed a site to use (camera, microphone, location, clipboard), per identity.
//!
//! - Asked for by the page, answered only by the user's click in Monolith's own window
//!   ([`crate::prompts`]); an agent has no route here (its approvals are [`crate::approvals`]).
//! - "Always" and "never" are kept per identity and origin, and live exactly as long as the
//!   identity's other data: with the cookies, in the identity's own folder ([`FILE`]). An
//!   InPrivate identity keeps none past this run; a local page is never asked for.
//! - Everything else a page may ask for (screen capture, notifications, MIDI, fonts, files,
//!   sensors, ...) is refused without a question.

use std::collections::{BTreeMap, BTreeSet};
use std::sync::{Arc, PoisonError, RwLock};

use serde::{Deserialize, Serialize};
use url::Url;

use crate::approvals::SiteOrigin;
use crate::grant::BrowserClick;
use crate::identity::Identity;

/// The file in the identity's folder.
pub const FILE: &str = "sites.json";
/// The largest file read back.
pub const MAX_FILE: u64 = 256 * 1024;
/// Rules kept per identity.
pub const MAX_RULES: usize = 500;

/// What a site may ask the user for.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum SiteFeature {
    Camera,
    Microphone,
    Location,
    ClipboardRead,
}

/// A remembered answer.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct SiteRule {
    pub origin: SiteOrigin,
    pub feature: SiteFeature,
    pub allow: bool,
}

type Rules = BTreeMap<(SiteOrigin, SiteFeature), bool>;

/// The rules of every identity, shared by the engine (which asks) and the host (which stores).
#[derive(Clone, Debug, Default)]
pub struct SiteBook(Arc<RwLock<BTreeMap<Identity, Rules>>>);

impl SiteBook {
    /// The remembered answer, if any.
    pub fn decide(&self, identity: &Identity, origin: &SiteOrigin, feature: SiteFeature) -> Option<bool> {
        self.read(|all| all.get(identity)?.get(&(origin.clone(), feature)).copied())
    }

    /// Remembers an answer; only the user's click does. `false` when the list is full.
    pub fn remember(&self, _click: &BrowserClick, identity: &Identity, rule: SiteRule) -> bool {
        self.write(|all| insert(all.entry(identity.clone()).or_default(), rule))
    }

    /// The user's click forgets an answer.
    pub fn forget(
        &self,
        _click: &BrowserClick,
        identity: &Identity,
        origin: &SiteOrigin,
        feature: SiteFeature,
    ) -> bool {
        self.write(|all| all.get_mut(identity).is_some_and(|r| r.remove(&(origin.clone(), feature)).is_some()))
    }

    /// The identity's data was cleared, or its profile is gone.
    pub fn clear(&self, identity: &Identity) {
        self.write(|all| all.remove(identity));
    }

    pub fn list(&self, identity: &Identity) -> Vec<SiteRule> {
        self.read(|all| {
            let rules = all.get(identity).into_iter().flatten();
            rules
                .map(|((origin, feature), allow)| SiteRule { origin: origin.clone(), feature: *feature, allow: *allow })
                .collect()
        })
    }

    /// The identity's file as text.
    pub fn to_json(&self, identity: &Identity) -> String {
        serde_json::to_string_pretty(&self.list(identity)).unwrap_or_else(|_| "[]".to_string())
    }

    /// Adds a file's rules to the identity's; what was answered in this run stays as it is.
    /// Anything that is not a rule is left out; a file that is not a list is empty.
    pub fn load(&self, identity: &Identity, text: &str) {
        let rows: Vec<serde_json::Value> = serde_json::from_str(text).unwrap_or_default();
        self.write(|all| {
            let rules = all.entry(identity.clone()).or_default();
            let answered: BTreeSet<_> = rules.keys().cloned().collect();
            for rule in rows.into_iter().filter_map(|v| serde_json::from_value::<SiteRule>(v).ok()) {
                let origin = Url::parse(rule.origin.as_str()).ok().and_then(|u| SiteOrigin::of(&u));
                if origin.as_ref() == Some(&rule.origin) && !answered.contains(&(rule.origin.clone(), rule.feature)) {
                    insert(rules, rule);
                }
            }
        });
    }

    fn read<T>(&self, f: impl FnOnce(&BTreeMap<Identity, Rules>) -> T) -> T {
        f(&self.0.read().unwrap_or_else(PoisonError::into_inner))
    }

    fn write<T>(&self, f: impl FnOnce(&mut BTreeMap<Identity, Rules>) -> T) -> T {
        f(&mut self.0.write().unwrap_or_else(PoisonError::into_inner))
    }
}

fn insert(rules: &mut Rules, rule: SiteRule) -> bool {
    let key = (rule.origin, rule.feature);
    if rules.len() >= MAX_RULES && !rules.contains_key(&key) {
        return false;
    }
    rules.insert(key, rule.allow);
    true
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use monolith_core::BrowserProfileId;

    use super::*;

    fn origin(url: &str) -> SiteOrigin {
        SiteOrigin::of(&Url::parse(url).unwrap()).unwrap()
    }

    fn rule(url: &str, feature: SiteFeature, allow: bool) -> SiteRule {
        SiteRule { origin: origin(url), feature, allow }
    }

    #[test]
    fn answers_are_per_identity_origin_and_feature() {
        let book = SiteBook::default();
        let click = BrowserClick::clicked("test");
        let (a, b) = (Identity::Profile(BrowserProfileId::new("ab12cd34")), Identity::Private);
        assert_eq!(book.decide(&a, &origin("https://x.example/"), SiteFeature::Camera), None, "asked by default");
        assert!(book.remember(&click, &a, rule("https://x.example/p?q", SiteFeature::Camera, true)));
        let other = book.clone();
        assert_eq!(other.decide(&a, &origin("https://x.example/z"), SiteFeature::Camera), Some(true));
        for (identity, url, feature) in [
            (&b, "https://x.example/", SiteFeature::Camera),
            (&a, "http://x.example/", SiteFeature::Camera),
            (&a, "https://x.example:8443/", SiteFeature::Camera),
            (&a, "https://y.x.example/", SiteFeature::Camera),
            (&a, "https://x.example/", SiteFeature::Microphone),
        ] {
            assert_eq!(other.decide(identity, &origin(url), feature), None, "{url}");
        }
        book.remember(&click, &a, rule("https://x.example/", SiteFeature::Camera, false));
        assert_eq!(book.list(&a), [rule("https://x.example/", SiteFeature::Camera, false)]);
        assert!(book.forget(&click, &a, &origin("https://x.example/"), SiteFeature::Camera));
        assert!(!book.forget(&click, &a, &origin("https://x.example/"), SiteFeature::Camera));
        assert!(book.list(&a).is_empty());
    }

    #[test]
    fn the_file_reads_back_and_junk_is_left_out() {
        let book = SiteBook::default();
        let click = BrowserClick::clicked("test");
        let a = Identity::Profile(BrowserProfileId::new("ab12cd34"));
        book.remember(&click, &a, rule("https://x.example/", SiteFeature::Camera, true));
        book.remember(&click, &a, rule("http://localhost:3000/", SiteFeature::Location, false));
        let text = book.to_json(&a);
        let again = SiteBook::default();
        again.load(&a, &text);
        assert_eq!(again.list(&a), book.list(&a));
        // What was answered before it was read is newer.
        let late = SiteBook::default();
        late.remember(&click, &a, rule("https://x.example/", SiteFeature::Camera, false));
        late.remember(&click, &a, rule("https://y.example/", SiteFeature::Camera, true));
        late.load(&a, &text);
        assert_eq!(
            late.list(&a),
            [
                rule("http://localhost:3000/", SiteFeature::Location, false),
                rule("https://x.example/", SiteFeature::Camera, false),
                rule("https://y.example/", SiteFeature::Camera, true),
            ]
        );
        again.clear(&a);
        for junk in ["", "{", "{}", "[1, null, {}]", r#"[{"origin":"x","feature":"camera","allow":true}]"#] {
            again.load(&a, junk);
            assert!(again.list(&a).is_empty(), "{junk}");
        }
        // Not an origin: a path, credentials, another scheme, a feature nobody may have.
        again.load(
            &a,
            r#"[{"origin":"https://x.example/p","feature":"camera","allow":true},
                {"origin":"file://","feature":"camera","allow":true},
                {"origin":"https://u@x.example","feature":"camera","allow":true},
                {"origin":"https://x.example","feature":"screen","allow":true},
                {"origin":"https://ok.example","feature":"camera","allow":true}]"#,
        );
        assert_eq!(again.list(&a), [rule("https://ok.example/", SiteFeature::Camera, true)]);
        again.clear(&a);
        assert!(again.list(&a).is_empty());
    }

    #[test]
    fn the_list_is_bounded() {
        let book = SiteBook::default();
        let click = BrowserClick::clicked("test");
        let private = Identity::Private;
        let of = |n: usize, allow| rule(&format!("https://h{n}.example/"), SiteFeature::Camera, allow);
        for n in 0..MAX_RULES {
            assert!(book.remember(&click, &private, of(n, true)));
        }
        assert!(!book.remember(&click, &private, of(MAX_RULES, true)));
        assert!(book.remember(&click, &private, of(0, false)), "a known one changes");
        assert_eq!(book.list(&private).len(), MAX_RULES);
    }
}
