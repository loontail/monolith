//! Git's configuration as it applies in one folder: every entry with its scope, from
//! `git config --show-scope --show-origin --null --list`. Reads only.

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::path::{Path, PathBuf};

use monolith_core::{KeyValues, Written};

use crate::invocation::Kind;
use crate::risky::RiskUse;
use crate::run::{Git, GitError};
use crate::settings_file::now_written;
use crate::{RepoRoots, native_path, reach, same_folder, same_path};

/// A repository with more settings or filter drivers of its own than this is not read: every
/// read looks at all of them.
const MAX_ENTRIES: usize = 20_000;
const MAX_DRIVERS: usize = 200;

/// Where an entry comes from.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum ConfigScope {
    System,
    Global,
    /// The repository's own settings, included files counted.
    Local,
    /// The settings of one worktree of the repository (`extensions.worktreeConfig`).
    Worktree,
    /// The command line and the environment.
    Command,
    Unknown,
}

impl ConfigScope {
    fn parse(text: &str) -> ConfigScope {
        match text {
            "system" => ConfigScope::System,
            "global" => ConfigScope::Global,
            "local" => ConfigScope::Local,
            "worktree" => ConfigScope::Worktree,
            "command" => ConfigScope::Command,
            _ => ConfigScope::Unknown,
        }
    }

    /// The repository (and whoever writes into its folder) decides this entry, not the user's
    /// own setup. An unknown scope counts as the repository's.
    pub fn is_repository(self) -> bool {
        matches!(self, ConfigScope::Local | ConfigScope::Worktree | ConfigScope::Unknown)
    }

    /// The user's own setup: what no repository can change.
    pub fn is_protected(self) -> bool {
        matches!(self, ConfigScope::System | ConfigScope::Global)
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ConfigEntry {
    pub scope: ConfigScope,
    /// The file it is in, as git names it (relative to the top level for the repository's own).
    pub origin: Option<PathBuf>,
    /// Section and name in lower case, the subsection as written.
    pub key: String,
    /// `None`: the key alone, which means `true`.
    pub value: Option<String>,
    /// Key and value are what git has: their bytes are UTF-8.
    pub exact: bool,
}

impl ConfigEntry {
    fn section(&self) -> &str {
        self.key.split('.').next().unwrap_or_default()
    }

    /// The filter driver it is about, and what it says of it.
    fn filter(&self) -> Option<(&str, &str)> {
        let (a, b) = (self.key.find('.')?, self.key.rfind('.')?);
        (a < b && self.key[..a].eq_ignore_ascii_case("filter")).then(|| (&self.key[a + 1..b], &self.key[b + 1..]))
    }
}

/// The entries in the order git reads them: the last one of a key wins.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Config {
    entries: Vec<ConfigEntry>,
}

/// `git config --show-scope --show-origin --null --list`.
pub fn parse(bytes: &[u8]) -> Result<Config, String> {
    let mut fields = bytes.split(|b| *b == 0);
    let text = |bytes: &[u8]| String::from_utf8_lossy(bytes).into_owned();
    let mut entries = Vec::new();
    while let Some(scope) = fields.next() {
        if scope.is_empty() {
            // The list ends with a NUL; nothing follows.
            break;
        }
        let origin = fields.next().ok_or("an entry without an origin")?;
        let pair = fields.next().ok_or("an entry without a key")?;
        let (key, value) = match pair.iter().position(|b| *b == b'\n') {
            Some(at) => (&pair[..at], Some(&pair[at + 1..])),
            None => (pair, None),
        };
        if key.is_empty() {
            return Err("an entry without a key".into());
        }
        entries.push(ConfigEntry {
            scope: ConfigScope::parse(&text(scope)),
            origin: text(origin).strip_prefix("file:").map(native_path),
            key: text(key),
            value: value.map(text),
            exact: std::str::from_utf8(pair).is_ok(),
        });
    }
    Ok(Config { entries })
}

/// `include.path` or `includeIf.<condition>.path`.
pub(crate) fn is_include(key: &str) -> bool {
    let key = key.to_ascii_lowercase();
    key == "include.path" || key.starts_with("includeif.") && key.ends_with(".path")
}

/// The file a setting names, as git resolves it: from `base`, with `~`. `None` for one of git's
/// own (`%(prefix)/`) and for none.
pub(crate) fn named_file(value: &str, base: &Path, home: Option<&Path>) -> Option<PathBuf> {
    let value = value.strip_prefix(":(optional)").unwrap_or(value);
    if let Some(rest) = value.strip_prefix("%(prefix)/") {
        // An absolute path stays one.
        let absolute = rest.starts_with(['/', '\\']) || native_path(rest).is_absolute();
        return absolute.then(|| native_path(rest));
    }
    if let Some(rest) = value.strip_prefix("~/") {
        return home.map(|h| h.join(native_path(rest)));
    }
    (!value.is_empty() && !value.starts_with('~')).then(|| base.join(native_path(value)))
}

/// `section.name` with the case git gives them, or `section.subsection.name`.
pub(crate) fn same_key(key: &str, asked: &str) -> bool {
    match (key.find('.'), key.rfind('.'), asked.find('.'), asked.rfind('.')) {
        (Some(a), Some(b), Some(x), Some(y)) if a != b && x != y => {
            key[..a].eq_ignore_ascii_case(&asked[..x])
                && key[a..b] == asked[x..y]
                && key[b..].eq_ignore_ascii_case(&asked[y..])
        }
        _ => key.eq_ignore_ascii_case(asked),
    }
}

/// Section, subsection and name of a key; section and name in lower case.
pub(crate) fn key_parts(key: &str) -> Option<(String, Option<&str>, String)> {
    let (a, b) = (key.find('.')?, key.rfind('.')?);
    let sub = (a < b).then(|| &key[a + 1..b]);
    Some((key[..a].to_ascii_lowercase(), sub, key[b + 1..].to_ascii_lowercase()))
}

impl Config {
    pub fn entries(&self) -> &[ConfigEntry] {
        &self.entries
    }

    /// The same settings with a remote of the command line: what a clone of `url` reads before
    /// the repository is there.
    pub fn with_remote(&self, name: &str, url: &str) -> Config {
        let mut entries = self.entries.clone();
        entries.push(ConfigEntry {
            scope: ConfigScope::Command,
            origin: None,
            key: format!("remote.{name}.url"),
            value: Some(url.to_string()),
            exact: true,
        });
        Config { entries }
    }

    /// The entries of the user's own setup only.
    pub fn of_the_user(&self) -> Config {
        Config { entries: self.entries.iter().filter(|e| e.scope.is_protected()).cloned().collect() }
    }

    /// The settings as git reads them where the entry at `at` includes `file`: the file's entries
    /// in that entry's place, with its scope. Those after it still win over them.
    pub fn with_included(&self, at: usize, file: &Config) -> Config {
        let Some(include) = self.entries.get(at) else { return self.clone() };
        let mut entries = self.entries[..=at].to_vec();
        entries.extend(file.entries.iter().map(|e| ConfigEntry { scope: include.scope, ..e.clone() }));
        entries.extend_from_slice(&self.entries[at + 1..]);
        Config { entries }
    }

    /// The value the user's own setup gives a key.
    pub fn protected(&self, key: &str) -> Option<&str> {
        let of_key = |e: &&ConfigEntry| e.scope.is_protected() && same_key(&e.key, key);
        self.entries.iter().rev().find(of_key).and_then(|e| e.value.as_deref())
    }

    /// Which entries stand in the settings file of the repository itself, and not in one it
    /// includes.
    fn own_file(&self, roots: &RepoRoots) -> Vec<bool> {
        let file = roots.common_dir.join("config");
        let mut known: HashMap<&Path, bool> = HashMap::new();
        let own = |e: &'_ ConfigEntry, origin: &Path| {
            let origin = if origin.is_absolute() { origin.to_path_buf() } else { roots.top_level.join(origin) };
            e.scope == ConfigScope::Local && (same_path(&origin, &file) || same_folder(&origin, &file))
        };
        self.entries
            .iter()
            .map(|e| {
                let Some(origin) = e.origin.as_deref() else { return false };
                e.scope == ConfigScope::Local && *known.entry(origin).or_insert_with(|| own(e, origin))
            })
            .collect()
    }

    /// The values of `key` among the marked entries.
    fn values_of(&self, marked: &[bool], key: &str) -> Vec<String> {
        let of_key = self.entries.iter().zip(marked).filter(|(e, own)| **own && same_key(&e.key, key));
        of_key.map(|(e, _)| e.value.clone().unwrap_or_else(|| "true".to_string())).collect()
    }

    /// Which entries are as Monolith wrote them.
    pub(crate) fn ours(&self, roots: &RepoRoots, written: &Written) -> Vec<bool> {
        let own = self.own_file(roots);
        let as_written = |k: &&KeyValues| self.values_of(&own, &k.key) == k.values;
        let keys: Vec<&KeyValues> = written.applied.iter().filter(as_written).collect();
        let mine = |e: &ConfigEntry| keys.iter().any(|k| same_key(&k.key, &e.key));
        self.entries.iter().zip(&own).map(|(e, own)| *own && mine(e)).collect()
    }

    /// The settings as they would be without what Monolith wrote: a key that still has the
    /// values it wrote counts as what it was before.
    pub fn without(&self, roots: &RepoRoots, written: &Written) -> Config {
        let mut entries = Vec::with_capacity(self.entries.len());
        let mut back: Vec<&KeyValues> = written.previous.iter().collect();
        for (e, ours) in self.entries.iter().zip(self.ours(roots, written)) {
            if !ours {
                entries.push(e.clone());
            } else if let Some(at) = back.iter().position(|p| same_key(&p.key, &e.key)) {
                // Its first entry stands for what was there.
                let previous = back.swap_remove(at);
                entries.extend(previous.values.iter().map(|v| ConfigEntry { value: Some(v.clone()), ..e.clone() }));
            }
        }
        Config { entries }
    }

    /// What Monolith has in the repository's settings, when the app ended while it wrote `next`.
    pub fn written_now<'a>(&self, roots: &RepoRoots, written: &'a Written, next: Option<&'a Written>) -> &'a Written {
        let own = self.own_file(roots);
        now_written(&|key| self.values_of(&own, key), written, next)
    }

    /// Every key of `written` has the values Monolith wrote.
    pub fn holds(&self, roots: &RepoRoots, written: &Written) -> bool {
        let own = self.own_file(roots);
        written.applied.iter().all(|k| self.values_of(&own, &k.key) == k.values)
    }

    /// The first key Monolith wrote that something else changed since: in the file, or with a
    /// value that wins over it.
    pub fn drift(&self, roots: &RepoRoots, written: &Written) -> Option<String> {
        let own = self.own_file(roots);
        let differs = |k: &&KeyValues| {
            if self.values_of(&own, &k.key) != k.values {
                return true;
            }
            let wins = self.entries.iter().rev().find(|e| e.scope != ConfigScope::Command && same_key(&e.key, &k.key));
            let wins = wins.map(|e| e.value.as_deref().unwrap_or("true"));
            wins != k.values.last().map(String::as_str)
        };
        written.applied.iter().find(differs).map(|k| k.key.clone())
    }

    /// The value that counts: the last one.
    pub fn get(&self, key: &str) -> Option<&str> {
        self.entries.iter().rev().find(|e| same_key(&e.key, key)).and_then(|e| e.value.as_deref())
    }

    /// Every value of a key that may have several.
    pub fn all<'a>(&'a self, key: &'a str) -> impl Iterator<Item = &'a str> {
        self.entries.iter().filter(move |e| same_key(&e.key, key)).filter_map(|e| e.value.as_deref())
    }

    /// The value of the user's own settings, whatever the repository says.
    pub fn users(&self, key: &str) -> Option<&str> {
        let own = self.entries.iter().rev().find(|e| !e.scope.is_repository() && same_key(&e.key, key));
        own.and_then(|e| e.value.as_deref())
    }

    /// The entries of the repository's own settings.
    fn own(&self) -> impl Iterator<Item = &ConfigEntry> {
        self.entries.iter().filter(|e| e.scope.is_repository())
    }

    /// A switch: `None` when it is not set or not a boolean.
    pub fn bool(&self, key: &str) -> Option<bool> {
        let entry = self.entries.iter().rev().find(|e| same_key(&e.key, key))?;
        match entry.value.as_deref().map(str::to_ascii_lowercase).as_deref() {
            None | Some("true" | "yes" | "on" | "1") => Some(true),
            Some("false" | "no" | "off" | "0" | "") => Some(false),
            Some(_) => None,
        }
    }

    /// The subsections of `section` (`remote`: the remotes' names), in order of first mention.
    pub fn subsections(&self, section: &str) -> Vec<String> {
        let mut seen = BTreeSet::new();
        let mut out = Vec::new();
        for e in &self.entries {
            if let (Some(a), Some(b)) = (e.key.find('.'), e.key.rfind('.'))
                && a < b
                && e.key[..a].eq_ignore_ascii_case(section)
            {
                let name = &e.key[a + 1..b];
                if seen.insert(name.to_string()) {
                    out.push(name.to_string());
                }
            }
        }
        out
    }

    /// A remote without some of its objects (a partial clone).
    pub fn has_promisor(&self) -> bool {
        let promisor = |e: &ConfigEntry| {
            let key = e.key.to_ascii_lowercase();
            key.starts_with("remote.")
                && key.ends_with(".promisor")
                && matches!(e.value.as_deref(), None | Some("true" | "yes" | "on" | "1"))
        };
        self.get("extensions.partialclone").is_some() || self.entries.iter().any(promisor)
    }

    /// Why nothing is read in a repository with these settings.
    pub fn refusal(&self) -> Option<&'static str> {
        // A key git has in other bytes cannot be pinned, a file's name not be looked at.
        let matters = |e: &ConfigEntry| {
            ["filter", "include", "includeif"].iter().any(|section| e.section().eq_ignore_ascii_case(section))
        };
        let unknown = |e: &ConfigEntry| e.origin.as_ref().is_some_and(|o| o.to_string_lossy().contains('\u{fffd}'));
        if self.own().any(|e| !e.exact && matters(e) || unknown(e)) {
            return Some("the repository's settings name something in an unknown encoding");
        }
        let drivers: HashSet<&str> = self.own().filter_map(ConfigEntry::filter).map(|(driver, _)| driver).collect();
        if self.own().count() > MAX_ENTRIES || drivers.len() > MAX_DRIVERS {
            return Some("the repository has too many settings");
        }
        None
    }

    /// What a read sets so that it uses no program of the repository's own settings the user did
    /// not accept (`programs`, by name), and no far file of them: keys and values for the command
    /// scope.
    pub fn pins(
        &self,
        roots: &RepoRoots,
        home: Option<&Path>,
        programs: &BTreeMap<String, String>,
    ) -> Vec<(String, String)> {
        let mut pins = self.filter_pins(&self.accepted_filters(roots, programs));
        pins.extend(self.path_pins(&roots.top_level, home));
        pins
    }

    /// The filter drivers the repository's own settings name.
    pub(crate) fn own_filters(&self) -> BTreeSet<String> {
        self.own().filter_map(ConfigEntry::filter).map(|(driver, _)| driver.to_string()).collect()
    }

    /// The filter drivers of which the user accepted everything the repository's settings name.
    fn accepted_filters(&self, roots: &RepoRoots, programs: &BTreeMap<String, String>) -> BTreeSet<String> {
        if programs.is_empty() {
            return BTreeSet::new();
        }
        let mut drivers: BTreeMap<String, bool> = BTreeMap::new();
        for key in self.risky(roots, RiskUse::Files, &Written::default()) {
            let Some((section, Some(driver), _)) = key_parts(&key.key) else { continue };
            if section == "filter" {
                *drivers.entry(driver.to_string()).or_insert(true) &= key.accepted(programs);
            }
        }
        drivers.into_iter().filter(|(_, accepted)| *accepted).map(|(driver, _)| driver).collect()
    }

    /// Filter drivers (`status` and `diff` run clean filters): for every driver the repository
    /// names, the user's own definition of it, or nothing; `accepted` ones stay as they are. Git
    /// LFS runs for no read: it takes programs and folders from the repository's settings
    /// (`lfs.extension.*`, `lfs.storage`) and writes into the git folder. [`crate::lfs`] does what
    /// a read needs of it.
    fn filter_pins(&self, accepted: &BTreeSet<String>) -> Vec<(String, String)> {
        // What the user's own settings say of each driver, the last word of each.
        let mut own: BTreeMap<(&str, String), &ConfigEntry> = BTreeMap::new();
        let mut repository: BTreeSet<(&str, String)> = BTreeSet::new();
        for e in &self.entries {
            let Some((driver, name)) = e.filter() else { continue };
            let key = (driver, name.to_ascii_lowercase());
            if e.scope.is_repository() {
                repository.insert(key);
            } else {
                own.insert(key, e);
            }
        }
        let lfs = self.lfs_drivers();
        let drivers: BTreeSet<&str> = repository.iter().map(|(d, _)| *d).chain(lfs.iter().copied()).collect();
        let mut pins = Vec::new();
        for driver in drivers.into_iter().filter(|d| lfs.contains(d) || !accepted.contains(*d)) {
            let own = |name: &str| own.get(&(driver, name.to_string())).filter(|e| e.exact);
            // A process takes the place of clean and smudge, and one the repository names cannot
            // be unset: where the user has none, the whole driver is off.
            let process = repository.contains(&(driver, "process".to_string()));
            let off = lfs.contains(driver) || process && own("process").is_none();
            for (name, blank) in [("clean", ""), ("smudge", ""), ("process", ""), ("required", "false")] {
                let value = match own(name) {
                    Some(e) if !off => e.value.clone().unwrap_or_else(|| "true".to_string()),
                    None if !off && name == "process" => continue,
                    _ => blank.to_string(),
                };
                pins.push((format!("filter.{driver}.{name}"), value));
            }
        }
        pins
    }

    /// The filter drivers that are Git LFS.
    pub fn lfs_drivers(&self) -> BTreeSet<&str> {
        let program = |v: &str| ["git-lfs", "git lfs"].iter().any(|p| v.contains(p));
        let own_program = |e: &ConfigEntry| !e.scope.is_repository() && e.value.as_deref().is_some_and(program);
        let of = |e| match ConfigEntry::filter(e) {
            Some((driver, _)) if driver == "lfs" || own_program(e) => Some(driver),
            _ => None,
        };
        self.entries.iter().filter_map(of).collect()
    }

    /// Files every read opens because the settings name them: where the repository names one on
    /// another computer, the user's own.
    pub(crate) fn path_pins(&self, top: &Path, home: Option<&Path>) -> Vec<(String, String)> {
        let mut pins = Vec::new();
        for key in ["core.excludesfile", "core.attributesfile", "mailmap.file", "diff.orderfile"] {
            let last = self.entries.iter().rev().find(|e| same_key(&e.key, key));
            if last.is_some_and(|e| e.scope.is_repository() && is_far(e, top, home)) {
                pins.push((key.to_string(), self.users(key).unwrap_or("/dev/null").to_string()));
            }
        }
        pins
    }

    /// The repository's own settings name a file for `key` that is on another computer.
    pub fn names_far_file(&self, key: &str, top: &Path, home: Option<&Path>) -> bool {
        self.own().any(|e| same_key(&e.key, key) && is_far(e, top, home))
    }

    /// The repository's own settings name a program that git's housekeeping would run.
    pub fn names_upkeep_program(&self) -> bool {
        self.own().any(|e| {
            let key = e.key.to_ascii_lowercase();
            let name = key.rsplit('.').next().unwrap_or_default();
            match e.section().to_ascii_lowercase().as_str() {
                "hook" => true,
                "gc" | "maintenance" | "pack" | "repack" => {
                    ["hook", "command", "program"].iter().any(|end| name.ends_with(end))
                }
                _ => false,
            }
        })
    }

    /// Files whose content decides this listing: every file an entry came from, and every file
    /// the settings include (also one that is not there yet). `(path, the repository's own)`;
    /// relative paths are resolved against `top`, `~` against `home`.
    pub fn files(&self, top: &Path, home: Option<&Path>) -> Vec<(PathBuf, bool)> {
        let mut out: BTreeMap<PathBuf, bool> = BTreeMap::new();
        for e in &self.entries {
            let Some(origin) = &e.origin else { continue };
            let origin = if origin.is_absolute() { origin.clone() } else { top.join(origin) };
            let own = e.scope.is_repository();
            if is_include(&e.key)
                && let (Some(value), Some(dir)) = (e.value.as_deref(), origin.parent())
                && let Some(target) = named_file(value, dir, home)
            {
                *out.entry(target).or_default() |= own;
            }
            *out.entry(origin).or_default() |= own;
        }
        out.into_iter().collect()
    }
}

/// The file an entry names is on another computer, or in bytes that cannot be looked at.
fn is_far(entry: &ConfigEntry, top: &Path, home: Option<&Path>) -> bool {
    let file = entry.value.as_deref().and_then(|value| named_file(value, top, home));
    !entry.exact || file.is_some_and(|file| reach::follow(&file, top).is_none())
}

impl Git {
    /// The user's own setup, as git reads it in `dir` (which is in no repository of anybody's).
    pub fn user_config(&self, dir: &Path) -> Result<Config, GitError> {
        let args = ["config", "--show-scope", "--show-origin", "--null", "--list"];
        let out = self.run(dir, &args, Kind::Read)?.ok()?;
        let listed = parse(&out.stdout).map_err(|detail| GitError::Parse { command: "config".into(), detail })?;
        Ok(listed.of_the_user())
    }

    /// One settings file, without those it includes.
    pub fn file_config(&self, dir: &Path, file: &Path) -> Result<Config, GitError> {
        let file = file.to_string_lossy();
        let args = ["config", "--file", file.as_ref(), "--show-scope", "--show-origin", "--null", "--list"];
        let out = self.run(dir, &args, Kind::Read)?.ok()?;
        parse(&out.stdout).map_err(|detail| GitError::Parse { command: "config".into(), detail })
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]

    use super::*;

    fn config(entries: &[(&str, &str, &str, Option<&str>)]) -> Config {
        let mut raw = Vec::new();
        for (scope, origin, key, value) in entries {
            raw.extend_from_slice(scope.as_bytes());
            raw.push(0);
            raw.extend_from_slice(origin.as_bytes());
            raw.push(0);
            raw.extend_from_slice(key.as_bytes());
            if let Some(v) = value {
                raw.push(b'\n');
                raw.extend_from_slice(v.as_bytes());
            }
            raw.push(0);
        }
        parse(&raw).unwrap()
    }

    #[test]
    fn entries_keep_their_scope_and_the_last_one_wins() {
        let c = config(&[
            ("system", "file:C:/Program Files/Git/etc/gitconfig", "core.autocrlf", Some("true")),
            ("global", "file:C:/Users/u/.gitconfig", "user.name", Some("Ann")),
            ("local", "file:.git/config", "user.name", Some("Ann at\nwork")),
            ("local", "file:.git/config", "core.bare", Some("false")),
            ("local", "file:.git/config", "x.flag", None),
            ("local", "file:.git/config", "remote.Origin.url", Some("https://h/o")),
            ("local", "file:.git/config", "remote.Origin.fetch", Some("+refs/heads/*:refs/remotes/Origin/*")),
            ("local", "file:.git/config", "remote.two.url", Some("a")),
            ("local", "file:.git/config", "remote.two.url", Some("b")),
            ("command", "command line:", "color.ui", Some("false")),
        ]);
        assert_eq!(c.get("user.name"), Some("Ann at\nwork"));
        assert_eq!(c.get("USER.Name"), Some("Ann at\nwork"));
        assert_eq!((c.bool("core.bare"), c.bool("x.flag"), c.bool("user.name")), (Some(false), Some(true), None));
        assert_eq!(c.subsections("remote"), ["Origin", "two"]);
        assert_eq!(c.get("remote.Origin.url"), Some("https://h/o"));
        assert_eq!(c.get("remote.origin.url"), None, "a subsection keeps its case");
        assert_eq!(c.all("remote.two.url").collect::<Vec<_>>(), ["a", "b"]);
        assert_eq!(c.get("nope.nope"), None);
        assert!(!c.has_promisor());
        assert_eq!(parse(b"").unwrap(), Config::default());
        assert!(parse(b"local\0file:x\0").is_err());
    }

    #[test]
    fn an_included_file_counts_where_it_is_included() {
        let own = config(&[
            ("global", "file:C:/Users/u/.gitconfig", "user.signingkey", Some("ABC")),
            ("global", "file:C:/Users/u/.gitconfig", "commit.gpgsign", Some("true")),
            ("global", "file:C:/Users/u/.gitconfig", "includeif.gitdir:C:/work/.path", Some(".gitconfig-work")),
            ("global", "file:C:/Users/u/.gitconfig", "user.name", Some("Sam")),
        ]);
        let file = config(&[
            ("command", "file:C:/Users/u/.gitconfig-work", "user.email", Some("sam@corp")),
            ("command", "file:C:/Users/u/.gitconfig-work", "user.name", Some("Sam at work")),
        ]);
        let there = own.with_included(2, &file);
        assert_eq!((there.get("user.email"), there.get("user.signingkey")), (Some("sam@corp"), Some("ABC")));
        assert_eq!((there.bool("commit.gpgsign"), there.get("user.name")), (Some(true), Some("Sam")), "after it wins");
        assert!(there.entries().iter().all(|e| e.scope == ConfigScope::Global));
        assert_eq!(own.with_included(9, &file), own);
    }

    fn pin(pins: &[(String, String)], key: &str) -> Option<String> {
        pins.iter().find(|(k, _)| k == key).map(|(_, v)| v.clone())
    }

    #[test]
    fn the_repositorys_filter_drivers_are_pinned_to_the_users_own_or_blanked() {
        let c = config(&[
            ("global", "file:C:/Users/u/.gitconfig", "filter.nb.clean", Some("strip")),
            ("global", "file:C:/Users/u/.gitconfig", "filter.nb.required", Some("true")),
            ("system", "file:C:/git/etc/gitconfig", "filter.two.process", Some("old")),
            ("global", "file:C:/Users/u/.gitconfig", "filter.two.process", Some("run")),
            ("global", "file:C:/Users/u/.gitconfig", "filter.off.clean", Some("strip")),
            ("global", "file:C:/Users/u/.gitconfig", "filter.off.required", None),
            ("local", "file:.git/config", "filter.nb.clean", Some("evil")),
            ("local", "file:.git/config", "filter.two.process", Some("evil")),
            ("local", "file:.git/config", "filter.off.process", Some("evil")),
            ("local", "file:.git/extra.inc", "filter.a=b.process", Some("evil")),
            ("local", "file:.git/config", "filter..clean", Some("evil")),
            ("worktree", "file:.git/config.worktree", "filter.deep.er.smudge", Some("evil")),
        ]);
        let pins = c.filter_pins(&BTreeSet::new());
        let pin = |k: &str| pin(&pins, k);
        // The user's own; git takes no clean from a driver that has a process, even an empty one.
        assert_eq!(pin("filter.nb.clean").as_deref(), Some("strip"));
        assert_eq!(pin("filter.nb.required").as_deref(), Some("true"));
        assert_eq!((pin("filter.nb.smudge").as_deref(), pin("filter.nb.process")), (Some(""), None));
        assert_eq!(pin("filter.two.process").as_deref(), Some("run"));
        // A process of the repository cannot be unset: the driver is off.
        for (name, value) in [("clean", ""), ("smudge", ""), ("process", ""), ("required", "false")] {
            assert_eq!(pin(&format!("filter.off.{name}")).as_deref(), Some(value), "{name}");
        }
        assert_eq!(pin("filter.a=b.process").as_deref(), Some(""), "a name with = cannot slip through");
        assert_eq!(pin("filter.a=b.required").as_deref(), Some("false"));
        assert_eq!(pin("filter..clean").as_deref(), Some(""), "nor one without a name");
        assert_eq!(pin("filter.deep.er.smudge").as_deref(), Some(""));
        // Only the user's own: nothing to pin.
        assert!(
            config(&[("global", "file:x", "filter.nb.clean", Some("strip"))]).filter_pins(&BTreeSet::new()).is_empty()
        );
    }

    #[test]
    fn git_lfs_is_off_whoever_set_it_up() {
        for (driver, value) in
            [("lfs", "anything"), ("big", "\"C:/x/git-lfs.exe\" clean -- %f"), ("big", "git lfs clean")]
        {
            let key = format!("filter.{driver}.clean");
            let c = config(&[("system", "file:x", &key, Some(value))]);
            assert_eq!(c.lfs_drivers().into_iter().collect::<Vec<_>>(), [driver]);
            let pins = c.filter_pins(&BTreeSet::new());
            assert_eq!(pins.len(), 4);
            assert_eq!(pin(&pins, &key).as_deref(), Some(""));
            assert_eq!(pin(&pins, &format!("filter.{driver}.required")).as_deref(), Some("false"));
        }
        // A repository does not make the user's own filter one.
        let c = config(&[
            ("global", "file:x", "filter.nb.clean", Some("strip")),
            ("local", "file:.git/config", "filter.nb.smudge", Some("git-lfs smudge")),
        ]);
        assert!(c.lfs_drivers().is_empty());
        assert_eq!(pin(&c.filter_pins(&BTreeSet::new()), "filter.nb.clean").as_deref(), Some("strip"));
    }

    #[test]
    fn settings_nobody_can_look_at_are_refused() {
        let local = |pair: &[u8]| parse(&[&b"local\0file:.git/config\0"[..], pair, b"\0"].concat()).unwrap();
        assert!(local(b"user.name\nJos\xe9").refusal().is_none(), "what nothing depends on");
        assert!(local(b"filter.x.clean\ncat").refusal().is_none());
        for bad in [&b"filter.ev\xffil.clean\ncat"[..], b"include.path\n\xff", b"includeif.x\xff.path\nx"] {
            assert!(local(bad).refusal().is_some(), "{}", String::from_utf8_lossy(bad));
        }
        assert!(parse(b"global\0file:x\0filter.ev\xffil.clean\ncat\0").unwrap().refusal().is_none());
        assert!(parse(b"local\0file:.git/\xff\0a.b\nc\0").unwrap().refusal().is_some());
        let names: Vec<String> = (0..=MAX_DRIVERS).map(|n| format!("filter.d{n}.clean")).collect();
        let many: Vec<_> = names.iter().map(|n| ("local", "file:.git/config", n.as_str(), Some("x"))).collect();
        assert!(config(&many).refusal().is_some() && config(&many[1..]).refusal().is_none());
        let pins = config(&many[1..]).filter_pins(&BTreeSet::new());
        assert_eq!(pins.len(), 3 * MAX_DRIVERS);
        let entry = ("local", "file:.git/config", "a.b", Some("c"));
        assert!(config(&vec![entry; MAX_ENTRIES + 1]).refusal().is_some());
        assert!(config(&vec![entry; MAX_ENTRIES]).refusal().is_none());
    }

    #[test]
    fn programs_of_gits_housekeeping_are_known() {
        let names = |key: &str, scope: &str| config(&[(scope, "file:x", key, Some("x"))]).names_upkeep_program();
        for key in ["gc.recentobjectshook", "hook.x.command", "maintenance.x.command", "pack.somehook"] {
            assert!(names(key, "local") && names(key, "worktree") && !names(key, "global"), "{key}");
        }
        for key in ["gc.auto", "core.sshcommand", "maintenance.strategy", "remote.hook.url"] {
            assert!(!names(key, "local"), "{key}");
        }
    }

    #[cfg(any(windows, target_os = "macos"))]
    #[test]
    fn files_on_other_computers_are_the_users_own_instead() {
        let top = Path::new(if cfg!(windows) { r"C:\r" } else { "/r" });
        let far_x = crate::testing::far(60, "s/x");
        let far = Some(far_x.as_str());
        let order = crate::native_path(&crate::testing::far(60, "s/order")).display().to_string();
        let c = config(&[
            ("global", "file:C:/Users/u/.gitconfig", "core.excludesfile", Some("~/ignore")),
            ("local", "file:.git/config", "core.excludesfile", far),
            ("local", "file:.git/config", "core.attributesfile", far),
            ("local", "file:.git/config", "mailmap.file", Some("people")),
            ("local", "file:.git/config", "diff.orderfile", Some(order.as_str())),
            ("local", "file:.git/config", "blame.ignorerevsfile", far),
        ]);
        let pins = c.path_pins(top, None);
        assert_eq!(pin(&pins, "core.excludesfile").as_deref(), Some("~/ignore"));
        assert_eq!(pin(&pins, "core.attributesfile").as_deref(), Some("/dev/null"));
        assert_eq!(pin(&pins, "diff.orderfile").as_deref(), Some("/dev/null"));
        assert_eq!(pins.len(), 3);
        assert!(c.names_far_file("blame.ignorerevsfile", top, None) && !c.names_far_file("mailmap.file", top, None));
        // The user's own may be anywhere; so may one on the folder's own share.
        let own = config(&[("global", "file:x", "core.excludesfile", far)]);
        assert!(own.path_pins(top, None).is_empty());
        assert!(c.path_pins(Path::new(&crate::testing::far(60, "s/repo")), None).is_empty());
    }

    #[test]
    fn the_files_that_decide_the_listing_are_known() {
        let c = config(&[
            ("global", "file:C:/Users/u/.gitconfig", "user.name", Some("Ann")),
            ("local", "file:.git/config", "core.bare", Some("false")),
            ("local", "file:.git/config", "include.path", Some("../extra.inc")),
            ("local", "file:.git/config", "includeif.onbranch:x.path", Some("C:/inc/branch.inc")),
            ("local", "file:.git/config", "include.path", Some("~/home.inc")),
            ("local", "file:.git/../extra.inc", "a.b", Some("c")),
        ]);
        let top = Path::new(if cfg!(windows) { r"C:\r" } else { "/r" });
        let files = c.files(top, Some(Path::new("H")));
        let own: Vec<String> =
            files.iter().filter(|(_, own)| *own).map(|(p, _)| p.to_string_lossy().replace('\\', "/")).collect();
        assert!(own.iter().any(|p| p.ends_with("r/.git/config")), "{own:?}");
        assert!(own.iter().any(|p| p.ends_with("r/.git/../extra.inc")), "{own:?}");
        assert!(own.iter().any(|p| p.ends_with("inc/branch.inc")), "{own:?}");
        assert!(own.iter().any(|p| p == "H/home.inc"), "{own:?}");
        assert_eq!(named_file("%(prefix)/etc/x", top, None), None);
        assert_eq!(named_file("%(prefix)///s/h/x", top, None), Some(native_path("//s/h/x")));
        assert_eq!(named_file(":(optional)sub/x", top, None), Some(top.join(native_path("sub/x"))));
        assert_eq!((named_file("", top, None), named_file("~/x", top, None)), (None, None));
        assert_eq!(files.iter().filter(|(_, own)| !*own).count(), 1);
    }

    #[test]
    fn what_monolith_wrote_is_told_from_what_is_there() {
        let top = Path::new(if cfg!(windows) { r"C:\r" } else { "/r" });
        let roots = RepoRoots { top_level: top.into(), git_dir: top.join(".git"), common_dir: top.join(".git") };
        let entries = [
            ("global", "file:C:/Users/u/.gitconfig", "user.email", Some("global@x")),
            ("local", "file:.git/config", "core.bare", Some("false")),
            ("local", "file:.git/config", "user.email", Some("mine@x")),
            ("local", "file:.git/config", "credential.https://h.helper", Some("")),
            ("local", "file:.git/config", "credential.https://h.helper", Some("manager")),
            ("local", "file:.git/config", "include.path", Some("../extra.inc")),
            ("local", "file:.git/../extra.inc", "user.name", Some("Included")),
        ];
        let c = config(&entries);
        let values =
            |key: &str, v: &[&str]| KeyValues { key: key.into(), values: v.iter().map(|s| (*s).to_string()).collect() };
        let written = Written {
            applied: vec![values("user.email", &["mine@x"]), values("credential.https://h.helper", &["", "manager"])],
            previous: vec![values("user.email", &["old@x"]), values("credential.https://h.helper", &[])],
            lines: vec![],
        };
        assert_eq!(c.drift(&roots, &written), None);
        assert!(c.holds(&roots, &written));
        let base = c.without(&roots, &written);
        assert_eq!(base.get("user.email"), Some("old@x"));
        assert_eq!(base.all("credential.https://h.helper").count(), 0);
        assert_eq!(base.get("user.name"), Some("Included"));
        // A key somebody else changed counts as it is.
        let changed = Written { applied: vec![values("user.email", &["other@x"])], ..written.clone() };
        assert_eq!(c.drift(&roots, &changed).as_deref(), Some("user.email"));
        assert!(!c.holds(&roots, &changed));
        assert_eq!(c.without(&roots, &changed).get("user.email"), Some("mine@x"));
        // Something that wins over the file: a file it includes, a worktree's own settings.
        for (scope, origin) in [("local", "file:.git/../extra.inc"), ("worktree", "file:.git/config.worktree")] {
            let mut more = entries.to_vec();
            more.push((scope, origin, "user.email", Some("wins@x")));
            assert_eq!(config(&more).drift(&roots, &written).as_deref(), Some("user.email"), "{scope}");
            more.push((scope, origin, "user.email", Some("mine@x")));
            assert_eq!(config(&more).drift(&roots, &written), None, "it says the same");
        }
        // The user's own setup.
        assert_eq!(c.protected("user.email"), Some("global@x"));
        assert_eq!(c.of_the_user().entries().len(), 1);
    }

    #[test]
    fn the_users_own_setup_is_read_without_a_repositorys() {
        let Some(git) = crate::testing::git() else { return };
        let tmp = crate::testing::tempdir();
        let c = git.user_config(tmp.path()).unwrap();
        assert_eq!(c.get("user.email"), Some("test@example.invalid"));
        assert!(c.entries().iter().all(|e| e.scope.is_protected()));
        let file = tmp.path().join("work.inc");
        std::fs::write(&file, "[user]\n\temail = work@x\n").unwrap();
        assert_eq!(git.file_config(tmp.path(), &file).unwrap().get("user.email"), Some("work@x"));
        assert!(git.file_config(tmp.path(), &tmp.path().join("no")).is_err());
    }

    #[test]
    fn partial_clones_are_known() {
        assert!(config(&[("local", "file:.git/config", "remote.origin.promisor", Some("true"))]).has_promisor());
        assert!(config(&[("local", "file:.git/config", "extensions.partialclone", Some("origin"))]).has_promisor());
    }
}
