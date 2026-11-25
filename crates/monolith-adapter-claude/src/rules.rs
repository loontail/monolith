//! The permission rules of an account, read from the settings files (docs/adr/0032;
//! docs/design/permissions.md): the organization's ([`policy::managed_rules`]), the account's own
//! file and every project's two. No process is started and no chat is needed. A file that cannot be
//! read is a [`FileProblem`], read the way the writer reads it ([`crate::settings_edit`]), so what is
//! listed can be removed.
//!
//! Rules and paths are the user's: nothing here is logged but counts.

use std::path::{Path, PathBuf};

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

/// The rules of one file, or why it cannot be read.
fn add_file(view: &mut RulesView, file: &SettingsFile, at: SettingsPlace, scope: ToolScope) {
    let place = file.path().display().to_string();
    match file.read().and_then(|text| Ok((rules_in(&text)?, text.etag))) {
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

/// A managed source that cannot be read.
fn add_note(view: &mut RulesView, index: usize, note: &PolicyNote) {
    let code = match note.problem {
        PolicyProblem::TooLarge | PolicyProblem::TooMany => "settingsTooLarge",
        PolicyProblem::Invalid | PolicyProblem::NotAnObject => "settingsInvalid",
        PolicyProblem::Unreadable => "denied",
    };
    view.problems.push(FileProblem {
        file: SettingsPlace::Managed { index: number(index) },
        scope: ToolScope::managed(),
        place: note.source.location.clone(),
        code: code.into(),
        line: None,
    });
}

/// Every rule in order: the organization's, the account's, then each project's by its name, its
/// shared file before the user's own (blocking).
pub fn list(config_dir: Option<&Path>, projects: &[ProjectFolder], config: &PolicyConfig) -> RulesView {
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
        add_file(&mut view, &SettingsFile::account(dir.to_path_buf()), SettingsPlace::User, ToolScope::user());
    }
    let mut projects: Vec<&ProjectFolder> = projects.iter().filter(|p| p.path.is_dir()).collect();
    projects.sort_by_cached_key(|p| (p.name.to_lowercase(), p.id.to_string()));
    view.truncated |= projects.len() > MAX_PROJECTS;
    for p in projects.into_iter().take(MAX_PROJECTS) {
        let scope = |kind| ToolScope::project(kind, p.id.clone(), &p.name);
        let shared = SettingsPlace::Project { project_id: p.id.clone() };
        add_file(&mut view, &SettingsFile::shared(p.path.clone()), shared, scope(ToolScopeKind::Project));
        let local = SettingsPlace::Local { project_id: p.id.clone() };
        add_file(&mut view, &SettingsFile::local(p.path.clone()), local, scope(ToolScopeKind::Local));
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

    use std::sync::Arc;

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
        assert!(view.rows[5].place.ends_with(r".claude\settings.local.json") || cfg!(not(windows)));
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
