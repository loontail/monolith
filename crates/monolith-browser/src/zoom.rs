//! How large the pages of a site are shown, per identity: what the user set in the pane's menu, with
//! the keys or the wheel. Only sizes other than 100 % are kept, and as long as the identity's other
//! data: in its own folder ([`FILE`]); an InPrivate identity keeps none past its last page.

use std::collections::{BTreeMap, BTreeSet};
use std::sync::{Arc, PoisonError, RwLock};

use serde::{Deserialize, Serialize};
use url::Url;

use crate::approvals::SiteOrigin;
use crate::engine::{NO_ZOOM, ZOOM};
use crate::identity::Identity;

/// The file in the identity's folder.
pub const FILE: &str = "zoom.json";
/// Sites kept per identity.
pub const MAX_SITES: usize = 500;

/// A size as it is stored.
#[derive(Debug, Serialize, Deserialize)]
struct Row {
    origin: SiteOrigin,
    percent: u16,
}

type Sizes = BTreeMap<SiteOrigin, u16>;

#[derive(Debug, Default)]
struct Books {
    sizes: BTreeMap<Identity, Sizes>,
    /// Those that changed since the host last asked.
    changed: BTreeSet<Identity>,
}

/// The sizes of every identity, shared by the engine (which shows and changes them) and the host
/// (which stores them).
#[derive(Clone, Debug, Default)]
pub struct ZoomBook(Arc<RwLock<Books>>);

impl ZoomBook {
    /// In percent.
    pub fn of(&self, identity: &Identity, origin: &SiteOrigin) -> u16 {
        self.read(|b| b.sizes.get(identity).and_then(|s| s.get(origin)).copied()).unwrap_or(NO_ZOOM)
    }

    /// A size the user set. One more than there is room for is not kept.
    pub fn set(&self, identity: &Identity, origin: &SiteOrigin, percent: u16) {
        self.write(|b| {
            if insert(b.sizes.entry(identity.clone()).or_default(), origin.clone(), percent) && !identity.in_private() {
                b.changed.insert(identity.clone());
            }
        });
    }

    /// The identity's data was cleared, or its profile is gone, or its last page closed.
    pub fn clear(&self, identity: &Identity) {
        self.write(|b| {
            b.sizes.remove(identity);
            b.changed.remove(identity);
        });
    }

    /// Sizes are to be stored.
    pub fn has_changed(&self) -> bool {
        self.read(|b| !b.changed.is_empty())
    }

    /// The identities whose sizes are to be stored since the last call. (An InPrivate one's never are.)
    pub fn take_changed(&self) -> BTreeSet<Identity> {
        self.write(|b| std::mem::take(&mut b.changed))
    }

    /// The same for one identity.
    pub fn take_changed_of(&self, identity: &Identity) -> bool {
        self.write(|b| b.changed.remove(identity))
    }

    /// The identity's file as text; `None`: nothing to keep.
    pub fn to_json(&self, identity: &Identity) -> Option<String> {
        let rows: Vec<Row> = self.read(|b| {
            let sizes = b.sizes.get(identity).into_iter().flatten();
            sizes.map(|(origin, percent)| Row { origin: origin.clone(), percent: *percent }).collect()
        });
        if rows.is_empty() { None } else { serde_json::to_string_pretty(&rows).ok() }
    }

    /// Adds a file's sizes to the identity's; what was set in this run stays as it is. Anything that
    /// is no size is left out; a file that is not a list is empty.
    pub fn load(&self, identity: &Identity, text: &str) {
        let rows: Vec<serde_json::Value> = serde_json::from_str(text).unwrap_or_default();
        self.write(|b| {
            let sizes = b.sizes.entry(identity.clone()).or_default();
            for row in rows.into_iter().filter_map(|v| serde_json::from_value::<Row>(v).ok()) {
                let origin = Url::parse(row.origin.as_str()).ok().and_then(|u| SiteOrigin::of(&u));
                let known = origin.as_ref() == Some(&row.origin) && ZOOM.contains(&row.percent);
                if known && !sizes.contains_key(&row.origin) {
                    insert(sizes, row.origin, row.percent);
                }
            }
        });
    }

    fn read<T>(&self, f: impl FnOnce(&Books) -> T) -> T {
        f(&self.0.read().unwrap_or_else(PoisonError::into_inner))
    }

    fn write<T>(&self, f: impl FnOnce(&mut Books) -> T) -> T {
        f(&mut self.0.write().unwrap_or_else(PoisonError::into_inner))
    }
}

/// Whether it changed anything.
fn insert(sizes: &mut Sizes, origin: SiteOrigin, percent: u16) -> bool {
    if percent == NO_ZOOM {
        return sizes.remove(&origin).is_some();
    }
    if sizes.len() >= MAX_SITES && !sizes.contains_key(&origin) {
        return false;
    }
    sizes.insert(origin, percent) != Some(percent)
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use monolith_core::BrowserProfileId;

    use super::*;

    fn origin(url: &str) -> SiteOrigin {
        SiteOrigin::of(&Url::parse(url).unwrap()).unwrap()
    }

    #[test]
    fn sizes_are_per_identity_and_site() {
        let book = ZoomBook::default();
        let (work, home) =
            (Identity::Profile(BrowserProfileId::new("work")), Identity::Profile(BrowserProfileId::new("home")));
        let site = origin("https://x.example/a?b");
        assert_eq!(book.of(&work, &site), 100);
        book.set(&work, &site, 150);
        let seen = book.clone();
        assert_eq!(seen.of(&work, &origin("https://x.example/c")), 150);
        for (identity, url) in [
            (&home, "https://x.example/"),
            (&work, "http://x.example/"),
            (&work, "https://x.example:8443/"),
            (&work, "https://y.x.example/"),
        ] {
            assert_eq!(seen.of(identity, &origin(url)), 100, "{url}");
        }
        assert!(book.has_changed());
        assert_eq!(book.take_changed(), BTreeSet::from([work.clone()]));
        assert!(!book.has_changed() && book.take_changed().is_empty());
        // The same again is no change; 100 is kept by keeping nothing.
        book.set(&work, &site, 150);
        assert!(!book.take_changed_of(&work));
        book.set(&work, &site, 140);
        assert!(!book.take_changed_of(&home) && book.take_changed_of(&work) && !book.has_changed());
        book.set(&work, &site, 100);
        assert_eq!((book.of(&work, &site), book.to_json(&work)), (100, None));
        assert_eq!(book.take_changed(), BTreeSet::from([work.clone()]));
        // Private pages have sizes too, and nothing of them is stored.
        book.set(&Identity::Private, &site, 50);
        assert_eq!(book.of(&Identity::Private, &site), 50);
        assert!(book.take_changed().is_empty());
        book.set(&work, &site, 200);
        book.clear(&work);
        assert_eq!(book.of(&work, &site), 100);
        assert!(book.take_changed().is_empty(), "there is nothing to store");
    }

    #[test]
    fn the_file_reads_back_and_junk_is_left_out() {
        let book = ZoomBook::default();
        let a = Identity::Profile(BrowserProfileId::new("ab12cd34"));
        book.set(&a, &origin("https://x.example/"), 110);
        book.set(&a, &origin("http://localhost:3000/"), 25);
        let text = book.to_json(&a).unwrap();
        let again = ZoomBook::default();
        again.load(&a, &text);
        assert_eq!(again.to_json(&a).unwrap(), text);
        assert!(again.take_changed().is_empty(), "read, not set");
        // What was set before it was read is newer.
        let late = ZoomBook::default();
        late.set(&a, &origin("https://x.example/"), 300);
        late.load(&a, &text);
        assert_eq!(late.of(&a, &origin("https://x.example/")), 300);
        assert_eq!(late.of(&a, &origin("http://localhost:3000/")), 25);
        for junk in ["", "{", "{}", "[1, null, {}]", r#"[{"origin":"x","percent":110}]"#] {
            let empty = ZoomBook::default();
            empty.load(&a, junk);
            assert_eq!(empty.to_json(&a), None, "{junk}");
        }
        // Not an origin, or a size no page has.
        let some = ZoomBook::default();
        some.load(
            &a,
            r#"[{"origin":"https://x.example/p","percent":110},{"origin":"file://","percent":110},
                {"origin":"https://u@x.example","percent":110},{"origin":"https://small.example","percent":24},
                {"origin":"https://large.example","percent":501},{"origin":"https://minus.example","percent":-1},
                {"origin":"https://ok.example","percent":500}]"#,
        );
        assert_eq!(some.of(&a, &origin("https://ok.example/")), 500);
        assert_eq!(some.to_json(&a).unwrap().matches("origin").count(), 1);
    }

    #[test]
    fn the_list_is_bounded() {
        let book = ZoomBook::default();
        let a = Identity::Profile(BrowserProfileId::new("a"));
        let of = |n: usize| origin(&format!("https://h{n}.example/"));
        for n in 0..MAX_SITES {
            book.set(&a, &of(n), 110);
        }
        book.set(&a, &of(MAX_SITES), 110);
        assert_eq!(book.of(&a, &of(MAX_SITES)), 100);
        book.set(&a, &of(0), 125);
        assert_eq!(book.of(&a, &of(0)), 125, "a known one changes");
        book.set(&a, &of(0), 100);
        book.set(&a, &of(MAX_SITES), 110);
        assert_eq!(book.of(&a, &of(MAX_SITES)), 110, "there is room again");
    }
}
