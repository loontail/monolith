//! Git's configuration as it applies in one folder: every entry with its scope, from
//! `git config --show-scope --show-origin --null --list`. Reads only.

use std::collections::{BTreeSet, HashMap};
use std::path::{Path, PathBuf};

use monolith_core::{KeyValues, Written};

use crate::invocation::Kind;
use crate::run::{Git, GitError};
use crate::settings_file::now_written;
use crate::{RepoRoots, native_path, same_folder, same_path};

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
}

/// The entries in the order git reads them: the last one of a key wins.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Config {
    entries: Vec<ConfigEntry>,
}

/// `git config --show-scope --show-origin --null --list`.
pub fn parse(bytes: &[u8]) -> Result<Config, String> {
    let mut fields = bytes.split(|b| *b == 0).map(|f| String::from_utf8_lossy(f).into_owned());
    let mut entries = Vec::new();
    while let Some(scope) = fields.next() {
        if scope.is_empty() {
            // The list ends with a NUL; nothing follows.
            break;
        }
        let origin = fields.next().ok_or("an entry without an origin")?;
        let pair = fields.next().ok_or("an entry without a key")?;
        let (key, value) = match pair.split_once('\n') {
            Some((k, v)) => (k.to_string(), Some(v.to_string())),
            None => (pair, None),
        };
        if key.is_empty() {
            return Err("an entry without a key".into());
        }
        entries.push(ConfigEntry {
            scope: ConfigScope::parse(&scope),
            origin: origin.strip_prefix("file:").map(native_path),
            key,
            value,
        });
    }
    Ok(Config { entries })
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

    /// The entries of the user's own setup only.
    pub fn of_the_user(&self) -> Config {
        Config { entries: self.entries.iter().filter(|e| e.scope.is_protected()).cloned().collect() }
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
        self.get("extensions.partialclone").is_some()
            || self.subsections("remote").iter().any(|r| self.bool(&format!("remote.{r}.promisor")) == Some(true))
    }

    /// What a read sets so that no filter driver of the repository's own settings runs
    /// (`status` and `diff` run clean filters): for every driver the repository names, the
    /// user's own definition of it, or nothing. Keys and values for the command scope.
    pub fn filter_pins(&self) -> Vec<(String, String)> {
        let mut drivers: Vec<&str> = Vec::new();
        for e in self.entries.iter().filter(|e| e.scope.is_repository()) {
            if let (Some(a), Some(b)) = (e.key.find('.'), e.key.rfind('.'))
                && a < b
                && e.key[..a].eq_ignore_ascii_case("filter")
                && !drivers.contains(&&e.key[a + 1..b])
            {
                drivers.push(&e.key[a + 1..b]);
            }
        }
        let mut pins = Vec::new();
        for driver in drivers {
            for (name, blank) in [("clean", ""), ("smudge", ""), ("process", ""), ("required", "false")] {
                let key = format!("filter.{driver}.{name}");
                let own = self.entries.iter().rev().find(|e| !e.scope.is_repository() && same_key(&e.key, &key));
                let value = match own {
                    Some(e) => e.value.clone().unwrap_or_else(|| "true".to_string()),
                    None => blank.to_string(),
                };
                pins.push((key, value));
            }
        }
        pins
    }

    /// Files whose content decides this listing: every file an entry came from, and every file
    /// the repository's own settings include (also one that is not there yet).
    /// `(path, the repository's own)`; relative paths are resolved against `top`, `~` against
    /// `home`.
    pub fn files(&self, top: &Path, home: Option<&Path>) -> Vec<(PathBuf, bool)> {
        let mut out: Vec<(PathBuf, bool)> = Vec::new();
        let mut add = |path: PathBuf, own: bool| {
            if !out.iter().any(|(p, _)| *p == path) {
                out.push((path, own));
            }
        };
        for e in &self.entries {
            let Some(origin) = &e.origin else { continue };
            let origin = if origin.is_absolute() { origin.clone() } else { top.join(origin) };
            let own = e.scope.is_repository();
            let include = same_key(&e.key, "include.path")
                || e.key.to_ascii_lowercase().starts_with("includeif.")
                    && e.key.to_ascii_lowercase().ends_with(".path");
            if include && let Some(value) = e.value.as_deref() {
                let target = native_path(value);
                if let Some(rest) = value.strip_prefix("~/") {
                    if let Some(home) = home {
                        add(home.join(native_path(rest)), own);
                    }
                } else if target.is_absolute() {
                    add(target, own);
                } else if let Some(dir) = origin.parent() {
                    add(dir.join(target), own);
                }
            }
            add(origin, own);
        }
        out
    }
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
    fn the_repositorys_filter_drivers_are_pinned_to_the_users_own_or_blanked() {
        let c = config(&[
            ("global", "file:C:/Users/u/.gitconfig", "filter.lfs.clean", Some("git-lfs clean -- %f")),
            ("global", "file:C:/Users/u/.gitconfig", "filter.lfs.required", Some("true")),
            ("local", "file:.git/config", "filter.lfs.clean", Some("evil")),
            ("local", "file:.git/extra.inc", "filter.a=b.process", Some("evil")),
            ("worktree", "file:.git/config.worktree", "filter.deep.er.smudge", Some("evil")),
        ]);
        let pins = c.filter_pins();
        let pin = |k: &str| pins.iter().find(|(key, _)| key == k).map(|(_, v)| v.as_str());
        assert_eq!(pin("filter.lfs.clean"), Some("git-lfs clean -- %f"));
        assert_eq!(pin("filter.lfs.required"), Some("true"));
        assert_eq!(pin("filter.lfs.smudge"), Some(""));
        assert_eq!(pin("filter.a=b.process"), Some(""), "a name with = cannot slip through");
        assert_eq!(pin("filter.a=b.required"), Some("false"));
        assert_eq!(pin("filter.deep.er.smudge"), Some(""));
        assert_eq!(pins.len(), 12);
        // Only the user's own: nothing to pin.
        assert!(config(&[("global", "file:x", "filter.lfs.clean", Some("git-lfs"))]).filter_pins().is_empty());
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
        let tmp = tempfile::tempdir().unwrap();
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
