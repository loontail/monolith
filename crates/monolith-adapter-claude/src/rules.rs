//! The permission rules of an account, read from the settings files: the organization's
//! ([`policy::managed_rules`]), the account's own
//! file and every project's two. No process is started and no chat is needed. A file that cannot be
//! read is a [`FileProblem`], read the way the writer reads it ([`crate::settings_edit`]), so what is
//! listed can be removed. A project's folder that does not answer within [`PROJECTS_WAIT`] (a share
//! whose server is gone) is one too (`unavailable`); it does not hold the others.
//!
//! Rules and paths are the user's: nothing here is logged but counts.

use std::path::{Path, PathBuf};
use std::sync::{Arc, mpsc};
use std::time::{Duration, Instant};

use monolith_core::permissions::MAX_RULES;
use monolith_core::{
    FileProblem, PolicyNote, PolicyProblem, ProjectId, RuleBehavior, RuleRow, RulesView, SettingsPlace, ToolScope,
    ToolScopeKind,
};

use crate::policy::{self, PolicyConfig};
use crate::settings_edit::{SettingsError, SettingsFile, SettingsText, shown_rule};

/// The projects whose files are read at most.
pub const MAX_PROJECTS: usize = 100;

/// A project's folder.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ProjectFolder {
    pub id: ProjectId,
    pub name: String,
    pub path: PathBuf,
}

/// A rule with its list and its place in it.
pub type Rule = (RuleBehavior, usize, String);

/// The rules of a file's three lists, in their order; what is not a text is none.
fn rules_in(text: &SettingsText) -> Result<Vec<Rule>, SettingsError> {
    let root = text.parse()?;
    let mut out = Vec::new();
    for list in RuleBehavior::ALL {
        let rules = root.get("permissions").and_then(|p| p.get(list.key())).and_then(|l| l.items());
        for (index, rule) in rules.into_iter().flatten().enumerate() {
            out.extend(rule.text().map(|raw| (list, index, raw.to_string())));
        }
    }
    Ok(out)
}

fn number(n: usize) -> u32 {
    u32::try_from(n).unwrap_or(u32::MAX)
}

/// Where a row comes from.
struct Source<'a> {
    file: SettingsPlace,
    scope: ToolScope,
    place: &'a str,
    etag: &'a str,
}

impl Source<'_> {
    fn add(&self, view: &mut RulesView, (list, index, raw): Rule) {
        if view.rows.len() >= MAX_RULES {
            view.truncated = true;
            return;
        }
        let locked = self.scope.kind == ToolScopeKind::Managed;
        view.rows.push(RuleRow {
            file: self.file.clone(),
            list,
            index: number(index),
            raw: shown_rule(&raw).to_string(),
            scope: self.scope.clone(),
            place: self.place.to_string(),
            etag: self.etag.to_string(),
            locked,
            in_effect: locked || !view.managed_only,
        });
    }
}

/// One file as it was read: its rules and its etag, or why it could not be.
struct FileRead {
    at: SettingsPlace,
    scope: ToolScope,
    place: String,
    read: Result<(Vec<Rule>, String), SettingsError>,
}

/// Reads one file (blocking).
fn read_file(file: &SettingsFile, at: SettingsPlace, scope: ToolScope) -> FileRead {
    let place = file.path().display().to_string();
    let read = file.read().and_then(|text| Ok((rules_in(&text)?, text.etag)));
    FileRead { at, scope, place, read }
}

/// The rules of one file, or why it cannot be read.
fn add_file(view: &mut RulesView, FileRead { at, scope, place, read }: FileRead) {
    match read {
        Ok((rules, etag)) => {
            let from = Source { file: at, scope, place: &place, etag: &etag };
            for rule in rules {
                from.add(view, rule);
            }
        }
        Err(e) => {
            view.problems.push(FileProblem { file: at, scope, place, code: e.code().into(), line: e.line() });
        }
    }
}

/// How long the projects' folders may take, together. A folder on a share whose server cannot be
/// reached holds each look at it for the network's own time-out (about 21 s on Windows); it is
/// named instead, and the rules of the others are listed meanwhile.
pub const PROJECTS_WAIT: Duration = Duration::from_secs(3);

/// What a project's folder holds.
enum Folder {
    /// It is not there: the project is not listed.
    Gone,
    /// Its shared file and its user's own.
    Files(Box<[FileRead; 2]>),
}

/// Looks at a project's folder and reads its two files (blocking; it may block for long).
fn look(p: &ProjectFolder) -> Folder {
    if !p.path.is_dir() {
        return Folder::Gone;
    }
    let scope = |kind| ToolScope::project(kind, p.id.clone(), &p.name);
    let shared = SettingsPlace::Project { project_id: p.id.clone() };
    let local = SettingsPlace::Local { project_id: p.id.clone() };
    Folder::Files(Box::new([
        read_file(&SettingsFile::shared(p.path.clone()), shared, scope(ToolScopeKind::Project)),
        read_file(&SettingsFile::local(p.path.clone()), local, scope(ToolScopeKind::Local)),
    ]))
}

/// Every folder looked at on a thread of its own, in their order; `None` where none answered in
/// `wait`. A look that is late ends on its own and holds nothing (Settings, Tools reads its
/// projects the same way, [`crate::tools`]).
pub(crate) fn look_all<T, F>(projects: &[ProjectFolder], wait: Duration, look: F) -> Vec<Option<T>>
where
    T: Send + 'static,
    F: Fn(&ProjectFolder) -> T + Send + Sync + 'static,
{
    let look = Arc::new(look);
    let (tx, rx) = mpsc::channel();
    let mut out: Vec<Option<T>> = projects.iter().map(|_| None).collect();
    let mut asked = 0;
    for (i, p) in projects.iter().enumerate() {
        let (tx, p, mine) = (tx.clone(), p.clone(), Arc::clone(&look));
        let spawned = std::thread::Builder::new().name("settings-folder".into()).spawn(move || {
            let _ = tx.send((i, mine(&p)));
        });
        match spawned {
            Ok(_) => asked += 1,
            Err(_) => out[i] = Some(look(&projects[i])),
        }
    }
    drop(tx);
    let until = Instant::now() + wait;
    while asked > 0 {
        let Some(left) = until.checked_duration_since(Instant::now()) else { break };
        let Ok((i, folder)) = rx.recv_timeout(left) else { break };
        out[i] = Some(folder);
        asked -= 1;
    }
    out
}

/// A folder that did not answer in time, named by its shared file.
pub(crate) fn unavailable(p: &ProjectFolder) -> FileProblem {
    FileProblem {
        file: SettingsPlace::Project { project_id: p.id.clone() },
        scope: ToolScope::project(ToolScopeKind::Project, p.id.clone(), &p.name),
        place: SettingsFile::shared(p.path.clone()).path().display().to_string(),
        code: "unavailable".into(),
        line: None,
    }
}

/// A managed source that cannot be read.
fn add_note(view: &mut RulesView, index: usize, note: &PolicyNote) {
    view.problems.push(managed_problem(index, note));
}

/// What a managed source that cannot be read is called.
pub(crate) fn managed_problem(index: usize, note: &PolicyNote) -> FileProblem {
    let code = match note.problem {
        PolicyProblem::TooLarge | PolicyProblem::TooMany => "settingsTooLarge",
        PolicyProblem::Invalid | PolicyProblem::NotAnObject => "settingsInvalid",
        PolicyProblem::Unreadable => "denied",
    };
    FileProblem {
        file: SettingsPlace::Managed { index: number(index) },
        scope: ToolScope::managed(),
        place: note.source.location.clone(),
        code: code.into(),
        line: None,
    }
}

/// Every rule in order: the organization's, the account's, then each project's by its name, its
/// shared file before the user's own (blocking, at most [`PROJECTS_WAIT`] for the projects).
pub fn list(config_dir: Option<&Path>, projects: &[ProjectFolder], config: &PolicyConfig) -> RulesView {
    list_within(config_dir, projects, config, PROJECTS_WAIT, look)
}

fn list_within<F>(
    config_dir: Option<&Path>,
    projects: &[ProjectFolder],
    config: &PolicyConfig,
    wait: Duration,
    look: F,
) -> RulesView
where
    F: Fn(&ProjectFolder) -> Folder + Send + Sync + 'static,
{
    let managed = policy::managed_rules(config);
    let mut view = RulesView { managed_only: managed.only, ..RulesView::default() };
    for (index, doc) in managed.docs.iter().enumerate() {
        let file = SettingsPlace::Managed { index: number(index) };
        let from = Source { file, scope: ToolScope::managed(), place: &doc.source.location, etag: "" };
        for rule in &doc.rules {
            from.add(&mut view, rule.clone());
        }
    }
    for (index, note) in managed.notes.iter().enumerate() {
        add_note(&mut view, managed.docs.len() + index, note);
    }
    if let Some(dir) = config_dir {
        let account = read_file(&SettingsFile::account(dir.to_path_buf()), SettingsPlace::User, ToolScope::user());
        add_file(&mut view, account);
    }
    let mut projects = projects.to_vec();
    projects.sort_by_cached_key(|p| (p.name.to_lowercase(), p.id.to_string()));
    let mut listed = 0;
    for (p, folder) in projects.iter().zip(look_all(&projects, wait, look)) {
        if matches!(folder, Some(Folder::Gone)) {
            continue;
        }
        if listed == MAX_PROJECTS {
            view.truncated = true;
            break;
        }
        listed += 1;
        match folder {
            Some(Folder::Files(files)) => {
                let [shared, local] = *files;
                add_file(&mut view, shared);
                add_file(&mut view, local);
            }
            Some(Folder::Gone) => {}
            None => view.problems.push(unavailable(p)),
        }
    }
    tracing::debug!(
        rules = view.rows.len(),
        problems = view.problems.len(),
        managed_only = view.managed_only,
        "permission rules read"
    );
    view
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;
    use crate::policy::{NoRegistry, PolicyRegistry, RegistryHive, RegistryRead};

    struct Machine {
        _tmp: tempfile::TempDir,
        config: PathBuf,
        managed: PathBuf,
        projects: Vec<ProjectFolder>,
    }

    impl Machine {
        fn new(projects: &[&str]) -> Machine {
            let tmp = tempfile::tempdir().unwrap();
            let config = tmp.path().join("config");
            let managed = tmp.path().join("managed");
            std::fs::create_dir_all(&config).unwrap();
            std::fs::create_dir_all(&managed).unwrap();
            let projects = projects
                .iter()
                .map(|name| {
                    let path = tmp.path().join("src").join(name);
                    std::fs::create_dir_all(path.join(".claude")).unwrap();
                    ProjectFolder { id: ProjectId::new(format!("id-{name}")), name: (*name).into(), path }
                })
                .collect();
            Machine { _tmp: tmp, config, managed, projects }
        }

        fn account(&self, text: &str) {
            std::fs::write(self.config.join("settings.json"), text).unwrap();
        }

        fn project(&self, i: usize, file: &str, text: &str) {
            std::fs::write(self.projects[i].path.join(".claude").join(file), text).unwrap();
        }

        fn read(&self) -> RulesView {
            let policy = PolicyConfig::new(Some(self.managed.clone()), Arc::new(NoRegistry));
            list(Some(&self.config), &self.projects, &policy)
        }
    }

    fn shown(view: &RulesView) -> Vec<(RuleBehavior, &str, &str)> {
        view.rows.iter().map(|r| (r.list, r.raw.as_str(), r.scope.label.as_str())).collect()
    }

    #[test]
    fn the_rules_come_by_scope_then_as_their_file_has_them() {
        use RuleBehavior::{Allow, Ask, Deny};

        let m = Machine::new(&["web-admin", "Atlas"]);
        m.account(
            r#"{ "permissions": { "deny": ["Bash(rm -rf:*)"], "allow": ["Read(~/notes/**)", 7, "WebFetch"], "ask": [] } }"#,
        );
        m.project(0, "settings.json", r#"{ "permissions": { "allow": ["Bash(pnpm:*)"] } }"#);
        m.project(1, "settings.local.json", r#"{ "permissions": { "allow": ["Bash(cargo test:*)"] } }"#);
        m.project(1, "settings.json", r#"{ "permissions": { "ask": ["Bash(git push:*)"] } }"#);
        std::fs::write(m.managed.join("managed-settings.json"), r#"{ "permissions": { "deny": ["Bash(curl:*)"] } }"#)
            .unwrap();
        let view = m.read();
        assert_eq!(
            shown(&view),
            [
                (Deny, "Bash(curl:*)", ""),
                (Allow, "Read(~/notes/**)", ""),
                (Allow, "WebFetch", ""),
                (Deny, "Bash(rm -rf:*)", ""),
                (Ask, "Bash(git push:*)", "Atlas"),
                (Allow, "Bash(cargo test:*)", "Atlas"),
                (Allow, "Bash(pnpm:*)", "web-admin"),
            ]
        );
        let kinds: Vec<ToolScopeKind> = view.rows.iter().map(|r| r.scope.kind).collect();
        use ToolScopeKind as K;
        assert_eq!(kinds, [K::Managed, K::User, K::User, K::User, K::Project, K::Local, K::Project]);
        assert_eq!(view.rows[2].index, 2, "its place in the file, the number before it counted");
        assert!(view.rows[0].locked && view.rows[0].etag.is_empty());
        assert!(view.rows[1..].iter().all(|r| !r.locked && r.in_effect && r.etag.len() == 64));
        assert_eq!(view.rows[0].file, SettingsPlace::Managed { index: 0 });
        assert!(view.rows[0].place.ends_with("managed-settings.json"));
        let local = if cfg!(windows) { r".claude\settings.local.json" } else { ".claude/settings.local.json" };
        assert!(view.rows[5].place.ends_with(local), "{}", view.rows[5].place);
        assert!(view.problems.is_empty() && !view.managed_only && !view.truncated);
    }

    #[test]
    fn under_managed_only_the_other_rules_are_not_in_effect() {
        let m = Machine::new(&[]);
        m.account(r#"{ "permissions": { "allow": ["WebFetch"] } }"#);
        std::fs::write(
            m.managed.join("managed-settings.json"),
            r#"{ "allowManagedPermissionRulesOnly": true, "permissions": { "allow": ["Bash(ls)"] } }"#,
        )
        .unwrap();
        let view = m.read();
        assert!(view.managed_only);
        assert_eq!(
            view.rows.iter().map(|r| (r.locked, r.in_effect)).collect::<Vec<_>>(),
            [(true, true), (false, false)]
        );
    }

    #[test]
    fn the_managed_sources_in_force_count_and_the_unreadable_are_named() {
        struct Machine2(&'static str);
        impl PolicyRegistry for Machine2 {
            fn settings(&self, hive: RegistryHive) -> RegistryRead {
                match hive {
                    RegistryHive::LocalMachine => RegistryRead::Text(self.0.into()),
                    RegistryHive::CurrentUser => RegistryRead::Absent,
                }
            }
        }
        let m = Machine::new(&[]);
        std::fs::write(m.managed.join("managed-settings.json"), r#"{ "permissions": { "ask": ["Low"] } }"#).unwrap();
        let drop_ins = m.managed.join("managed-settings.d");
        std::fs::create_dir_all(&drop_ins).unwrap();
        std::fs::write(drop_ins.join("10.json"), r#"{ "permissions": { "ask": ["Ten"] } }"#).unwrap();
        std::fs::write(drop_ins.join("20.json"), "not json").unwrap();
        let view = m.read();
        assert_eq!(view.rows.iter().map(|r| r.raw.as_str()).collect::<Vec<_>>(), ["Ten", "Low"], "the last wins first");
        let files: Vec<&SettingsPlace> = view.rows.iter().map(|r| &r.file).collect();
        assert_eq!(files, [&SettingsPlace::Managed { index: 0 }, &SettingsPlace::Managed { index: 1 }]);
        assert_eq!(view.problems.len(), 1);
        assert_eq!(
            (view.problems[0].code.as_str(), view.problems[0].scope.kind),
            ("settingsInvalid", ToolScopeKind::Managed)
        );

        // The registry of the machine is above the files: only it applies.
        let policy = PolicyConfig::new(
            Some(m.managed.clone()),
            Arc::new(Machine2(r#"{ "permissions": { "deny": ["High"] } }"#)),
        );
        let view = list(None, &[], &policy);
        assert_eq!(view.rows.iter().map(|r| r.raw.as_str()).collect::<Vec<_>>(), ["High"]);
        assert!(view.rows[0].place.starts_with("HKLM"));
    }

    #[test]
    fn a_file_that_cannot_be_read_is_named_and_the_others_are_listed() {
        let m = Machine::new(&["atlas", "bolt", "coil"]);
        m.account("{\n  \"permissions\": {\n    \"allow\": [\n  }\n}");
        m.project(0, "settings.json", r#"{ "permissions": { "allow": ["Bash(a)"] } }"#);
        m.project(0, "settings.local.json", "{ \"a\": 1,\n \"a\": 2 }");
        m.project(1, "settings.json", &" ".repeat((1 << 20) + 1));
        m.project(2, "settings.json", "   \n");
        let view = m.read();
        assert_eq!(shown(&view), [(RuleBehavior::Allow, "Bash(a)", "atlas")]);
        let problems: Vec<(&str, Option<u32>, &str)> =
            view.problems.iter().map(|p| (p.code.as_str(), p.line, p.scope.label.as_str())).collect();
        assert_eq!(
            problems,
            [
                ("settingsInvalid", Some(4), ""),
                ("settingsDuplicate", Some(2), "atlas"),
                ("settingsTooLarge", None, "bolt")
            ]
        );
    }

    /// Review finding: a project on a share whose server is gone does not hold the others.
    #[test]
    fn a_folder_that_does_not_answer_is_named_and_the_others_are_listed() {
        use RuleBehavior::{Allow, Deny};

        let m = Machine::new(&["atlas", "share"]);
        m.account(r#"{ "permissions": { "allow": ["WebFetch"] } }"#);
        m.project(0, "settings.json", r#"{ "permissions": { "deny": ["Read(./.env)"] } }"#);
        m.project(1, "settings.json", r#"{ "permissions": { "allow": ["Bash(x)"] } }"#);
        let policy = PolicyConfig::new(Some(m.managed.clone()), Arc::new(NoRegistry));
        let slow = |p: &ProjectFolder| {
            if p.name == "share" {
                std::thread::sleep(Duration::from_secs(3));
            }
            look(p)
        };
        let started = Instant::now();
        let view = list_within(Some(&m.config), &m.projects, &policy, Duration::from_millis(300), slow);
        assert!(started.elapsed() < Duration::from_secs(2), "it did not wait for the share");
        assert_eq!(shown(&view), [(Allow, "WebFetch", ""), (Deny, "Read(./.env)", "atlas")]);
        let problems: Vec<(&str, &SettingsPlace, &str)> =
            view.problems.iter().map(|p| (p.code.as_str(), &p.file, p.scope.label.as_str())).collect();
        let share = SettingsPlace::Project { project_id: ProjectId::new("id-share") };
        assert_eq!(problems, [("unavailable", &share, "share")]);
        assert!(view.problems[0].place.ends_with("settings.json"));
        assert!(!view.truncated);
    }

    #[test]
    fn missing_folders_and_odd_shapes_are_no_rules() {
        let mut m = Machine::new(&["atlas"]);
        m.project(0, "settings.json", r#"{ "permissions": ["Bash"] }"#);
        m.project(
            0,
            "settings.local.json",
            r#"{ "permissions": { "allow": "Bash", "deny": { "a": 1 }, "ask": [null] } }"#,
        );
        m.projects.push(ProjectFolder {
            id: ProjectId::new("gone"),
            name: "gone".into(),
            path: m.config.join("not there"),
        });
        let view = m.read();
        assert!(view.rows.is_empty() && view.problems.is_empty(), "{view:?}");
        let none = list(None, &[], &PolicyConfig::none());
        assert_eq!(none, RulesView::default());
        let gone = list(Some(Path::new(r"C:\no such folder of monolith")), &[], &PolicyConfig::none());
        assert_eq!(gone, RulesView::default());
    }

    #[test]
    fn the_list_is_bounded() {
        let m = Machine::new(&[]);
        let rules: Vec<String> = (0..MAX_RULES + 1).map(|i| format!("Bash({i})")).collect();
        m.account(&serde_json::json!({ "permissions": { "allow": rules } }).to_string());
        let view = m.read();
        assert!(view.truncated);
        assert_eq!(view.rows.len(), MAX_RULES);

        let long = "x".repeat(monolith_core::permissions::MAX_RAW + 10);
        m.account(&serde_json::json!({ "permissions": { "allow": [long] } }).to_string());
        assert_eq!(m.read().rows[0].raw.chars().count(), monolith_core::permissions::MAX_RAW);

        let m = Machine::new(&[]);
        let many: Vec<ProjectFolder> = (0..=MAX_PROJECTS)
            .map(|i| ProjectFolder {
                id: ProjectId::new(format!("p{i}")),
                name: format!("{i}"),
                path: m.config.clone(),
            })
            .collect();
        assert!(list(None, &many, &PolicyConfig::none()).truncated);
        assert!(!list(None, &many[1..], &PolicyConfig::none()).truncated);
    }
}
