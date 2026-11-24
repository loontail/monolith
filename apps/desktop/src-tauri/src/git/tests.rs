//! The Git view's commands against temporary repositories (W4-04 Accept: a test per
//! action; several repositories in one project; hooks only after trust and a confirm;
//! credential files never staged, diffed or committed; 10k commits).

#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::io::Write as _;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Arc;
use std::time::Instant;

use dardanus_core::{Paths, Project, ProjectId, Worktree, WorktreeId};

use super::*;

fn git_env(tmp: &Path) -> Vec<(String, String)> {
    let config = tmp.join("gitconfig");
    std::fs::write(&config, "[user]\n\tname = Test\n\temail = test@example.invalid\n[commit]\n\tgpgsign = false\n")
        .unwrap();
    let mut env: Vec<(String, String)> =
        std::env::vars().filter(|(k, _)| !k.to_ascii_uppercase().starts_with("GIT_")).collect();
    env.push(("GIT_CONFIG_GLOBAL".into(), config.display().to_string()));
    env.push(("GIT_CONFIG_NOSYSTEM".into(), "1".into()));
    env
}

struct Fixture {
    tmp: tempfile::TempDir,
    rt: Arc<Runtime>,
    view: GitView,
    project: Project,
    repo: PathBuf,
    env: Vec<(String, String)>,
    exe: PathBuf,
}

impl Fixture {
    /// Test setup only: commits happen in temporary repositories.
    fn git(&self, dir: &Path, args: &[&str]) -> String {
        let out = Command::new(&self.exe)
            .args(args)
            .current_dir(dir)
            .env_clear()
            .envs(self.env.iter().map(|(k, v)| (k.as_str(), v.as_str())))
            .output()
            .unwrap();
        assert!(out.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&out.stderr));
        String::from_utf8_lossy(&out.stdout).trim().to_string()
    }

    fn init(&self, dir: &Path) {
        std::fs::create_dir_all(dir.join("src")).unwrap();
        std::fs::write(dir.join("src").join("lib.rs"), "pub fn f() {}\n").unwrap();
        std::fs::write(dir.join(".gitignore"), "target/\n").unwrap();
        self.git(dir, &["init", "-q", "-b", "main"]);
        self.git(dir, &["add", "-A"]);
        self.git(dir, &["commit", "-q", "-m", "init"]);
    }

    fn list(&self) -> RepoList {
        list_blocking(&self.rt, &self.view, &self.project.id).unwrap()
    }

    fn root_id(&self) -> String {
        let list = self.list();
        list.repos.iter().find(|r| r.kind == RepoKind::Root).unwrap().id.clone()
    }

    fn trust(&self) {
        let s = crate::trust::status_of(&self.rt, &self.project.id, None, None).unwrap();
        crate::trust::accept(&self.rt, &self.project.id, &s.fingerprint, None, None).unwrap();
    }
}

fn fixture() -> Option<Fixture> {
    let tmp = tempfile::tempdir().unwrap();
    let env = git_env(tmp.path());
    let git = match Git::discover(env.clone()) {
        Ok(g) => g,
        Err(e) => {
            eprintln!("no usable git ({e}); skipped");
            return None;
        }
    };
    let exe = git.exe().to_path_buf();
    let repo = tmp.path().join("proj");
    let paths = Paths { root: tmp.path().join("dh") };
    let rt = Runtime::for_tests(&paths, Arc::new(crate::store::StoreHandle::sqlite_in_memory().unwrap()));
    rt.worktrees.set_git(git);
    let project = Project { id: ProjectId::new("p1"), name: "proj".into(), path: repo.clone(), repo: None };
    rt.db().unwrap().upsert_project(&project).unwrap();
    let f = Fixture { tmp, rt, view: GitView::default(), project, repo, env, exe };
    f.init(&f.repo);
    Some(f)
}

#[test]
fn a_project_lists_its_root_nested_repositories_and_worktrees_with_their_status() {
    let Some(f) = fixture() else { return };
    // A nested repository with a change, and a submodule-like nested one in .gitmodules.
    let nested = f.repo.join("tools").join("helper");
    f.init(&nested);
    std::fs::write(nested.join("src").join("lib.rs"), "changed\n").unwrap();
    std::fs::write(f.repo.join("notes.md"), "n\n").unwrap();
    // Ignored: not listed.
    f.init(&f.repo.join("target").join("gen"));
    // A Dardanus worktree (outside the project folder) with a chat, and an external one.
    let wt = f.tmp.path().join("dh").join("worktrees").join("cedar");
    f.git(&f.repo, &["worktree", "add", "-q", "-b", "dardanus/cedar", wt.to_str().unwrap()]);
    let ext = f.tmp.path().join("elsewhere");
    f.git(&f.repo, &["worktree", "add", "-q", "-b", "side", ext.to_str().unwrap()]);
    let row = Worktree {
        id: WorktreeId::new("wt-1"),
        project_id: f.project.id.clone(),
        path: normalize_cwd(&wt).unwrap(),
        branch: "dardanus/cedar".into(),
        base: "main".into(),
        base_commit: None,
        main_checkout: f.repo.clone(),
        subdir: String::new(),
        ports: None,
        created_at: dardanus_adapter_claude::session::now(),
        removed_at: None,
    };
    f.rt.db().unwrap().upsert_worktree(&row).unwrap();

    let list = f.list();
    assert_eq!(list.problem, None, "{:?}", list.problem_detail);
    let kinds: Vec<(RepoKind, String)> = list.repos.iter().map(|r| (r.kind, r.name.clone())).collect();
    assert_eq!(kinds.len(), 4, "{kinds:?}");
    let root = list.repos.iter().find(|r| r.kind == RepoKind::Root).unwrap();
    assert_eq!(root.rel, "");
    let st = root.status.as_ref().unwrap();
    assert_eq!(st.branch.as_deref(), Some("main"));
    assert_eq!((st.untracked, st.unstaged, st.staged), (1, 0, 0), "{st:?}");
    // The nested repository is its own row; its folder is not a change of the root.
    assert!(st.files.iter().all(|f| !f.path.starts_with("tools/")), "{:?}", st.files);
    let helper = list.repos.iter().find(|r| r.kind == RepoKind::Nested).unwrap();
    assert_eq!(helper.rel, "tools/helper");
    assert_eq!(helper.status.as_ref().unwrap().unstaged, 1);
    let worktrees: Vec<&RepoView> = list.repos.iter().filter(|r| r.kind == RepoKind::Worktree).collect();
    assert_eq!(worktrees.len(), 2);
    assert!(worktrees.iter().all(|w| w.parent.as_deref() == Some(root.id.as_str())));
    let dardanus = worktrees.iter().find(|w| w.name == "cedar").unwrap().worktree.as_ref().unwrap();
    assert_eq!(dardanus.origin, WorktreeOrigin::Dardanus);
    assert_eq!(dardanus.worktree_id, Some(WorktreeId::new("wt-1")));
    let external = worktrees.iter().find(|w| w.name == "elsewhere").unwrap();
    assert_eq!(external.worktree.as_ref().unwrap().origin, WorktreeOrigin::External);
    assert_eq!(external.status.as_ref().unwrap().branch.as_deref(), Some("side"));
    assert!(Path::new(&external.rel).is_absolute(), "outside the folder: the full path");

    // Every listed repository answers by its id; an unknown id is refused.
    for r in &list.repos {
        assert!(status_blocking(&f.rt, &f.view, &r.id).is_ok());
    }
    let err = status_blocking(&f.rt, &f.view, "0123456789abcdef").unwrap_err();
    assert_eq!(err.code.as_deref(), Some("repoUnknown"));
}

#[test]
fn a_folder_that_is_not_a_repository_lists_the_repositories_inside_it() {
    let Some(f) = fixture() else { return };
    let outer = f.tmp.path().join("outer");
    f.init(&outer.join("a"));
    f.init(&outer.join("b"));
    let project = Project { id: ProjectId::new("p2"), name: "outer".into(), path: outer, repo: None };
    f.rt.db().unwrap().upsert_project(&project).unwrap();
    let list = list_blocking(&f.rt, &f.view, &project.id).unwrap();
    let mut names: Vec<&str> = list.repos.iter().map(|r| r.name.as_str()).collect();
    names.sort_unstable();
    assert_eq!(names, ["a", "b"]);
    assert!(list.repos.iter().all(|r| r.kind == RepoKind::Nested));
    // The first project's repositories stay registered.
    assert!(status_blocking(&f.rt, &f.view, &f.root_id()).is_ok());
}

#[test]
fn stage_unstage_commit_branch_and_switch_on_clicks() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    std::fs::write(f.repo.join("src").join("lib.rs"), "pub fn g() {}\n").unwrap();
    std::fs::write(f.repo.join("new.txt"), "new\n").unwrap();

    let s = git_stage_blocking(&f, &id, &["new.txt"]);
    assert_eq!((s.staged, s.unstaged, s.untracked), (1, 1, 0));
    let s = git_stage_blocking(&f, &id, &["src/lib.rs"]);
    assert_eq!(s.staged, 2);
    let s = write_blocking(&f.rt, &f.view, &id, WriteOp::Unstage, &[], |git, dir, c| {
        git.unstage(dir, &["new.txt".into()], c).map_err(git_error)
    })
    .unwrap()
    .1;
    assert_eq!((s.staged, s.untracked), (1, 1));

    let done = commit_blocking(&f.rt, &f.view, &id, "change lib", false, &[]).unwrap();
    assert_eq!(done.status.staged, 0);
    assert_eq!(done.status.head.as_deref(), Some(done.commit.as_str()));
    let log = log_blocking(&f.rt, &f.view, &id, GitLogScope::All, 100).unwrap();
    assert_eq!(log.commits[0].subject, "change lib");
    assert_eq!(log.head.as_deref(), Some(done.commit.as_str()));
    assert_eq!(log.branch.as_deref(), Some("main"));
    let details = detail(&f, &id, &done.commit);
    assert_eq!(details.files.len(), 1);
    assert_eq!(details.files[0].path, "src/lib.rs");

    // A branch at the first commit, switched to on the same click.
    let first = log.commits.last().unwrap().id.clone();
    let s = write_blocking(&f.rt, &f.view, &id, WriteOp::BranchCreate, &[], |git, dir, c| {
        git.create_branch(dir, "topic", &first, true, c).map_err(git_error)
    })
    .unwrap()
    .1;
    assert_eq!(s.branch.as_deref(), Some("topic"));
    assert_eq!(s.head.as_deref(), Some(first.as_str()));
    let s = write_blocking(&f.rt, &f.view, &id, WriteOp::Switch, &[], |git, dir, c| {
        git.switch_branch(dir, "main", c).map_err(git_error)
    })
    .unwrap()
    .1;
    assert_eq!(s.branch.as_deref(), Some("main"));
    let log = log_blocking(&f.rt, &f.view, &id, GitLogScope::All, 100).unwrap();
    assert!(log.refs.iter().any(|r| r.short == "topic" && r.kind == GitRefKind::Branch && !r.head));
    // Never fetch, pull or push: no remote was added, none is needed.
    assert!(f.git(&f.repo, &["remote"]).is_empty());
}

fn git_stage_blocking(f: &Fixture, id: &str, paths: &[&str]) -> RepoStatus {
    let paths: Vec<String> = paths.iter().map(|p| (*p).to_string()).collect();
    check_files(&paths).unwrap();
    write_blocking(&f.rt, &f.view, id, WriteOp::Stage, &[], |git, dir, c| git.stage(dir, &paths, c).map_err(git_error))
        .unwrap()
        .1
}

fn detail(f: &Fixture, id: &str, commit: &str) -> dardanus_git::CommitDetails {
    let entry = f.view.entry(id).unwrap();
    f.rt.worktrees.git(&f.rt).unwrap().commit_details(&entry.path, commit).unwrap()
}

#[test]
fn hooks_run_only_after_the_folders_trust_and_a_confirm_that_names_them() {
    let Some(f) = fixture() else { return };
    let log = f.tmp.path().join("hook.log");
    std::fs::create_dir_all(f.repo.join(".githooks")).unwrap();
    let hook = format!("#!/bin/sh\necho ran >> '{}'\n", log.display().to_string().replace('\\', "/"));
    std::fs::write(f.repo.join(".githooks").join("pre-commit"), hook).unwrap();
    f.git(&f.repo, &["config", "core.hooksPath", ".githooks"]);
    let id = f.root_id();

    let plan = plan_blocking(&f.rt, &f.view, &id).unwrap();
    assert_eq!(plan.trust_scope, TrustScope::Project);
    assert!(!plan.trusted);
    let commit_hooks = &plan.writes.iter().find(|w| w.write == GitWrite::Commit).unwrap().hooks;
    assert_eq!(commit_hooks.iter().map(|h| h.name.as_str()).collect::<Vec<_>>(), ["pre-commit"]);
    assert!(plan.writes.iter().find(|w| w.write == GitWrite::Stage).unwrap().hooks.is_empty());

    // Staging runs no hook here: no trust needed.
    std::fs::write(f.repo.join("x.txt"), "x\n").unwrap();
    git_stage_blocking(&f, &id, &["x.txt"]);
    // A commit would run pre-commit: refused before the trust, whatever was confirmed.
    let names = vec!["pre-commit".to_string()];
    let err = commit_blocking(&f.rt, &f.view, &id, "msg", false, &names).unwrap_err();
    assert_eq!(err.code.as_deref(), Some("trustRequired"));
    assert!(!log.exists(), "no hook ran");
    f.trust();
    assert!(plan_blocking(&f.rt, &f.view, &id).unwrap().trusted);
    // Trusted, but the hooks were not confirmed by name.
    let err = commit_blocking(&f.rt, &f.view, &id, "msg", false, &[]).unwrap_err();
    assert_eq!(err.code.as_deref(), Some("hooksNotConfirmed"));
    assert!(err.message.contains("pre-commit"));
    let wrong = vec!["commit-msg".to_string()];
    assert_eq!(
        commit_blocking(&f.rt, &f.view, &id, "msg", false, &wrong).unwrap_err().code.as_deref(),
        Some("hooksNotConfirmed")
    );
    assert!(!log.exists(), "still no hook ran");
    commit_blocking(&f.rt, &f.view, &id, "msg", false, &names).unwrap();
    assert_eq!(std::fs::read_to_string(&log).unwrap().trim(), "ran", "the user's hook ran once");
}

#[test]
fn an_outside_worktrees_hooks_never_run_from_here() {
    let Some(f) = fixture() else { return };
    let ext = f.tmp.path().join("elsewhere");
    f.git(&f.repo, &["worktree", "add", "-q", "-b", "side", ext.to_str().unwrap()]);
    std::fs::create_dir_all(ext.join(".githooks")).unwrap();
    std::fs::write(ext.join(".githooks").join("post-checkout"), "#!/bin/sh\nexit 0\n").unwrap();
    f.git(&ext, &["config", "core.hooksPath", ".githooks"]);
    f.trust();
    let list = f.list();
    let ext_id = list.repos.iter().find(|r| r.name == "elsewhere").unwrap().id.clone();
    let plan = plan_blocking(&f.rt, &f.view, &ext_id).unwrap();
    assert_eq!(plan.trust_scope, TrustScope::Outside);
    assert!(!plan.trusted);
    let names = vec!["post-checkout".to_string()];
    let err = write_blocking(&f.rt, &f.view, &ext_id, WriteOp::Switch, &names, |git, dir, c| {
        git.switch_branch(dir, "main", c).map_err(git_error)
    })
    .unwrap_err();
    assert_eq!(err.code.as_deref(), Some("hooksUntrusted"));
}

#[test]
fn credential_files_are_never_staged_diffed_or_committed_from_here() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    std::fs::write(f.repo.join(".credentials.json"), "{\"secret\":1}").unwrap();
    std::fs::create_dir_all(f.repo.join("cfg")).unwrap();
    std::fs::write(f.repo.join("cfg").join(".claude.json"), "{}").unwrap();
    // Listed by name in the status.
    let s = status_blocking(&f.rt, &f.view, &id).unwrap();
    assert!(s.files.iter().any(|x| x.path == ".credentials.json"));
    for path in [".credentials.json", "cfg/.claude.json", "CFG/.CLAUDE.JSON"] {
        assert_eq!(check_files(&[path.to_string()]).unwrap_err().code.as_deref(), Some("denied"), "{path}");
        let err = diff_blocking(&f.rt, &f.view, &id, DiffSource::Untracked { path: path.to_string() }).unwrap_err();
        assert_eq!(err.code.as_deref(), Some("denied"), "{path}");
    }
    // Staged elsewhere (the user's own terminal): the commit is refused, nothing committed.
    f.git(&f.repo, &["add", ".credentials.json"]);
    let err = commit_blocking(&f.rt, &f.view, &id, "oops", false, &[]).unwrap_err();
    assert_eq!(err.code.as_deref(), Some("protectedStaged"));
    assert_eq!(log_blocking(&f.rt, &f.view, &id, GitLogScope::Head, 10).unwrap().commits.len(), 1);
}

#[test]
fn diffs_of_the_index_the_work_tree_untracked_files_and_commits() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    std::fs::write(f.repo.join("src").join("lib.rs"), "pub fn f() {}\npub fn g() {}\n").unwrap();
    std::fs::write(f.repo.join("todo.md"), "one\ntwo\n").unwrap();
    std::fs::write(f.repo.join("blob.bin"), [0u8, 1, 2, 3]).unwrap();
    let d = diff_blocking(&f.rt, &f.view, &id, DiffSource::Unstaged { path: "src/lib.rs".into(), from: None }).unwrap();
    assert!(d.text.contains("+pub fn g() {}") && !d.binary && !d.truncated);
    let d = diff_blocking(&f.rt, &f.view, &id, DiffSource::Staged { path: "src/lib.rs".into(), from: None }).unwrap();
    assert!(d.text.is_empty());
    let d = diff_blocking(&f.rt, &f.view, &id, DiffSource::Untracked { path: "todo.md".into() }).unwrap();
    assert!(d.text.contains("@@ -0,0 +1,2 @@\n+one\n+two\n"), "{}", d.text);
    let d = diff_blocking(&f.rt, &f.view, &id, DiffSource::Untracked { path: "blob.bin".into() }).unwrap();
    assert!(d.binary && d.text.is_empty());
    let head = log_blocking(&f.rt, &f.view, &id, GitLogScope::Head, 1).unwrap().commits[0].id.clone();
    let d =
        diff_blocking(&f.rt, &f.view, &id, DiffSource::Commit { commit: head, path: "src/lib.rs".into(), from: None })
            .unwrap();
    assert!(d.text.contains("+pub fn f() {}"));
    for bad in ["../outside.txt", "C:/Windows/win.ini", "-p"] {
        assert!(diff_blocking(&f.rt, &f.view, &id, DiffSource::Unstaged { path: bad.into(), from: None }).is_err());
    }
    let err = diff_blocking(
        &f.rt,
        &f.view,
        &id,
        DiffSource::Commit { commit: "HEAD".into(), path: "src/lib.rs".into(), from: None },
    )
    .unwrap_err();
    assert!(err.message.contains("commit id"));
}

#[test]
fn a_write_while_another_runs_in_the_same_repository_is_refused() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    let _held = f.view.begin(&id).unwrap();
    std::fs::write(f.repo.join("x.txt"), "x\n").unwrap();
    let paths = vec!["x.txt".to_string()];
    let err = write_blocking(&f.rt, &f.view, &id, WriteOp::Stage, &[], |git, dir, c| {
        git.stage(dir, &paths, c).map_err(git_error)
    })
    .unwrap_err();
    assert_eq!(err.code.as_deref(), Some("gitBusy"));
}

/// Writes `count` commits on `main` (with a side branch merged every 50) through
/// `git fast-import`, which takes a stream on stdin (test setup only).
fn fast_import(f: &Fixture, dir: &Path, count: usize) {
    let mut stream = String::new();
    let mut mark = 0usize;
    let mut main_tip = 0usize;
    for i in 0..count {
        mark += 1;
        let time = 1_700_000_000 + i * 60;
        if i > 0 && i % 50 == 0 {
            // A side commit off main, then a merge of it.
            stream.push_str(&format!(
                "commit refs/heads/side\nmark :{mark}\ncommitter T <t@example.invalid> {time} +0000\ndata 9\nside work\nfrom :{main_tip}\nM 644 inline side.txt\ndata 2\n{}\n\n",
                i % 10
            ));
            let side = mark;
            mark += 1;
            stream.push_str(&format!(
                "commit refs/heads/main\nmark :{mark}\ncommitter T <t@example.invalid> {} +0000\ndata 10\nmerge side\nfrom :{main_tip}\nmerge :{side}\n\n",
                time + 30
            ));
        } else {
            let msg = format!("commit {i}");
            stream.push_str(&format!(
                "commit refs/heads/main\nmark :{mark}\ncommitter T <t@example.invalid> {time} +0000\ndata {}\n{msg}\n{}M 644 inline f.txt\ndata {}\n{i}\n\n",
                msg.len(),
                if main_tip > 0 { format!("from :{main_tip}\n") } else { String::new() },
                i.to_string().len() + 1
            ));
        }
        main_tip = mark;
    }
    std::fs::create_dir_all(dir).unwrap();
    f.git(dir, &["init", "-q", "-b", "main"]);
    let mut child = Command::new(&f.exe)
        .args(["fast-import", "--quiet"])
        .current_dir(dir)
        .env_clear()
        .envs(f.env.iter().map(|(k, v)| (k.as_str(), v.as_str())))
        .stdin(Stdio::piped())
        .spawn()
        .unwrap();
    child.stdin.take().unwrap().write_all(stream.as_bytes()).unwrap();
    assert!(child.wait().unwrap().success());
    f.git(dir, &["reset", "-q", "--hard", "main"]);
}

#[test]
fn ten_thousand_commits_read_in_one_log_call() {
    let Some(f) = fixture() else { return };
    let big = f.repo.join("big");
    fast_import(&f, &big, 10_000);
    let id = f.list().repos.iter().find(|r| r.name == "big").unwrap().id.clone();
    let started = Instant::now();
    let log = log_blocking(&f.rt, &f.view, &id, GitLogScope::All, 20_000).unwrap();
    let elapsed = started.elapsed();
    assert!(log.commits.len() > 10_000, "{}", log.commits.len());
    assert!(!log.more);
    let json = serde_json::to_vec(&log).unwrap();
    eprintln!(
        "W4-04 perf: git_log of {} commits took {} ms, {} KiB of JSON",
        log.commits.len(),
        elapsed.as_millis(),
        json.len() / 1024
    );
    assert!(elapsed.as_secs() < 20, "the log read took {elapsed:?}");
    // A page of it.
    let page = log_blocking(&f.rt, &f.view, &id, GitLogScope::Head, 500).unwrap();
    assert_eq!(page.commits.len(), 500);
    assert!(page.more);
}
