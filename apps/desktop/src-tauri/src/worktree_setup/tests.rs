#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::path::Path;

use monolith_core::{Paths, PortRange, Worktree};
use monolith_git::{Git, includes, same_path};

use super::*;
use crate::git::tests::{isolated_env, launcher, run_git};

struct Fixture {
    _tmp: tempfile::TempDir,
    rt: Arc<Runtime>,
    view: Arc<GitView>,
    project: Project,
    repo: PathBuf,
    git: Arc<Git>,
}

/// A repository with a `.worktreeinclude` (a comment, a pattern, a blank line) and ignored files,
/// registered as a project. `None` when the machine has no usable git.
fn fixture() -> Option<Fixture> {
    let tmp = tempfile::tempdir().unwrap();
    let env = isolated_env(tmp.path());
    let git = match Git::discover_with(env.clone(), launcher()) {
        Ok(g) => g,
        Err(e) => {
            eprintln!("no usable git ({e}); skipped");
            return None;
        }
    };
    let exe = git.exe().to_path_buf();
    let repo = tmp.path().join("repo");
    std::fs::create_dir_all(repo.join("config")).unwrap();
    std::fs::write(repo.join(".gitignore"), ".env\nconfig/local.json\ntarget/\n").unwrap();
    std::fs::write(repo.join(INCLUDE_FILE), "# copied into new worktrees\r\n.env\r\n\r\n# the end\r\n").unwrap();
    for args in [&["init", "-q", "-b", "main"][..], &["add", "-A"], &["commit", "-q", "-m", "init"]] {
        let (ok, text) = run_git(&exe, &env, &repo, args);
        assert!(ok, "git {args:?}: {text}");
    }
    std::fs::write(repo.join(".env"), "DEV=1\n").unwrap();
    std::fs::write(repo.join("config").join("local.json"), "{}").unwrap();
    let paths = Paths { root: tmp.path().join("home") };
    let rt = Runtime::for_tests(&paths, Arc::new(StoreHandle::sqlite_in_memory().unwrap()));
    rt.git.set_git(git);
    let view = Arc::new(GitView::new(crate::workspace::create(&paths, &[])));
    let project = Project { id: ProjectId::new("p1"), name: "repo".into(), path: repo.clone(), repo: None };
    rt.db().unwrap().upsert_project(&project).unwrap();
    let git = rt.git.git(&rt).unwrap();
    Some(Fixture { _tmp: tmp, rt, view, project, repo, git })
}

impl Fixture {
    fn ws(&self) -> &Workspace {
        &self.view.ws
    }

    fn get(&self) -> ProjectWorktree {
        read(&self.rt, &self.view, self.ws(), &self.project.id).unwrap()
    }

    fn set(&self, change: ProjectWorktreeChange) -> Result<ProjectWorktree, CommandError> {
        self::change(&self.rt, &self.view, self.ws(), &self.project.id, &change, |_| {
            std::fs::remove_file(self.repo.join(INCLUDE_FILE)).map_err(|_| FsErrorCode::Unavailable)
        })
    }

    fn file(&self) -> Option<String> {
        std::fs::read_to_string(self.repo.join(INCLUDE_FILE)).ok()
    }

    /// A worktree of the project in a folder of its own, as `worktree_create` registers and marks one.
    fn worktree(&self, id: &str) -> Worktree {
        let path = self._tmp.path().join(format!("wt-{id}"));
        std::fs::create_dir_all(&path).unwrap();
        let w = Worktree {
            id: WorktreeId::new(id),
            project_id: self.project.id.clone(),
            path,
            branch: format!("monolith/{id}"),
            base: "main".into(),
            base_commit: None,
            main_checkout: self.repo.clone(),
            subdir: String::new(),
            ports: Some(PortRange { start: 4100, count: 10 }),
            created_at: monolith_core::Timestamp(1),
            removed_at: None,
        };
        self.rt.db().unwrap().upsert_worktree(&w).unwrap();
        mark_new(&self.rt.store, &self.project.id, &w.id).unwrap();
        w
    }

    fn trust(&self, w: &Worktree) {
        let s = crate::trust::status_of(&self.rt, &self.project.id, None, Some(&w.id)).unwrap();
        crate::trust::accept(&self.rt, &self.project.id, &s.fingerprint, None, Some(&w.id)).unwrap();
    }
}

fn patterns(list: &[&str]) -> Option<Vec<String>> {
    Some(list.iter().map(|p| (*p).to_string()).collect())
}

#[test]
fn comments_and_line_breaks_stay_where_they_are() {
    let text = "# copied\r\n.env\r\n\r\nlocal/*.json\r\n# the end\r\n";
    assert_eq!(patterns_of(text), [".env", "local/*.json"]);
    assert_eq!(
        with_patterns(text, &[".env.local".into(), "certs/".into()]),
        "# copied\r\n.env.local\r\ncerts/\r\n# the end\r\n"
    );
    assert_eq!(with_patterns("", &[".env".into()]), ".env\n");
    assert_eq!(with_patterns("# only a comment\n", &[".env".into()]), "# only a comment\n.env\n");
    assert_eq!(patterns_of("  \n# x\n\t.env  \n"), [".env"]);
}

#[test]
fn a_pattern_is_relative_and_never_a_protected_name() {
    for good in [".env", "/.env", "!keep.env", "config/*.json", "**/local.settings.json", "certs/"] {
        assert_eq!(pattern_problem(good), None, "{good}");
    }
    for (bad, code) in [
        ("C:/secrets/.env", "notRelative"),
        (r"c:\x", "notRelative"),
        ("//server/share/x", "notRelative"),
        (r"\\server\share", "notRelative"),
        ("../outside/.env", "notRelative"),
        ("config/../../x", "notRelative"),
        ("/", "notRelative"),
        (".credentials.json", "protectedName"),
        ("!.claude.json", "protectedName"),
        ("a\u{7}b", "patternInvalid"),
    ] {
        assert_eq!(pattern_problem(bad), Some(code), "{bad}");
    }
    assert_eq!(pattern_problem(&"x".repeat(261)), Some("patternInvalid"));
}

#[test]
fn the_patterns_are_written_from_the_version_they_were_edited_from() {
    let Some(f) = fixture() else { return };
    let first = f.get();
    assert!(first.repository);
    assert_eq!(first.patterns, [".env"]);
    assert_eq!(first.run, None);
    let version = first.version.clone().unwrap();

    // Saved: the comments stay, the file keeps its line breaks, and git copies by it.
    let saved = f
        .set(ProjectWorktreeChange {
            patterns: patterns(&[".env", "config/local.json"]),
            version: Some(version.clone()),
            run: None,
        })
        .unwrap();
    assert_eq!(saved.patterns, [".env", "config/local.json"]);
    assert_eq!(f.file().unwrap(), "# copied into new worktrees\r\n.env\r\nconfig/local.json\r\n# the end\r\n");
    assert_ne!(saved.version, Some(version.clone()));
    // What the CLI's own worktrees copy: the same ignored files.
    assert_eq!(includes::candidates(&f.git, &f.repo).unwrap(), [".env", "config/local.json"]);

    // Changed outside since it was read: nothing is written.
    std::fs::write(f.repo.join(INCLUDE_FILE), "target/\n").unwrap();
    let e = f
        .set(ProjectWorktreeChange { patterns: patterns(&[".env"]), version: saved.version.clone(), run: None })
        .unwrap_err();
    assert_eq!(e.code.as_deref(), Some("conflict"));
    assert_eq!(f.file().unwrap(), "target/\n");
    // "Save anyway": from the version on disk now.
    let now = f.get();
    assert_eq!(now.patterns, ["target/"]);
    f.set(ProjectWorktreeChange { patterns: patterns(&[".env"]), version: now.version, run: None }).unwrap();
    assert_eq!(f.file().unwrap(), ".env\n");

    // Refused patterns change nothing.
    let current = f.get();
    for (list, code) in [
        (vec!["../x".to_string()], "notRelative"),
        (vec![".credentials.json".to_string()], "protectedName"),
        ((0..51).map(|i| format!("f{i}")).collect(), "tooManyPatterns"),
    ] {
        let e = f
            .set(ProjectWorktreeChange { patterns: Some(list), version: current.version.clone(), run: None })
            .unwrap_err();
        assert_eq!(e.code.as_deref(), Some(code));
    }
    assert_eq!(f.file().unwrap(), ".env\n");

    // An empty list removes the file; a file that is not there is made.
    let gone =
        f.set(ProjectWorktreeChange { patterns: Some(Vec::new()), version: current.version, run: None }).unwrap();
    assert_eq!((gone.patterns.len(), gone.version), (0, None));
    assert_eq!(f.file(), None);
    let made = f.set(ProjectWorktreeChange { patterns: patterns(&[" .env "]), version: None, run: None }).unwrap();
    assert_eq!(made.patterns, [".env"]);
    assert_eq!(f.file().unwrap(), ".env\n");
    // A file made meanwhile is a conflict for a dialog that saw none.
    let e = f.set(ProjectWorktreeChange { patterns: patterns(&["x"]), version: None, run: None }).unwrap_err();
    assert_eq!(e.code.as_deref(), Some("conflict"));
}

#[test]
fn the_command_is_monolith_s_own_one_line() {
    let Some(f) = fixture() else { return };
    let set = |run: &str| f.set(ProjectWorktreeChange { patterns: None, version: None, run: Some(run.into()) });
    assert_eq!(set(" pnpm install ").unwrap().run.as_deref(), Some("pnpm install"));
    assert_eq!(run_of(&f.rt.store, &f.project.id).as_deref(), Some("pnpm install"));
    assert_eq!(f.get().run.as_deref(), Some("pnpm install"));
    assert_eq!(set("pnpm i\nrm -rf /").unwrap_err().code.as_deref(), Some("commandInvalid"));
    assert_eq!(set(&"x".repeat(501)).unwrap_err().code.as_deref(), Some("commandInvalid"));
    assert_eq!(run_of(&f.rt.store, &f.project.id).as_deref(), Some("pnpm install"));
    // Never read from the repository: the file is untouched, the row is the app's.
    assert!(f.file().unwrap().contains(".env"));
    assert_eq!(set("").unwrap().run, None);
    assert_eq!(f.rt.store.setting_get("project.worktree.p1").unwrap(), None);
    // What is kept but is no command reads as none.
    f.rt.store.setting_set("project.worktree.p1", &json!({ "run": "a\u{0}b" })).unwrap();
    assert_eq!(run_of(&f.rt.store, &f.project.id), None);
    // A new worktree's dialog names it.
    f.rt.store.setting_set("project.worktree.p1", &json!({ "run": "make" })).unwrap();
    let plan = crate::worktrees::plan_blocking(&f.rt, &f.view, &f.project.id, None).unwrap();
    assert_eq!(plan.run.as_deref(), Some("make"));
}

#[test]
fn a_project_outside_a_repository_has_no_new_worktree() {
    let Some(f) = fixture() else { return };
    let plain = f._tmp.path().join("plain");
    std::fs::create_dir_all(&plain).unwrap();
    let project = Project { id: ProjectId::new("p2"), name: "plain".into(), path: plain, repo: None };
    f.rt.db().unwrap().upsert_project(&project).unwrap();
    let got = read(&f.rt, &f.view, f.ws(), &project.id).unwrap();
    assert_eq!(got, ProjectWorktree { repository: false, patterns: Vec::new(), version: None, run: None });
    let e = change(
        &f.rt,
        &f.view,
        f.ws(),
        &project.id,
        &ProjectWorktreeChange { patterns: patterns(&[".env"]), version: None, run: None },
        |_| unreachable!(),
    )
    .unwrap_err();
    assert_eq!(e.code.as_deref(), Some("notARepository"));
}

#[test]
fn a_setup_is_due_once_after_the_worktrees_trust() {
    let Some(f) = fixture() else { return };
    let store = &f.rt.store;
    write_run(store, &f.project.id, "pnpm install").unwrap();
    let w = f.worktree("w1");
    // Outside a worktree: nothing.
    assert_eq!(setup_due(store, &f.project.id, None), None);
    assert_eq!(setup_due(store, &f.project.id, Some(&w.id)), Some(w.id.clone()));
    // Not before the worktree's own trust, and nothing is marked then.
    assert_eq!(claim_setup(&f.rt, &w.id).err().unwrap().code.as_deref(), Some("trustRequired"));
    f.trust(&w);
    assert_eq!(setup_due(store, &f.project.id, Some(&w.id)), Some(w.id.clone()));

    // The first start takes it: the command, the chat's folder and the worktree's ports.
    let start = claim_setup(&f.rt, &w.id).unwrap();
    assert_eq!(start.command, "pnpm install");
    assert!(same_path(&start.folder, &w.chat_dir()));
    assert_eq!(
        start.ports,
        [("PORT".to_string(), "4100".to_string()), ("MONOLITH_PORT_RANGE".to_string(), "4100-4109".to_string())]
    );
    assert_eq!(start.preferred, None);
    // Never twice.
    assert_eq!(setup_due(store, &f.project.id, Some(&w.id)), None);
    assert_eq!(claim_setup(&f.rt, &w.id).err().unwrap().code.as_deref(), Some("setupStarted"));
    // A setup that did not start is due again (shell_open_setup puts the mark back).
    store.setting_set(&setup_key(&w.id), &json!(DUE)).unwrap();
    assert_eq!(setup_due(store, &f.project.id, Some(&w.id)), Some(w.id.clone()));

    // The user's default shell.
    store.setting_set("terminal.defaultShell", &json!("cmd")).unwrap();
    assert_eq!(claim_setup(&f.rt, &w.id).unwrap().preferred, Some(ShellKind::Cmd));

    // What the worktree runs changed after its trust: refused again, and it stays due.
    let other = f.worktree("w2");
    f.trust(&other);
    std::fs::create_dir_all(other.path.join(".claude")).unwrap();
    std::fs::write(other.path.join(".claude").join("settings.json"), r#"{"hooks":{"Stop":[]}}"#).unwrap();
    assert_eq!(claim_setup(&f.rt, &other.id).err().unwrap().code.as_deref(), Some("trustRequired"));
    assert_eq!(setup_due(store, &f.project.id, Some(&other.id)), Some(other.id.clone()));

    // A removed worktree cannot run one.
    f.rt.db().unwrap().set_worktree_removed(&other.id, monolith_core::Timestamp(2)).unwrap();
    assert_eq!(claim_setup(&f.rt, &other.id).err().unwrap().code.as_deref(), Some("worktreeRemoved"));
}

#[test]
fn a_worktree_made_before_the_command_never_runs_it() {
    let Some(f) = fixture() else { return };
    let store = &f.rt.store;
    // A worktree with its chats and files, then the command for new worktrees.
    let old = f.worktree("w-old");
    f.trust(&old);
    assert_eq!(claim_setup(&f.rt, &old.id).err().unwrap().code.as_deref(), Some("noCommand"));
    write_run(store, &f.project.id, "copy .env.example .env").unwrap();
    assert_eq!(setup_due(store, &f.project.id, Some(&old.id)), None);
    assert_eq!(claim_setup(&f.rt, &old.id).err().unwrap().code.as_deref(), Some("noSetup"));
    assert_eq!(store.setting_get(&setup_key(&old.id)).unwrap(), None);

    // One made now runs it.
    let new = f.worktree("w-new");
    assert_eq!(setup_due(store, &f.project.id, Some(&new.id)), Some(new.id.clone()));

    // One made while there was a command, whose first chat starts after it went: none, ever.
    let between = f.worktree("w-between");
    write_run(store, &f.project.id, "").unwrap();
    assert_eq!(setup_due(store, &f.project.id, Some(&between.id)), None);
    write_run(store, &f.project.id, "pnpm install").unwrap();
    assert_eq!(setup_due(store, &f.project.id, Some(&between.id)), None);
    assert_eq!(setup_due(store, &f.project.id, Some(&new.id)), Some(new.id.clone()));
}

#[test]
fn the_marks_go_with_their_worktrees_and_stay_while_the_project_does() {
    let Some(f) = fixture() else { return };
    let store = &f.rt.store;
    write_run(store, &f.project.id, "pnpm install").unwrap();
    let (a, b) = (f.worktree("wa"), f.worktree("wb"));
    // A removal of the project that was refused (a chat started meanwhile) leaves every mark.
    forget_gone(&f.rt).unwrap();
    assert_eq!(store.setting_keys(SETUP_KEYS).unwrap().len(), 2);
    forget_worktree(store, &a.id);
    assert_eq!(store.setting_keys(SETUP_KEYS).unwrap(), [setup_key(&b.id)]);
    // Once the project is gone its worktrees' rows went with it, and so do their marks.
    f.rt.store.delete_project(&f.project.id).unwrap();
    forget_gone(&f.rt).unwrap();
    assert_eq!(store.setting_keys(SETUP_KEYS).unwrap(), Vec::<String>::new());
}

#[test]
fn the_folder_of_the_setup_is_the_chats() {
    let Some(f) = fixture() else { return };
    write_run(&f.rt.store, &f.project.id, "make").unwrap();
    let mut w = f.worktree("w3");
    w.subdir = "apps\\web".into();
    std::fs::create_dir_all(w.path.join("apps").join("web")).unwrap();
    f.rt.db().unwrap().upsert_worktree(&w).unwrap();
    f.trust(&w);
    let start = claim_setup(&f.rt, &w.id).unwrap();
    assert!(start.folder.ends_with(Path::new("apps").join("web")));
}
