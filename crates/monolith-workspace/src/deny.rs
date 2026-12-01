//! The deny list (hard constraint 2). A path is denied when it is:
//!
//! - inside Monolith's data root, except its ordinary user files (the worktrees, the accounts'
//!   skills, agents, commands, rules and instructions) and the attachments root of the chat that
//!   asks;
//! - inside a denied tree (the vendor's application folders: [`vendor_trees`]);
//! - a protected entry of a profile config folder (the vendor's skip list, relative to the
//!   folder: credentials, account files, `backups/`, `remote-settings`, `policy-limits`, IDE
//!   locks); skills, agents and the rest of the folder stay visible;
//! - `.config.json` directly inside the user's home (and in config folders, by the skip list),
//!   but nowhere else, so ordinary project files keep the name;
//! - any path with a component that starts with a credential name (`.credentials.json`,
//!   `.claude.json`, `.oauth_refresh.lock`), wherever it is.
//!
//! The rules hold both the paths as given and, for those that exist, their final paths, so
//! a data root reached through a junction or an 8.3 name is still recognized.

use std::path::{Path, PathBuf};
use std::sync::Arc;

use crate::paths;

/// The vendor's skip list: true when a path relative to a config folder (with `/`) is one
/// of its protected entries.
pub type ConfigEntryProtected = Arc<dyn Fn(&Path) -> bool + Send + Sync>;

/// What the shell knows about protected places; [`DenyRules::resolve`] makes it
/// comparable.
#[derive(Clone)]
pub struct DenyRulesSpec {
    /// `MONOLITH_HOME`.
    pub data_root: PathBuf,
    /// Folders and files inside the data root that are ordinary user files (the worktrees, an
    /// account's skills). One that is a link leads nowhere else.
    pub data_root_allowed: Vec<PathBuf>,
    /// Trees denied whole ([`vendor_trees`]: `%APPDATA%\Anthropic`, on macOS the
    /// vendor's folders in `~/Library/Application Support`).
    pub denied_trees: Vec<PathBuf>,
    /// Profile config folders (`.claude` in [`user_home`], each profile's `CLAUDE_CONFIG_DIR`).
    pub config_dirs: Vec<PathBuf>,
    /// The user's home folder ([`user_home`]): `.config.json` right inside it is denied.
    pub user_home: Option<PathBuf>,
    /// Names denied anywhere, matched as component prefixes, case-insensitively.
    pub names_anywhere: Vec<String>,
    /// The skip list for paths inside `config_dirs`.
    pub config_entry_protected: ConfigEntryProtected,
    /// Trees that are read but never written: the machine's managed-settings folder.
    pub view_only_trees: Vec<PathBuf>,
}

/// One place, in its given and (when it exists) final forms.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
struct Place {
    forms: Vec<Vec<String>>,
}

impl Place {
    fn new(path: &Path) -> Place {
        let mut forms = Vec::new();
        if let Some(s) = path.to_str() {
            let c = paths::comps(s);
            if !c.is_empty() {
                forms.push(c);
            }
        }
        if let Some(v) = paths::verbatim(path)
            && let Some(f) = final_form(&v)
        {
            let c = paths::comps(&f);
            if !forms.contains(&c) {
                forms.push(c);
            }
        }
        Place { forms }
    }

    /// `path`, which lies in this place, as it is named in each of the place's forms: a link in its
    /// stead is not followed.
    fn inner(&self, path: &Path) -> Place {
        let Some(given) = path.to_str().map(paths::comps) else { return Place::default() };
        let Some(rel) = self.prefix_in(&given).map(|n| &given[n..]) else { return Place::default() };
        Place { forms: self.forms.iter().map(|f| f.iter().chain(rel).cloned().collect()).collect() }
    }

    /// The length of the matching prefix, when `path` lies in this place.
    fn prefix_in(&self, path: &[String]) -> Option<usize> {
        self.forms.iter().find(|f| paths::within(path, f)).map(Vec::len)
    }
}

fn final_form(verbatim: &str) -> Option<String> {
    let h = crate::os::open_meta(verbatim, false).ok()?;
    crate::os::final_path(&h).ok()
}

/// The user's home folder: `%USERPROFILE%` on Windows, `$HOME` on macOS and Linux. Its
/// `.claude` folder is the default profile config folder and `.config.json` right inside it is
/// denied.
pub fn user_home() -> Option<PathBuf> {
    #[cfg(windows)]
    let name = "USERPROFILE";
    #[cfg(not(windows))]
    let name = "HOME";
    std::env::var_os(name).filter(|v| !v.is_empty()).map(PathBuf::from)
}

/// The vendor's application folders for this user, denied whole (hard constraint 2): on
/// Windows `%APPDATA%\Anthropic`; on macOS `Anthropic` in `~/Library/Application Support` (the
/// same place there) and `Claude` beside it (the vendor's desktop app keeps its account data
/// there). None is known on Linux.
pub fn vendor_trees() -> Vec<PathBuf> {
    #[cfg(windows)]
    {
        std::env::var_os("APPDATA")
            .filter(|v| !v.is_empty())
            .map(|a| PathBuf::from(a).join("Anthropic"))
            .into_iter()
            .collect()
    }
    #[cfg(target_os = "macos")]
    {
        let support = user_home().map(|h| h.join("Library").join("Application Support"));
        support.into_iter().flat_map(|s| [s.join("Anthropic"), s.join("Claude")]).collect()
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        Vec::new()
    }
}

/// The resolved rules.
#[derive(Clone)]
pub struct DenyRules {
    data_root: Place,
    data_root_allowed: Vec<Place>,
    denied_trees: Vec<Place>,
    config_dirs: Vec<Place>,
    user_home: Option<Place>,
    names_anywhere: Vec<String>,
    config_entry_protected: ConfigEntryProtected,
    view_only_trees: Vec<Place>,
}

impl std::fmt::Debug for DenyRules {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        // Paths stay out of debug output too.
        f.debug_struct("DenyRules")
            .field("denied_trees", &self.denied_trees.len())
            .field("config_dirs", &self.config_dirs.len())
            .field("names_anywhere", &self.names_anywhere.len())
            .finish_non_exhaustive()
    }
}

/// `.config.json`, denied right inside the user's home.
const HOME_CONFIG_JSON: &str = ".CONFIG.JSON";

impl DenyRules {
    /// Makes the rules comparable: each path in its given form and, when it exists, its
    /// final form. Call it again when a profile is added (its config folder joins).
    pub fn resolve(spec: &DenyRulesSpec) -> DenyRules {
        let data_root = Place::new(&spec.data_root);
        DenyRules {
            data_root_allowed: spec.data_root_allowed.iter().map(|p| data_root.inner(p)).collect(),
            data_root,
            denied_trees: spec.denied_trees.iter().map(|p| Place::new(p)).collect(),
            config_dirs: spec.config_dirs.iter().map(|p| Place::new(p)).collect(),
            user_home: spec.user_home.as_deref().map(Place::new),
            names_anywhere: spec.names_anywhere.iter().map(|n| paths::fold(n)).filter(|n| !n.is_empty()).collect(),
            config_entry_protected: Arc::clone(&spec.config_entry_protected),
            view_only_trees: spec.view_only_trees.iter().map(|p| Place::new(p)).collect(),
        }
    }

    /// The same protected places and names (the skip list is the adapter's one function):
    /// what was built under `other` still holds under these rules.
    pub fn same_places(&self, other: &DenyRules) -> bool {
        self.data_root == other.data_root
            && self.data_root_allowed == other.data_root_allowed
            && self.denied_trees == other.denied_trees
            && self.config_dirs == other.config_dirs
            && self.user_home == other.user_home
            && self.names_anywhere == other.names_anywhere
            && self.view_only_trees == other.view_only_trees
    }

    /// A component is (or starts with) a credential name.
    pub fn is_protected_name(&self, component: &str) -> bool {
        let up = paths::fold(component);
        self.names_anywhere.iter().any(|n| up.starts_with(n.as_str()))
    }

    /// A path inside an archive names a credential or account file.
    pub fn is_protected_entry(&self, path: &str) -> bool {
        path.split(['/', '\\']).any(|c| self.is_protected_name(c))
    }

    /// Whether `path` (from [`paths::comps`]) is denied. `exempt`: the attachments roots of
    /// the asking chat, which may lie inside the data root. `original` is the same path in
    /// its original case (for the skip list, which compares case-insensitively itself).
    pub fn is_denied(&self, path: &[String], exempt: &[&[String]]) -> bool {
        // Component 0 is the drive or `UNC`.
        if path.iter().skip(1).any(|c| self.names_anywhere.iter().any(|n| c.starts_with(n.as_str()))) {
            return true;
        }
        if self.data_root.prefix_in(path).is_some()
            && !self.data_root_allowed.iter().any(|a| a.prefix_in(path).is_some())
            && !exempt.iter().any(|e| paths::within(path, e))
        {
            return true;
        }
        if self.denied_trees.iter().any(|t| t.prefix_in(path).is_some()) {
            return true;
        }
        for dir in &self.config_dirs {
            if let Some(n) = dir.prefix_in(path)
                && n < path.len()
            {
                let rel = path[n..].join("/").to_lowercase();
                if (self.config_entry_protected)(Path::new(&rel)) {
                    return true;
                }
            }
        }
        if let Some(home) = &self.user_home
            && path.last().is_some_and(|n| n == HOME_CONFIG_JSON)
            && home.forms.iter().any(|f| f.len() + 1 == path.len() && paths::within(path, f))
        {
            return true;
        }
        false
    }

    /// `path` lies in a view-only tree (the managed-settings folder): never written.
    pub fn in_view_only_tree(&self, path: &[String]) -> bool {
        self.view_only_trees.iter().any(|t| t.prefix_in(path).is_some())
    }

    /// A protected place (the data root, a denied or view-only tree, a config folder) lies
    /// inside the folder `path`, or is it: moving or deleting the folder would take it along.
    pub fn holds_protected_place(&self, path: &[String]) -> bool {
        std::iter::once(&self.data_root)
            .chain(&self.denied_trees)
            .chain(&self.config_dirs)
            .chain(&self.view_only_trees)
            .any(|place| place.forms.iter().any(|f| paths::within(f, path)))
    }

    /// Whether an entry right inside the folder `dir` can be denied by its path rather than
    /// only by its name (the walks in `walk.rs`): a protected place lies at or below `dir`, `dir` is
    /// inside a config folder (its skip list), or `dir` is the user's home (`.config.json`).
    /// Everywhere else [`DenyRules::is_protected_name`] decides alone, so a walk of a large
    /// tree does not build every entry's path.
    pub fn may_deny_below(&self, dir: &[String]) -> bool {
        self.holds_protected_place(dir)
            || self.config_dirs.iter().any(|d| d.prefix_in(dir).is_some())
            || self.data_root.prefix_in(dir).is_some()
            || self.user_home.as_ref().is_some_and(|h| h.forms.iter().any(|f| f.as_slice() == dir))
    }

    /// The data root contains `path` (roots other than attachments may not live there).
    pub fn in_data_root(&self, path: &[String]) -> bool {
        self.data_root.prefix_in(path).is_some() && !self.data_root_allowed.iter().any(|a| a.prefix_in(path).is_some())
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    /// A test path written the Windows way in this OS's form: `Q:\a\b` as it is on Windows,
    /// `/q/a/b` on Unix.
    fn form(p: &str) -> String {
        #[cfg(windows)]
        return p.to_string();
        #[cfg(unix)]
        {
            let p = p.strip_prefix(r"\\?\").unwrap_or(p);
            let rest = if p.get(..3).is_some_and(|d| d.eq_ignore_ascii_case(r"Q:\")) { &p[3..] } else { p };
            format!("/q/{}", rest.replace('\\', "/"))
        }
    }

    fn at(p: &str) -> PathBuf {
        PathBuf::from(form(p))
    }

    fn c(p: &str) -> Vec<String> {
        paths::comps(&form(p))
    }

    /// The skip list as the vendor adapter defines it (profiles::is_protected_entry), for
    /// tests only.
    pub fn skip_list() -> ConfigEntryProtected {
        Arc::new(|rel: &Path| {
            let p = rel.to_string_lossy().replace('\\', "/").to_lowercase();
            [".credentials.json", ".claude.json", ".config.json", "backups/", "remote-settings", "policy-limits"]
                .iter()
                .any(|pre| p.starts_with(pre) || (pre.ends_with('/') && p == pre.trim_end_matches('/')))
                || (p.starts_with("ide/") && p.ends_with(".lock"))
        })
    }

    fn rules() -> DenyRules {
        DenyRules::resolve(&DenyRulesSpec {
            data_root: at(r"Q:\dh"),
            data_root_allowed: vec![at(r"Q:\dh\worktrees")],
            denied_trees: vec![at(r"Q:\u\AppData\Roaming\Vendor")],
            config_dirs: vec![at(r"Q:\u\.claude")],
            user_home: Some(at(r"Q:\u")),
            names_anywhere: vec![".credentials.json".into(), ".claude.json".into(), ".oauth_refresh.lock".into()],
            config_entry_protected: skip_list(),
            view_only_trees: vec![at(r"Q:\Program Files\Vendor")],
        })
    }

    #[test]
    fn view_only_trees_and_folders_that_hold_protected_places() {
        let r = rules();
        assert!(r.in_view_only_tree(&c(r"Q:\Program Files\Vendor\managed-settings.json")));
        assert!(!r.in_view_only_tree(&c(r"Q:\Program Files\Other\x.json")));
        for folder in [r"Q:\u", r"Q:\", r"Q:\dh", r"Q:\u\AppData", r"Q:\Program Files"] {
            assert!(r.holds_protected_place(&c(folder)), "{folder}");
        }
        for folder in [r"Q:\proj", r"Q:\dh\worktrees\w1\src", r"Q:\u\Documents"] {
            assert!(!r.holds_protected_place(&c(folder)), "{folder}");
        }
    }

    #[test]
    fn only_folders_near_a_protected_place_need_path_checks() {
        let r = rules();
        for dir in [r"Q:\u", r"Q:\u\.claude", r"Q:\u\.claude\skills", r"Q:\", r"Q:\dh", r"Q:\dh\worktrees\w1"] {
            assert!(r.may_deny_below(&c(dir)), "{dir}");
        }
        for dir in [r"Q:\proj", r"Q:\proj\src", r"Q:\u\Documents\x"] {
            assert!(!r.may_deny_below(&c(dir)), "{dir}");
        }
        // The promise: wherever it says no, no entry of the folder is denied but by its name.
        for (dir, name) in [(r"Q:\proj", "a.rs"), (r"Q:\proj\src", ".config.json"), (r"Q:\u\Documents\x", "backups")] {
            let mut p = c(dir);
            p.push(paths::fold(name));
            assert!(!r.is_denied(&p, &[]), "{dir} {name}");
        }
    }

    fn denied(r: &DenyRules, p: &str) -> bool {
        r.is_denied(&c(p), &[])
    }

    #[test]
    fn credential_names_are_denied_anywhere_in_any_case() {
        let r = rules();
        for p in [
            r"Q:\proj\.credentials.json",
            r"Q:\proj\.CREDENTIALS.JSON",
            r"Q:\proj\.Credentials.Json.tmp.123",
            r"Q:\proj\sub\.claude.json",
            r"Q:\proj\.claude.json.backup\x",
            r"Q:\proj\.oauth_refresh.lock",
            r"\\?\Q:\proj\.claude.JSON",
        ] {
            assert!(denied(&r, p), "{p}");
        }
        for p in [r"Q:\proj\credentials.json", r"Q:\proj\.claude\settings.json", r"Q:\proj\x.claude.json"] {
            assert!(!denied(&r, p), "{p}");
        }
    }

    #[test]
    fn the_data_root_is_denied_except_worktrees_and_the_exempt_attachments() {
        let r = rules();
        assert!(denied(&r, r"Q:\dh"));
        assert!(denied(&r, r"Q:\DH\db\monolith.sqlite"));
        assert!(denied(&r, r"q:\dh\attachments\p\s\a.png"));
        assert!(!denied(&r, r"Q:\dh\worktrees\abc\src\main.rs"));
        assert!(!denied(&r, r"Q:\dhx\file"));
        let own = c(r"Q:\dh\attachments\p\s");
        assert!(!r.is_denied(&c(r"Q:\dh\attachments\p\s\a.png"), &[&own]));
        assert!(r.is_denied(&c(r"Q:\dh\attachments\p\other\a.png"), &[&own]));
        assert!(r.in_data_root(&c(r"Q:\dh\x")));
        assert!(!r.in_data_root(&c(r"Q:\dh\worktrees\x")));
    }

    /// Places and single files of the data root may be allowed; a name outside it allows nothing.
    #[test]
    fn single_files_of_the_data_root_can_be_allowed() {
        let mut spec = DenyRulesSpec {
            data_root: at(r"Q:\dh"),
            data_root_allowed: vec![at(r"Q:\dh\profiles\p\claude\CLAUDE.md"), at(r"Q:\dh\profiles\p\claude\skills")],
            denied_trees: vec![],
            config_dirs: vec![at(r"Q:\dh\profiles\p\claude")],
            user_home: None,
            names_anywhere: vec![".credentials.json".into()],
            config_entry_protected: skip_list(),
            view_only_trees: vec![],
        };
        let r = DenyRules::resolve(&spec);
        for p in [r"Q:\dh\profiles\p\claude\CLAUDE.md", r"Q:\dh\profiles\p\claude\skills\x\SKILL.md"] {
            assert!(!denied(&r, p), "{p}");
            assert!(!r.in_data_root(&c(p)), "{p}");
        }
        for p in [
            r"Q:\dh\profiles\p\claude",
            r"Q:\dh\profiles\p\claude\settings.json",
            r"Q:\dh\profiles\p\claude\CLAUDE.md.bak",
            r"Q:\dh\profiles\p\claude\skills\.credentials.json",
            r"Q:\dh\profiles\q\claude\CLAUDE.md",
        ] {
            assert!(denied(&r, p), "{p}");
        }
        spec.data_root_allowed = vec![at(r"Q:\"), at(r"Q:\elsewhere")];
        assert!(denied(&DenyRules::resolve(&spec), r"Q:\dh\x"));
    }

    #[test]
    fn config_folders_use_the_skip_list_and_home_config_json_is_denied() {
        let r = rules();
        for p in [
            r"Q:\u\.claude\.credentials.json",
            r"Q:\u\.claude\backups\b1",
            r"Q:\u\.claude\backups",
            r"Q:\u\.claude\remote-settings.json",
            r"Q:\u\.claude\policy-limits.json",
            r"Q:\u\.claude\.config.json",
            r"Q:\u\.claude\ide\1234.lock",
            r"Q:\u\.config.json",
            r"Q:\u\AppData\Roaming\Vendor",
            r"Q:\u\AppData\Roaming\vendor\x.json",
        ] {
            assert!(denied(&r, p), "{p}");
        }
        for p in [
            r"Q:\u\.claude",
            r"Q:\u\.claude\skills\s\SKILL.md",
            r"Q:\u\.claude\agents\a.md",
            r"Q:\u\.claude\settings.json",
            r"Q:\u\proj\.config.json",
            r"Q:\u\AppData\Roaming\VendorX",
        ] {
            assert!(!denied(&r, p), "{p}");
        }
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn the_vendor_folders_on_macos_are_in_application_support() {
        let support = user_home().unwrap().join("Library").join("Application Support");
        assert_eq!(vendor_trees(), [support.join("Anthropic"), support.join("Claude")]);
    }
}
