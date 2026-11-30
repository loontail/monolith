//! Browser profiles and the profile of each project (`0007_browser_profiles.sql`). A profile's sign
//! is the settings row `browser.profileGlyph.<id>` (none: its letter): the name of a drawing, or
//! `{"emoji": id}`, or `{"letters": text}`, written and removed with the profile: a column of its
//! own would be another database.

use monolith_core::browser_profile::same_label;
use monolith_core::mark::Sign;
use monolith_core::{BrowserProfile, BrowserProfileId, ProjectId, Timestamp};
use rusqlite::{Connection, OptionalExtension, Row, params};

use crate::{Result, Store, StoreError};

/// The settings row with the profile of a project: this and the project's id.
const PROJECT_PREFIX: &str = "browser.projectProfile.";
/// The settings row with the sign of a profile: this and the profile's id.
const GLYPH_PREFIX: &str = "browser.profileGlyph.";

/// The settings row with the profile of a project.
pub(crate) fn project_key(project: &str) -> String {
    format!("{PROJECT_PREFIX}{project}")
}

fn glyph_key(id: &BrowserProfileId) -> String {
    format!("{GLYPH_PREFIX}{}", id.as_str())
}

fn profile(row: &Row<'_>) -> rusqlite::Result<BrowserProfile> {
    let stored: Option<String> = row.get(5)?;
    Ok(BrowserProfile {
        id: BrowserProfileId(row.get(0)?),
        label: row.get(1)?,
        color: row.get(2)?,
        sign: stored.as_deref().map(sign_of).unwrap_or_default(),
        keep_data: row.get(3)?,
        created_at: Timestamp(row.get(4)?),
    })
}

fn list(conn: &Connection) -> Result<Vec<BrowserProfile>> {
    let mut stmt = conn.prepare_cached(
        "SELECT p.id, p.label, p.color, p.keep_data, p.created_at, s.value FROM browser_profiles p
         LEFT JOIN settings s ON s.key = ?1 || p.id
         ORDER BY p.position, p.created_at, p.id",
    )?;
    let rows = stmt.query_map([GLYPH_PREFIX], profile)?.collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(rows)
}

/// A stored sign: a drawing's name, or an object with an emoji or letters; what is none (any more)
/// is the letter.
fn sign_of(value: &str) -> Sign {
    match serde_json::from_str::<serde_json::Value>(value) {
        Ok(serde_json::Value::String(glyph)) => Sign::stored(Some(&glyph), None, None),
        Ok(serde_json::Value::Object(parts)) => {
            let part = |name: &str| parts.get(name).and_then(serde_json::Value::as_str);
            Sign::stored(part("glyph"), part("emoji"), part("letters"))
        }
        _ => Sign::default(),
    }
}

/// The sign of `p` as it is kept: a row for a drawing, an emoji or letters, none for the letter.
/// `Invalid` for what is no sign.
fn keep_glyph(conn: &Connection, p: &BrowserProfile) -> Result<()> {
    let sign = &p.sign;
    let checked = Sign::check(sign.glyph_name(), sign.emoji.as_deref(), sign.letters.as_deref());
    if checked.as_ref() != Ok(sign) {
        return Err(StoreError::Invalid(format!("no sign of a browser profile: {sign:?}")));
    }
    let value = match (sign.glyph, &sign.emoji, &sign.letters) {
        (Some(glyph), _, _) => serde_json::json!(glyph),
        (None, Some(emoji), _) => serde_json::json!({ "emoji": emoji }),
        (None, None, Some(letters)) => serde_json::json!({ "letters": letters }),
        (None, None, None) => {
            conn.execute("DELETE FROM settings WHERE key = ?1", [glyph_key(&p.id)])?;
            return Ok(());
        }
    };
    conn.execute(
        "INSERT INTO settings (key, value) VALUES (?1, ?2) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
        params![glyph_key(&p.id), value.to_string()],
    )?;
    Ok(())
}

/// Every choice there is: a project, and the stored value.
fn choices(conn: &Connection) -> Result<Vec<(String, String)>> {
    let mut stmt =
        conn.prepare_cached("SELECT key, value FROM settings WHERE substr(key, 1, length(?1)) = ?1 ORDER BY key")?;
    let rows = stmt.query_map([PROJECT_PREFIX], |row| Ok((row.get::<_, String>(0)?, row.get(1)?)))?;
    let rows = rows.collect::<rusqlite::Result<Vec<(String, String)>>>()?;
    Ok(rows.into_iter().filter_map(|(key, v)| Some((key.strip_prefix(PROJECT_PREFIX)?.to_string(), v))).collect())
}

/// The profile a stored choice names; what is none names none.
fn named(value: &str) -> Option<BrowserProfileId> {
    serde_json::from_str::<String>(value).ok().map(BrowserProfileId)
}

/// No other profile has the label of `p`.
fn check_label(conn: &Connection, p: &BrowserProfile) -> Result<()> {
    if list(conn)?.iter().any(|other| other.id != p.id && same_label(&other.label, &p.label)) {
        return Err(StoreError::Invalid(format!("another browser profile is called {:?}", p.label)));
    }
    Ok(())
}

fn gone(id: &BrowserProfileId) -> StoreError {
    StoreError::NotFound(format!("browser profile {id}"))
}

impl Store {
    /// The profiles, in the order the user sees them.
    pub fn browser_profiles(&self) -> Result<Vec<BrowserProfile>> {
        list(&self.lock())
    }

    /// A new profile, the last of the list. Its id names a folder; its label is no other's.
    pub fn add_browser_profile(&self, p: &BrowserProfile) -> Result<()> {
        if !p.id.is_valid() {
            return Err(StoreError::Invalid(format!("browser profile id {:?}", p.id.as_str())));
        }
        self.write(|conn| {
            check_label(conn, p)?;
            conn.execute(
                "INSERT INTO browser_profiles (id, label, color, position, keep_data, created_at)
                 VALUES (?1, ?2, ?3, (SELECT coalesce(max(position) + 1, 0) FROM browser_profiles), ?4, ?5)",
                params![p.id.as_str(), p.label, p.color, p.keep_data, p.created_at.0],
            )?;
            keep_glyph(conn, p)
        })
    }

    /// Its label, its colour, its sign and whether it stays signed in. `NotFound` once it is gone.
    pub fn change_browser_profile(&self, p: &BrowserProfile) -> Result<()> {
        self.write(|conn| {
            check_label(conn, p)?;
            let changed = conn.execute(
                "UPDATE browser_profiles SET label = ?2, color = ?3, keep_data = ?4 WHERE id = ?1",
                params![p.id.as_str(), p.label, p.color, p.keep_data],
            )?;
            if changed == 0 { Err(gone(&p.id)) } else { keep_glyph(conn, p) }
        })
    }

    /// Those that are named first, in that order, then the others as they are. Who is gone, and
    /// who is named again, counts for nothing.
    pub fn order_browser_profiles(&self, ids: &[BrowserProfileId]) -> Result<()> {
        self.write(|conn| {
            let mut profiles = list(conn)?;
            // Stable: who is not named keeps their place among the others.
            profiles.sort_by_key(|p| ids.iter().position(|id| *id == p.id).unwrap_or(ids.len()));
            for (position, p) in (0_i64..).zip(&profiles) {
                conn.execute(
                    "UPDATE browser_profiles SET position = ?2 WHERE id = ?1",
                    params![p.id.as_str(), position],
                )?;
            }
            Ok(())
        })
    }

    /// Removes a profile, its sign, and every project's choice of it. The last one stays
    /// (`Invalid`). Idempotent.
    pub fn remove_browser_profile(&self, id: &BrowserProfileId) -> Result<()> {
        self.write(|conn| {
            if conn.execute("DELETE FROM browser_profiles WHERE id = ?1", [id.as_str()])? == 0 {
                return Ok(());
            }
            conn.execute("DELETE FROM settings WHERE key = ?1", [glyph_key(id)])?;
            let left: i64 = conn.query_row("SELECT count(*) FROM browser_profiles", [], |row| row.get(0))?;
            if left == 0 {
                return Err(StoreError::Invalid("the last browser profile stays".to_string()));
            }
            for (project, value) in choices(conn)? {
                if named(&value).as_ref() == Some(id) {
                    conn.execute("DELETE FROM settings WHERE key = ?1", [project_key(&project)])?;
                }
            }
            Ok(())
        })
    }

    /// The projects that have a profile of their own, each with one that exists.
    pub fn project_browser_profiles(&self) -> Result<Vec<(ProjectId, BrowserProfileId)>> {
        let conn = self.lock();
        let profiles = list(&conn)?;
        let exists = |id: &BrowserProfileId| profiles.iter().any(|p| p.id == *id);
        let found = choices(&conn)?.into_iter();
        Ok(found.filter_map(|(project, v)| Some((ProjectId(project), named(&v).filter(exists)?))).collect())
    }

    /// The profile of a project; `None`: it has none of its own. Both must exist (`NotFound`).
    pub fn set_project_browser_profile(&self, project: &ProjectId, id: Option<&BrowserProfileId>) -> Result<()> {
        self.write(|conn| {
            let there = |sql: &str, id: &str| conn.query_row(sql, [id], |_| Ok(())).optional();
            if there("SELECT 1 FROM projects WHERE id = ?1", project.as_str())?.is_none() {
                return Err(StoreError::NotFound(format!("project {project}")));
            }
            let key = project_key(project.as_str());
            let Some(id) = id else {
                conn.execute("DELETE FROM settings WHERE key = ?1", [key])?;
                return Ok(());
            };
            if there("SELECT 1 FROM browser_profiles WHERE id = ?1", id.as_str())?.is_none() {
                return Err(gone(id));
            }
            conn.execute(
                "INSERT INTO settings (key, value) VALUES (?1, ?2) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
                params![key, serde_json::to_string(id.as_str())?],
            )?;
            Ok(())
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use monolith_core::Project;
    use serde_json::json;

    type TestResult = std::result::Result<(), Box<dyn std::error::Error>>;

    fn id(id: &str) -> BrowserProfileId {
        BrowserProfileId::new(id)
    }

    fn profile(name: &str, label: &str) -> BrowserProfile {
        BrowserProfile {
            id: id(name),
            label: label.into(),
            color: "#8457c9".into(),
            sign: Sign::default(),
            keep_data: false,
            created_at: Timestamp(5),
        }
    }

    fn sign(glyph: &str, emoji: Option<&str>, letters: Option<&str>) -> Sign {
        Sign::check(glyph, emoji, letters).unwrap_or_else(|e| panic!("{e:?}"))
    }

    /// A sign is kept beside the profile, the letter is no row, and it goes with the profile; what
    /// is no sign is refused, and a row that is none reads as the letter.
    #[test]
    fn a_profile_keeps_its_sign() -> TestResult {
        let store = Store::open_in_memory()?;
        let mut work = BrowserProfile { sign: sign("briefcase", None, None), ..profile("a", "Work") };
        store.add_browser_profile(&work)?;
        store.add_browser_profile(&profile("b", "Home"))?;
        let glyphs = || -> Result<Vec<&str>> {
            Ok(store.browser_profiles()?.into_iter().map(|p| p.sign.glyph_name()).collect())
        };
        assert_eq!(glyphs()?, ["briefcase", "initial"]);
        assert_eq!(store.setting_get("browser.profileGlyph.a")?, Some(json!("briefcase")));
        assert_eq!(store.setting_get("browser.profileGlyph.b")?, None);
        work.sign = Sign::default();
        store.change_browser_profile(&work)?;
        assert_eq!(store.setting_get("browser.profileGlyph.a")?, None);
        work.sign = sign("rocket", None, None);
        store.change_browser_profile(&work)?;
        assert_eq!(glyphs()?, ["rocket", "initial"]);
        // What no check made: a sign of a name there is not, or a sign beside an emoji.
        let made = |glyph: &'static str| Sign { glyph: Some(glyph), ..Sign::default() };
        let both = Sign { emoji: Some("fox".into()), ..sign("moon", None, None) };
        for bad in [made(""), made("Rocket"), made("logo"), made("initial"), both] {
            let refused = store.change_browser_profile(&BrowserProfile { sign: bad.clone(), ..work.clone() });
            assert!(matches!(refused, Err(StoreError::Invalid(_))), "{bad:?}");
            let refused = store.add_browser_profile(&BrowserProfile { sign: bad.clone(), ..profile("c", "New") });
            assert!(matches!(refused, Err(StoreError::Invalid(_))), "{bad:?}");
        }
        assert_eq!(glyphs()?, ["rocket", "initial"], "nothing of what was refused");
        store.setting_set("browser.profileGlyph.b", &json!("gone"))?;
        assert_eq!(glyphs()?, ["rocket", "initial"]);
        store.remove_browser_profile(&id("a"))?;
        assert_eq!(store.setting_get("browser.profileGlyph.a")?, None);
        // The last one stays, and so does its sign.
        store.setting_set("browser.profileGlyph.b", &json!("moon"))?;
        assert!(store.remove_browser_profile(&id("b")).is_err());
        assert_eq!(glyphs()?, ["moon"]);
        Ok(())
    }

    /// An emoji or letters of its own are kept in the same row, and read back as they were.
    #[test]
    fn a_profile_keeps_an_emoji_or_letters() -> TestResult {
        let store = Store::open_in_memory()?;
        let mut work = BrowserProfile { sign: sign("initial", Some("waving_hand-dark"), None), ..profile("a", "Work") };
        store.add_browser_profile(&work)?;
        assert_eq!(store.setting_get("browser.profileGlyph.a")?, Some(json!({ "emoji": "waving_hand-dark" })));
        assert_eq!(store.browser_profiles()?[0], work);
        work.sign = sign("initial", None, Some("wk"));
        store.change_browser_profile(&work)?;
        assert_eq!(store.setting_get("browser.profileGlyph.a")?, Some(json!({ "letters": "WK" })));
        assert_eq!(store.browser_profiles()?[0].sign, sign("initial", None, Some("WK")));
        // What is none any more is the letter; an odd value too.
        for gone in [json!({ "emoji": "gone" }), json!({ "letters": "abc" }), json!(7), json!({ "emoji": 7 })] {
            store.setting_set("browser.profileGlyph.a", &gone)?;
            assert!(store.browser_profiles()?[0].sign.is_plain(), "{gone}");
        }
        Ok(())
    }

    fn ids(store: &Store) -> Result<Vec<String>> {
        Ok(store.browser_profiles()?.into_iter().map(|p| p.id.0).collect())
    }

    fn project(store: &Store, id: &str) -> Result<ProjectId> {
        let project = Project { id: ProjectId::new(id), name: id.into(), path: format!(r"C:\{id}").into(), repo: None };
        store.upsert_project(&project)?;
        Ok(project.id)
    }

    #[test]
    fn profiles_keep_what_is_stored_and_their_order() -> TestResult {
        let store = Store::open_in_memory()?;
        assert!(store.browser_profiles()?.is_empty());
        let mut work = BrowserProfile { color: "#2f6fd0".into(), keep_data: true, ..profile("b", "Work") };
        for p in [&work, &profile("a", "Home"), &profile("c", "Open source")] {
            store.add_browser_profile(p)?;
        }
        assert_eq!(store.browser_profiles()?[0], work);
        assert_eq!(ids(&store)?, ["b", "a", "c"], "as they were added");
        (work.label, work.color, work.keep_data) = ("Job".into(), "#b03f8e".into(), false);
        store.change_browser_profile(&work)?;
        assert_eq!(store.browser_profiles()?[0], work);
        // A new order; who is not named follows, who is gone or named twice counts for nothing.
        for (order, now) in [
            (&["c", "b", "a"][..], ["c", "b", "a"]),
            (&["a"], ["a", "c", "b"]),
            (&["gone", "b", "b", "a"], ["b", "a", "c"]),
            (&[], ["b", "a", "c"]),
        ] {
            store.order_browser_profiles(&order.iter().map(|o| id(o)).collect::<Vec<_>>())?;
            assert_eq!(ids(&store)?, now, "{order:?}");
        }
        // A new one is the last, also after others went.
        store.remove_browser_profile(&id("a"))?;
        store.add_browser_profile(&profile("d", "New"))?;
        assert_eq!(ids(&store)?, ["b", "c", "d"]);
        Ok(())
    }

    #[test]
    fn labels_stay_apart_and_ids_name_folders() -> TestResult {
        let store = Store::open_in_memory()?;
        store.add_browser_profile(&profile("a", "Work"))?;
        store.add_browser_profile(&profile("b", "\u{42f}"))?;
        for (name, label) in [("c", "WORK"), ("c", "\u{44f}"), ("../x", "X"), ("", "X")] {
            let refused = store.add_browser_profile(&profile(name, label));
            assert!(matches!(refused, Err(StoreError::Invalid(_))), "{name} {label}");
        }
        assert!(store.add_browser_profile(&profile("a", "Other")).is_err(), "an id is used once");
        assert!(matches!(store.change_browser_profile(&profile("b", "wORk")), Err(StoreError::Invalid(_))));
        store.change_browser_profile(&profile("a", "wORk"))?;
        assert!(matches!(store.change_browser_profile(&profile("c", "New")), Err(StoreError::NotFound(_))));
        assert_eq!(ids(&store)?, ["a", "b"]);
        Ok(())
    }

    #[test]
    fn the_last_one_stays() -> TestResult {
        let store = Store::open_in_memory()?;
        store.add_browser_profile(&profile("a", "Work"))?;
        store.add_browser_profile(&profile("b", "Home"))?;
        store.remove_browser_profile(&id("c"))?;
        store.remove_browser_profile(&id("a"))?;
        store.remove_browser_profile(&id("a"))?;
        assert!(matches!(store.remove_browser_profile(&id("b")), Err(StoreError::Invalid(_))));
        assert_eq!(ids(&store)?, ["b"]);
        Ok(())
    }

    #[test]
    fn a_projects_choice_goes_with_the_project_and_with_the_profile() -> TestResult {
        let store = Store::open_in_memory()?;
        for p in [profile("a", "Work"), profile("b", "Home")] {
            store.add_browser_profile(&p)?;
        }
        let (one, two, three) = (project(&store, "p1")?, project(&store, "p2")?, project(&store, "p3")?);
        assert!(store.project_browser_profiles()?.is_empty());
        for (project, profile) in [(&one, "a"), (&two, "b"), (&three, "a")] {
            store.set_project_browser_profile(project, Some(&id(profile)))?;
        }
        let chosen = || -> Result<Vec<(String, String)>> {
            Ok(store.project_browser_profiles()?.into_iter().map(|(p, b)| (p.0, b.0)).collect())
        };
        let pair = |p: &ProjectId, b: &str| (p.0.clone(), b.to_string());
        assert_eq!(chosen()?, [pair(&one, "a"), pair(&two, "b"), pair(&three, "a")]);
        assert_eq!(store.setting_get("browser.projectProfile.p1")?, Some(json!("a")));
        // Neither of them may be gone.
        for (project, profile) in [(&ProjectId::new("none"), "a"), (&one, "none")] {
            let refused = store.set_project_browser_profile(project, Some(&id(profile)));
            assert!(matches!(refused, Err(StoreError::NotFound(_))), "{project} {profile}");
        }
        // Another one, and none.
        store.set_project_browser_profile(&one, Some(&id("b")))?;
        store.set_project_browser_profile(&two, None)?;
        store.set_project_browser_profile(&two, None)?;
        assert_eq!(chosen()?, [pair(&one, "b"), pair(&three, "a")]);
        // With the profile; not with one that stays.
        store.remove_browser_profile(&id("a"))?;
        assert_eq!(chosen()?, [pair(&one, "b")]);
        assert_eq!(store.setting_get("browser.projectProfile.p3")?, None);
        assert!(store.remove_browser_profile(&id("b")).is_err());
        assert_eq!(chosen()?, [pair(&one, "b")]);
        // With the project; another setting stays.
        store.setting_set("browser.projectProfile", &json!("a"))?;
        store.delete_project(&one)?;
        assert!(chosen()?.is_empty());
        assert_eq!(store.setting_get("browser.projectProfile.p1")?, None);
        assert!(store.setting_get("browser.projectProfile")?.is_some());
        // What is stored and is no choice is none.
        for value in [json!(7), json!("gone"), json!({ "id": "b" })] {
            store.setting_set("browser.projectProfile.p2", &value)?;
            assert!(chosen()?.is_empty(), "{value}");
        }
        Ok(())
    }
}
