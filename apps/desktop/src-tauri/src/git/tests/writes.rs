//! The W4-04 view's writes on the new engine, and what `git_op` answers until its operations are
//! built.

use std::sync::Mutex;
use std::time::Duration;

use monolith_core::GitProfileId;
use monolith_git::{IdentityRefusal, ProcessIdentities, ProcessIdentity, ProcessUse, RepoRoots};

use super::*;
use crate::git::legacy::{self, GitWrite, TrustScope};
use crate::git::ops;
use crate::git::state::Class;
use crate::git::views::{
    ChangeGroup, DiffSource, GitOp, IgnoreWhat, OpAnswer, Picks, ResetMode, ResolveHow, SwitchTarget,
};

fn staged(d: &RepoDetail) -> Vec<&str> {
    d.files.iter().filter(|c| c.group == ChangeGroup::Staged).map(|c| c.path.as_str()).collect()
}

fn unstaged(d: &RepoDetail) -> Vec<&str> {
    d.files.iter().filter(|c| c.group == ChangeGroup::Unstaged).map(|c| c.path.as_str()).collect()
}

impl Fixture {
    fn stage(&self, id: &str, paths: &[&str]) -> Result<RepoDetail, CommandError> {
        let paths: Vec<String> = paths.iter().map(|p| (*p).to_string()).collect();
        legacy::stage(&self.rt, &self.view, id, &paths, &[])
    }

    fn pre_commit(&self, script: &str) -> Vec<String> {
        std::fs::create_dir_all(self.repo.join(".githooks")).unwrap();
        std::fs::write(self.repo.join(".githooks").join("pre-commit"), format!("#!/bin/sh\n{script}\n")).unwrap();
        self.git(&self.repo, &["config", "core.hooksPath", ".githooks"]);
        vec!["pre-commit".to_string()]
    }
}

#[test]
fn stage_unstage_commit_branch_and_switch_on_clicks() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    let first = f.head();
    f.write("src/lib.rs", "pub fn g() {}\n");
    f.write("new.txt", "new\n");

    let d = f.stage(&id, &["new.txt"]).unwrap();
    assert_eq!((staged(&d), unstaged(&d)), (vec!["new.txt"], vec!["src/lib.rs"]));
    let d = f.stage(&id, &["src/lib.rs"]).unwrap();
    assert_eq!(staged(&d).len(), 2);
    let d = legacy::unstage(&f.rt, &f.view, &id, &["new.txt".into()], &[]).unwrap();
    assert_eq!((staged(&d), unstaged(&d)), (vec!["src/lib.rs"], vec!["new.txt"]));

    let done = legacy::commit(&f.rt, &f.view, &id, "change lib", false, &[]).unwrap();
    assert!(staged(&done.detail).is_empty());
    assert_eq!(done.detail.brief.head.oid.as_deref(), Some(done.commit.as_str()));
    assert_eq!(done.detail.head_message.as_deref(), Some("change lib"));
    let commit = read::commit_view(&f.open(&id).unwrap(), &done.commit).unwrap();
    assert_eq!((commit.subject.as_str(), commit.files.len()), ("change lib", 1));
    assert_eq!(commit.files[0].path, "src/lib.rs");

    // A branch at the first commit, switched to on the same click.
    let d = legacy::branch_create(&f.rt, &f.view, &id, ("topic", &first), true, &[]).unwrap();
    assert_eq!(d.brief.head.branch.as_deref(), Some("topic"));
    assert_eq!(d.brief.head.oid.as_deref(), Some(first.as_str()));
    let d = legacy::switch(&f.rt, &f.view, &id, "main", &[]).unwrap();
    assert_eq!(d.brief.head.branch.as_deref(), Some("main"));
    let refs = read::refs(&f.rt, &f.view, &f.open(&id).unwrap()).unwrap();
    assert!(refs.locals.iter().any(|r| r.name == "topic" && !r.current));
    // Amend replaces the message.
    let done = legacy::commit(&f.rt, &f.view, &id, "change the lib", true, &[]).unwrap();
    assert_eq!(done.detail.head_message.as_deref(), Some("change the lib"));
    assert!(f.git(&f.repo, &["remote"]).is_empty());
    for paths in [&[][..], &["../x"], &["-a"]] {
        assert!(f.stage(&id, paths).is_err(), "{paths:?}");
    }
}

#[test]
fn hooks_run_only_after_the_folders_trust_and_a_confirm_that_names_them() {
    let Some(f) = fixture() else { return };
    let log = f.tmp.path().join("hook.log");
    let names = f.pre_commit(&format!("echo ran >> '{}'", log.display().to_string().replace('\\', "/")));
    let id = f.root_id();

    let plan = legacy::plan(&f.rt, &f.view, &id).unwrap();
    assert_eq!(plan.trust_scope, TrustScope::Project);
    assert!(!plan.trusted);
    let commit_hooks = &plan.writes.iter().find(|w| w.write == GitWrite::Commit).unwrap().hooks;
    assert_eq!(commit_hooks.iter().map(|h| h.name.as_str()).collect::<Vec<_>>(), ["pre-commit"]);
    assert!(plan.writes.iter().find(|w| w.write == GitWrite::Stage).unwrap().hooks.is_empty());

    // Staging runs no hook here: no trust needed.
    f.write("x.txt", "x\n");
    f.stage(&id, &["x.txt"]).unwrap();
    // A commit would run pre-commit: refused before the trust, whatever was confirmed.
    let commit = |hooks: &[String]| legacy::commit(&f.rt, &f.view, &id, "msg", false, hooks);
    assert_eq!(code(commit(&names)).as_deref(), Some("trustRequired"));
    assert!(!log.exists(), "no hook ran");
    f.trust();
    assert!(legacy::plan(&f.rt, &f.view, &id).unwrap().trusted);
    // Trusted, but the hooks were not confirmed by name.
    let err = commit(&[]).unwrap_err();
    assert_eq!(err.code.as_deref(), Some("hooksNotConfirmed"));
    assert!(err.message.contains("pre-commit"));
    assert_eq!(code(commit(&["commit-msg".to_string()])).as_deref(), Some("hooksNotConfirmed"));
    assert!(!log.exists(), "still no hook ran");
    commit(&names).unwrap();
    assert_eq!(std::fs::read_to_string(&log).unwrap().trim(), "ran", "the user's hook ran once");
}

/// Two projects share the repository: the one whose folder it is, and one in a subfolder.
#[test]
fn hooks_run_on_the_trust_of_any_project_that_covers_the_repository() {
    for id in ["p0", "p2"] {
        for trusted in ["", "p1", id] {
            let Some(f) = fixture() else { return };
            let names = f.pre_commit("exit 0");
            let web = f.store_project(id, &f.repo.join("src"));
            let root = f.root_id();
            registry::scan_now(&f.rt, &f.view, &web.id).unwrap();
            if !trusted.is_empty() {
                let project = ProjectId::new(trusted);
                let s = crate::trust::status_of(&f.rt, &project, None, None).unwrap();
                crate::trust::accept(&f.rt, &project, &s.fingerprint, None, None).unwrap();
            }
            let plan = legacy::plan(&f.rt, &f.view, &root).unwrap();
            assert_eq!((plan.trust_scope, plan.trusted), (TrustScope::Project, !trusted.is_empty()), "{id} {trusted}");
            f.write("x.txt", "x\n");
            f.stage(&root, &["x.txt"]).unwrap();
            let commit = legacy::commit(&f.rt, &f.view, &root, "msg", false, &names);
            let refused = trusted.is_empty().then(|| "trustRequired".to_string());
            assert_eq!(code(commit), refused, "{id} {trusted}");
        }
    }
}

#[test]
fn a_file_whose_name_is_a_folder_now_is_staged_as_gone() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    f.write("a.txt", "a\n");
    f.commit(&f.repo, "file");
    std::fs::remove_file(f.repo.join("a.txt")).unwrap();
    f.write("a.txt/b", "b\n");
    f.write("a.txt/c", "c\n");
    // The file alone: nothing of the folder comes along.
    f.stage(&id, &["a.txt"]).unwrap();
    let index = || f.git(&f.repo, &["ls-files"]);
    assert_eq!(index(), ".gitignore\nsrc/lib.rs");
    // As "stage all" names them.
    f.git(&f.repo, &["reset", "-q"]);
    let d = f.stage(&id, &["a.txt", "a.txt/b"]).unwrap();
    assert!(staged(&d).contains(&"a.txt/b") && unstaged(&d) == ["a.txt/c"], "{:?}", d.files);
    assert_eq!(index(), ".gitignore\na.txt/b\nsrc/lib.rs");
    // Other folders are no files, whatever is in them.
    f.write("fresh/x.txt", "x\n");
    for folder in ["src", "a.txt", "fresh"] {
        assert_eq!(code(f.stage(&id, &[folder])).as_deref(), Some("invalid"), "{folder}");
    }
}

#[cfg(windows)]
#[test]
fn a_link_to_a_folder_brings_nothing_of_it_into_the_index() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    let outside = f.tmp.path().join("outside");
    std::fs::create_dir_all(&outside).unwrap();
    std::fs::write(outside.join("secret.txt"), "s\n").unwrap();
    junction(&f.repo.join("junction"), &outside);
    let _ = f.stage(&id, &["junction"]);
    assert!(!f.git(&f.repo, &["ls-files"]).contains("secret"));
    // Symbolic links need a privilege on Windows.
    if std::os::windows::fs::symlink_dir(&outside, f.repo.join("link")).is_ok() {
        let _ = f.stage(&id, &["link"]);
        assert!(!f.git(&f.repo, &["ls-files"]).contains("secret"));
    }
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
    let id = named(&f.list(), "elsewhere").id;
    let plan = legacy::plan(&f.rt, &f.view, &id).unwrap();
    assert_eq!(plan.trust_scope, TrustScope::Outside);
    assert!(!plan.trusted);
    let switch = legacy::switch(&f.rt, &f.view, &id, "main", &["post-checkout".to_string()]);
    assert_eq!(code(switch).as_deref(), Some("hooksUntrusted"));
}

#[test]
fn a_write_while_another_runs_in_the_same_checkout_is_refused() {
    let Some(f) = fixture() else { return };
    let ext = f.tmp.path().join("elsewhere");
    f.git(&f.repo, &["worktree", "add", "-q", "-b", "side", ext.to_str().unwrap()]);
    let list = f.list();
    let (id, other) = (row(&list, RepoKind::Root).id, named(&list, "elsewhere").id);
    f.write("x.txt", "x\n");
    std::fs::write(ext.join("y.txt"), "y\n").unwrap();
    let roots = f.open(&id).unwrap().checkout.roots.clone();
    let held = f.rt.git.begin(&roots, &[Class::Index]).unwrap();
    assert_eq!(code(f.stage(&id, &["x.txt"])).as_deref(), Some("gitBusy"));
    assert!(f.stage(&other, &["y.txt"]).is_ok(), "another checkout has its own index");
    drop(held);
    assert!(f.stage(&id, &["x.txt"]).is_ok());
    // Branches belong to the repository.
    let _held = f.rt.git.begin(&roots, &[Class::Refs]).unwrap();
    let create = legacy::branch_create(&f.rt, &f.view, &other, ("b", &f.head()), false, &[]);
    assert_eq!(code(create).as_deref(), Some("gitBusy"));
}

#[test]
fn a_write_can_be_cancelled_and_leaves_nothing_behind() {
    let Some(f) = fixture() else { return };
    let began = f.tmp.path().join("began.txt");
    let names = f.pre_commit(&format!("echo x > '{}'\nsleep 30", began.display().to_string().replace('\\', "/")));
    let id = f.root_id();
    f.trust();
    let head = f.head();
    f.write("x.txt", "x\n");
    f.stage(&id, &["x.txt"]).unwrap();
    // Another process's lock, of a file this commit does not take.
    let theirs = f.repo.join(".git").join("shallow.lock");
    std::fs::write(&theirs, "").unwrap();
    std::thread::sleep(Duration::from_millis(100));
    let err = std::thread::scope(|s| {
        let commit = s.spawn(|| legacy::commit(&f.rt, &f.view, &id, "never made", false, &names));
        let until = std::time::Instant::now() + Duration::from_secs(20);
        while !began.exists() {
            assert!(std::time::Instant::now() < until, "the hook never began");
            std::thread::sleep(Duration::from_millis(20));
        }
        // It is the running operation with the highest id.
        assert!((1..100).rev().any(|op| f.rt.git.ops().cancel(op)));
        commit.join().unwrap().unwrap_err()
    });
    assert_eq!(err.code.as_deref(), Some("cancelled"));
    assert_eq!(f.head(), head);
    let locks: Vec<String> = snapshot(&f.repo.join(".git"))
        .into_iter()
        .map(|(name, _, _)| name)
        .filter(|name| name.ends_with(".lock"))
        .collect();
    assert_eq!(locks, ["shallow.lock"], "another's lock stays, its own are gone");
    // The checkout is free at once.
    assert_eq!(staged(&f.detail(&id)), ["x.txt"]);
    f.write("y.txt", "y\n");
    assert!(f.stage(&id, &["y.txt"]).is_ok());
}

/// Acts as Sam, or as nobody.
struct Sam {
    nobody: bool,
    asked: Mutex<Vec<(PathBuf, ProcessUse)>>,
}

impl ProcessIdentities for Sam {
    fn process(&self, _git: &Git, repo: &RepoRoots, use_: ProcessUse) -> Result<ProcessIdentity, IdentityRefusal> {
        crate::git::lock(&self.asked).push((repo.top_level.clone(), use_));
        if self.nobody {
            return Err(IdentityRefusal::NoIdentity);
        }
        let named = |name: &str, value: &str| (name.to_string(), value.to_string());
        Ok(ProcessIdentity {
            env: vec![named("GIT_AUTHOR_NAME", "Sam"), named("GIT_AUTHOR_EMAIL", "sam@x.invalid")],
            ..ProcessIdentity::none()
        })
    }
}

#[test]
fn a_write_acts_as_the_repositorys_identity_and_a_refusal_starts_nothing() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    f.git(&f.repo, &["config", "user.name", "Of the repository"]);
    f.write("x.txt", "x\n");
    let sam = Arc::new(Sam { nobody: false, asked: Mutex::default() });
    f.rt.git.set_identities(Arc::clone(&sam) as Arc<dyn ProcessIdentities>);
    f.detail(&id);
    assert!(crate::git::lock(&sam.asked).is_empty(), "a read is nobody's");
    f.stage(&id, &["x.txt"]).unwrap();
    let done = legacy::commit(&f.rt, &f.view, &id, "as Sam", false, &[]).unwrap();
    let commit = read::commit_view(&f.open(&id).unwrap(), &done.commit).unwrap();
    assert_eq!((commit.author.name.as_str(), commit.author.email.as_str()), ("Sam", "sam@x.invalid"));
    let asked = std::mem::take(&mut *crate::git::lock(&sam.asked));
    assert!(asked.iter().all(|(top, _)| monolith_git::same_path(top, &f.repo)));
    let uses: Vec<ProcessUse> = asked.into_iter().map(|(_, u)| u).collect();
    assert_eq!(uses, [ProcessUse::Write, ProcessUse::Commit], "once per write");

    f.rt.git.set_identities(Arc::new(Sam { nobody: true, asked: Mutex::default() }));
    f.write("y.txt", "y\n");
    let runs = f.runs.of(|| assert_eq!(code(f.stage(&id, &["y.txt"])).as_deref(), Some("noIdentity")));
    assert!(runs <= 1, "looking for hooks at most: {runs}");
    assert_eq!(unstaged(&f.detail(&id)), ["y.txt"]);
}

#[test]
fn every_operation_answers_not_built_and_changes_nothing() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    f.write("x.txt", "x\n");
    let before = snapshot(&f.repo.join(".git"));
    let oid = || "a".repeat(40);
    let name = || "x".to_string();
    let source = || DiffSource::Unstaged { path: "src/lib.rs".into(), from: None };
    let picks = || Picks { old: vec![1], new: vec![] };
    let version = monolith_core::workspace::FileVersion { size: 0, mtime_ms: 0, tag: String::new(), sha256: None };
    for op in [
        GitOp::Stage { paths: vec!["x.txt".into()] },
        GitOp::StageAll,
        GitOp::UnstageAll,
        GitOp::StageLines { source: source(), rev: "ab".into(), picks: picks() },
        GitOp::DiscardAll,
        GitOp::Ignore { what: IgnoreWhat::File { path: "x.txt".into() } },
        GitOp::Commit { message: "m".into(), amend: false, skip_hooks: false },
        GitOp::Fetch { remote: None },
        GitOp::Pull,
        GitOp::Push,
        GitOp::Publish,
        GitOp::Switch { to: SwitchTarget::Local { name: "main".into() } },
        GitOp::BranchCreate { name: name(), start: None },
        GitOp::TagCreate { name: name(), commit: oid(), message: None },
        GitOp::RemoteAdd { name: name(), address: "https://h/o/r".into() },
        GitOp::Merge { name: name() },
        GitOp::Reset { commit: oid(), mode: ResetMode::Hard },
        GitOp::Proceed,
        GitOp::Abort,
        GitOp::Resolve { path: "x.txt".into(), how: ResolveHow::Text { text: String::new(), version } },
        GitOp::StashPush { message: None, paths: None, staged: false },
        GitOp::WorktreeLock { path: r"C:\wt".into() },
        GitOp::SubmoduleUpdate { paths: vec!["libs/a".into()] },
        GitOp::RemoveLock,
        GitOp::AllowLongPaths,
        GitOp::Download { source: source() },
        GitOp::Undo,
        GitOp::Redo,
    ] {
        let answer = ops::run_op(&f.rt, &f.view, &id, &op, Some(&OpAnswer::Yes));
        assert_eq!(code(answer).as_deref(), Some("notBuilt"), "{op:?}");
    }
    // What is refused is refused before that.
    let bad = GitOp::Stage { paths: vec!["../x".into()] };
    assert_eq!(code(ops::run_op(&f.rt, &f.view, &id, &bad, None)).as_deref(), Some("invalid"));
    let unknown = ops::run_op(&f.rt, &f.view, "0123456789abcdef", &GitOp::StageAll, None);
    assert_eq!(code(unknown).as_deref(), Some("repoUnknown"));
    let wrong = OpAnswer::Force { expected: "HEAD".into() };
    assert_eq!(code(ops::run_op(&f.rt, &f.view, &id, &GitOp::ForcePush, Some(&wrong))).as_deref(), Some("invalid"));
    let roots = f.open(&id).unwrap().checkout.roots.clone();
    let held = f.rt.git.begin(&roots, &[Class::Index]).unwrap();
    assert_eq!(code(ops::run_op(&f.rt, &f.view, &id, &GitOp::StageAll, None)).as_deref(), Some("gitBusy"));
    assert_eq!(code(ops::run_op(&f.rt, &f.view, &id, &GitOp::Push, None)).as_deref(), Some("notBuilt"));
    drop(held);

    let clone = |url: &str, profile: Option<&str>| {
        let profile = profile.map(GitProfileId::new);
        code(ops::clone(&f.rt, &f.project.id, url, profile.as_ref()))
    };
    assert_eq!(clone("https://h/o/r.git", None).as_deref(), Some("notBuilt"));
    assert_eq!(clone("ext::sh -c evil", None).as_deref(), Some("invalid"));
    assert_eq!(clone("https://h/o/r.git", Some("../x")).as_deref(), Some("invalid"));
    assert_eq!(snapshot(&f.repo.join(".git")), before);
    assert!(f.rt.git.ops().output(1).is_none());
}
