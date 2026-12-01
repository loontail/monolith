//! `git_op` writes on clicks: whose trust lets a repository's hooks run, files that became
//! folders, links, writes that meet one another, a cancel, and the identity a write acts as.

use std::sync::Mutex;
use std::time::Duration;

use monolith_git::{IdentityRefusal, ProcessIdentities, ProcessIdentity, ProcessUse, RepoRoots};

use super::*;
use crate::git::state::Class;
use crate::git::views::{ChangeGroup, OpNeed, SwitchTarget};

fn staged(d: &RepoDetail) -> Vec<&str> {
    d.files.iter().filter(|c| c.group == ChangeGroup::Staged).map(|c| c.path.as_str()).collect()
}

fn unstaged(d: &RepoDetail) -> Vec<&str> {
    d.files.iter().filter(|c| c.group == ChangeGroup::Unstaged).map(|c| c.path.as_str()).collect()
}

fn done(r: Result<OpResult, CommandError>) -> RepoDetail {
    match r.unwrap() {
        OpResult::Done { detail, .. } => detail,
        other => panic!("{other:?}"),
    }
}

fn stage(paths: &[&str]) -> GitOp {
    GitOp::Stage { paths: paths.iter().map(|p| (*p).to_string()).collect() }
}

fn commit(message: &str, amend: bool) -> GitOp {
    GitOp::Commit { message: message.into(), amend, skip_hooks: false }
}

impl Fixture {
    /// A hook of the repository's own folder that runs `script`.
    fn hook(&self, name: &str, script: &str) {
        write_program(&self.repo.join(".git").join("hooks").join(name), &format!("#!/bin/sh\n{script}\n"));
    }
}

#[test]
fn stage_unstage_commit_amend_branch_and_switch_on_clicks() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    let first = f.head();
    f.write("src/lib.rs", "pub fn g() {}\n");
    f.write("new.txt", "new\n");

    let d = done(f.op(&id, stage(&["new.txt"])));
    assert_eq!((staged(&d), unstaged(&d)), (vec!["new.txt"], vec!["src/lib.rs"]));
    assert_eq!(staged(&done(f.op(&id, stage(&["src/lib.rs"])))).len(), 2);
    let d = done(f.op(&id, GitOp::Unstage { paths: vec!["new.txt".into()] }));
    assert_eq!((staged(&d), unstaged(&d)), (vec!["src/lib.rs"], vec!["new.txt"]));

    let d = done(f.op(&id, commit("change lib", false)));
    assert!(staged(&d).is_empty());
    assert_eq!(d.head_message.as_deref(), Some("change lib"));
    let head = d.brief.head.oid.clone().unwrap();
    let made = read::commit_view(&f.open(&id).unwrap(), &head).unwrap();
    assert_eq!((made.subject.as_str(), made.files.len()), ("change lib", 1));
    assert_eq!(made.files[0].path, "src/lib.rs");

    // A branch at the first commit, switched to on the same click.
    let d = done(f.op(&id, GitOp::BranchCreate { name: "topic".into(), start: Some(first.clone()), switch: true }));
    assert_eq!(d.brief.head.branch.as_deref(), Some("topic"));
    assert_eq!(d.brief.head.oid.as_deref(), Some(first.as_str()));
    let d = done(f.op(&id, GitOp::Switch { to: SwitchTarget::Local { name: "main".into() } }));
    assert_eq!(d.brief.head.branch.as_deref(), Some("main"));
    let refs = read::refs(&f.rt, &f.view, &f.open(&id).unwrap()).unwrap();
    assert!(refs.locals.iter().any(|r| r.name == "topic" && !r.current));
    // Amend replaces the message.
    let d = done(f.op(&id, commit("change the lib", true)));
    assert_eq!(d.head_message.as_deref(), Some("change the lib"));
    assert_eq!(f.git(&f.repo, &["rev-list", "--count", "HEAD"]), "2");
    assert!(f.git(&f.repo, &["remote"]).is_empty());
    for paths in [&[][..], &["../x"], &[".git/config"], &["C:/x"]] {
        assert!(code(f.op(&id, stage(paths))).is_some(), "{paths:?}");
    }
}

#[test]
fn a_branch_is_made_without_switching_and_the_changes_stay_where_they_are() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    let first = f.head();
    f.write("src/lib.rs", "pub fn g() {}\n");
    f.commit(&f.repo, "second");
    f.write("src/lib.rs", "pub fn h() {}\n");
    let make = |name: &str, start: Option<String>| GitOp::BranchCreate { name: name.into(), start, switch: false };
    // At the first commit: HEAD, its commit and the changed file stay; nothing asks about them.
    let d = done(f.op(&id, make("later", Some(first.clone()))));
    assert_eq!(d.brief.head.branch.as_deref(), Some("main"));
    assert_ne!(d.brief.head.oid.as_deref(), Some(first.as_str()));
    assert_eq!(unstaged(&d), vec!["src/lib.rs"]);
    assert_eq!(f.git(&f.repo, &["rev-parse", "refs/heads/later"]), first);
    // Without a start, at HEAD's commit; a name that is taken is refused.
    let d = done(f.op(&id, make("here", None)));
    assert_eq!(f.git(&f.repo, &["rev-parse", "refs/heads/here"]), d.brief.head.oid.unwrap());
    let taken = f.op(&id, make("later", None)).unwrap();
    assert!(matches!(taken, OpResult::Failed { .. }), "{taken:?}");
    assert_eq!(f.git(&f.repo, &["rev-parse", "refs/heads/later"]), first);
    let refs = read::refs(&f.rt, &f.view, &f.open(&id).unwrap()).unwrap();
    assert!(refs.locals.iter().filter(|r| r.name != "main").all(|r| !r.current && r.upstream.is_none()));
}

/// Two projects share the repository: the one whose folder it is, and one in a subfolder.
#[test]
fn hooks_run_at_first_sight_on_the_trust_of_any_project_that_covers_the_repository() {
    for id in ["p0", "p2"] {
        for trusted in ["", "p1", id] {
            let Some(f) = fixture() else { return };
            f.hook("pre-commit", "exit 0");
            let web = f.store_project(id, &f.repo.join("src"));
            let root = f.root_id();
            registry::scan_now(&f.rt, &f.view, &web.id).unwrap();
            if !trusted.is_empty() {
                let project = ProjectId::new(trusted);
                let s = crate::trust::status_of(&f.rt, &project, None, None).unwrap();
                crate::trust::accept(&f.rt, &project, &s.fingerprint, None, None).unwrap();
            }
            f.write("x.txt", "x\n");
            done(f.op(&root, stage(&["x.txt"])));
            match f.op(&root, commit("msg", false)).unwrap() {
                OpResult::Done { .. } => assert!(!trusted.is_empty(), "{id} {trusted}: ran without a trust"),
                OpResult::Need { need: OpNeed::Programs { items } } => {
                    assert!(trusted.is_empty(), "{id} {trusted}: asked although trusted");
                    assert_eq!(items.iter().map(|i| i.name.as_str()).collect::<Vec<_>>(), ["pre-commit"]);
                }
                other => panic!("{id} {trusted}: {other:?}"),
            }
        }
    }
}

#[test]
fn an_outside_worktrees_hooks_are_asked_about_even_in_a_trusted_project() {
    let Some(f) = fixture() else { return };
    let ext = f.tmp.path().join("elsewhere");
    f.git(&f.repo, &["worktree", "add", "-q", "-b", "side", ext.to_str().unwrap()]);
    let log = f.tmp.path().join("ran.log");
    f.hook("post-checkout", &format!("echo ran >> '{}'", log.display().to_string().replace('\\', "/")));
    f.trust();
    let id = named(&f.list(), "elsewhere").id;
    let asked = f.op(&id, GitOp::BranchCreate { name: "x".into(), start: None, switch: true }).unwrap();
    assert!(
        matches!(&asked, OpResult::Need { need: OpNeed::Programs { items } } if items[0].name == "post-checkout"),
        "{asked:?}"
    );
    assert!(!log.exists(), "no hook ran");
    assert_eq!(f.git(&ext, &["branch", "--show-current"]), "side");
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
    done(f.op(&id, stage(&["a.txt"])));
    let index = || f.git(&f.repo, &["ls-files"]);
    assert_eq!(index(), ".gitignore\nsrc/lib.rs");
    // As "stage all" names them.
    f.git(&f.repo, &["reset", "-q"]);
    let d = done(f.op(&id, stage(&["a.txt", "a.txt/b"])));
    assert!(staged(&d).contains(&"a.txt/b") && unstaged(&d) == ["a.txt/c"], "{:?}", d.files);
    assert_eq!(index(), ".gitignore\na.txt/b\nsrc/lib.rs");
    // A folder git has no change of is no file.
    assert_eq!(code(f.op(&id, stage(&["src"]))).as_deref(), Some("invalid"));
}

#[cfg(windows)]
#[test]
fn a_link_to_a_folder_brings_nothing_of_it_into_the_index() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    let outside = f.tmp.path().join("outside");
    std::fs::create_dir_all(&outside).unwrap();
    std::fs::write(outside.join("secret.txt"), "s\n").unwrap();
    link(&f.repo.join("junction"), &outside);
    let in_index = || f.git(&f.repo, &["ls-files"]).contains("secret");
    assert_eq!(code(f.op(&id, stage(&["junction"]))).as_deref(), Some("invalid"));
    assert_eq!(code(f.op(&id, stage(&["junction/secret.txt"]))).as_deref(), Some("invalid"));
    assert!(!in_index());
    let _ = f.op(&id, GitOp::StageAll);
    assert!(!in_index());
    // Nothing of it is listed, put aside or discarded: it is another folder's.
    assert!(f.detail(&id).files.iter().all(|c| !c.path.starts_with("junction")), "{:?}", f.detail(&id).files);
    f.write("mine.txt", "m\n");
    done(f.op(&id, GitOp::StashPush { message: None, paths: None, staged: false }));
    assert!(outside.join("secret.txt").is_file() && !f.repo.join("mine.txt").exists());
    assert!(!f.git(&f.repo, &["show", "--name-only", "stash@{0}^3"]).contains("secret"));
    f.write("mine.txt", "m\n");
    let _ = f.op(&id, GitOp::DiscardAll);
    let _ = f.answer(&id, GitOp::DiscardAll, OpAnswer::Yes);
    assert!(outside.join("secret.txt").is_file() && !f.repo.join("mine.txt").exists());
    // Symbolic links need a privilege on Windows.
    if std::os::windows::fs::symlink_dir(&outside, f.repo.join("link")).is_ok() {
        let _ = f.op(&id, stage(&["link"]));
        let _ = f.op(&id, GitOp::StageAll);
        assert!(!in_index());
    }
}

/// Git keeps a symbolic link as the link itself: nothing of the folder it leads to comes into the
/// index or a stash, and a discard does not take the link.
#[cfg(unix)]
#[test]
fn a_symbolic_link_to_a_folder_brings_nothing_of_it_into_the_index() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    let outside = f.tmp.path().join("outside");
    std::fs::create_dir_all(&outside).unwrap();
    std::fs::write(outside.join("secret.txt"), "s\n").unwrap();
    link(&f.repo.join("link"), &outside);
    let in_index = || f.git(&f.repo, &["ls-files", "-s"]);
    // Git itself refuses a path beyond the link.
    let through = f.op(&id, stage(&["link/secret.txt"])).unwrap();
    assert!(!matches!(through, OpResult::Done { .. }), "{through:?}");
    done(f.op(&id, GitOp::StageAll));
    let index = in_index();
    assert!(!index.contains("secret") && index.contains("120000 "), "the link as a link: {index}");
    assert!(f.detail(&id).files.iter().all(|c| !c.path.starts_with("link/")), "{:?}", f.detail(&id).files);
    f.git(&f.repo, &["reset", "-q"]);
    f.write("mine.txt", "m\n");
    done(f.op(&id, GitOp::StashPush { message: None, paths: None, staged: false }));
    assert!(outside.join("secret.txt").is_file() && !f.repo.join("mine.txt").exists());
    assert!(!f.git(&f.repo, &["show", "--name-only", "stash@{0}^3"]).contains("secret"));
    // The stash took the link along; a new one for the discard.
    assert!(std::fs::symlink_metadata(f.repo.join("link")).is_err());
    link(&f.repo.join("link"), &outside);
    f.write("mine.txt", "m\n");
    let _ = f.op(&id, GitOp::DiscardAll);
    // A link goes to the Trash in the Finder, where its target is plain to see; never from here.
    assert_eq!(code(f.answer(&id, GitOp::DiscardAll, OpAnswer::Yes)).as_deref(), Some("denied"));
    assert!(outside.join("secret.txt").is_file() && f.repo.join("mine.txt").exists() && f.binned().is_empty());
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
    assert_eq!(code(f.op(&id, stage(&["x.txt"]))).as_deref(), Some("gitBusy"));
    done(f.op(&other, stage(&["y.txt"])));
    drop(held);
    done(f.op(&id, stage(&["x.txt"])));
    // Branches belong to the repository.
    let _held = f.rt.git.begin(&roots, &[Class::Refs]).unwrap();
    let create = f.op(&other, GitOp::BranchCreate { name: "b".into(), start: None, switch: true });
    assert_eq!(code(create).as_deref(), Some("gitBusy"));
}

#[test]
fn a_cancelled_commit_leaves_anothers_lock_and_a_free_checkout() {
    let Some(f) = fixture() else { return };
    let began = f.tmp.path().join("began.txt");
    f.hook("pre-commit", &format!("echo x > '{}'\nsleep 30", began.display().to_string().replace('\\', "/")));
    let id = f.root_id();
    f.trust();
    let head = f.head();
    f.write("x.txt", "x\n");
    done(f.op(&id, stage(&["x.txt"])));
    // Another process's lock, of a file this commit does not take.
    let theirs = f.repo.join(".git").join("shallow.lock");
    std::fs::write(&theirs, "").unwrap();
    let result = std::thread::scope(|s| {
        let commit = s.spawn(|| f.op(&id, commit("never made", false)));
        let until = std::time::Instant::now() + Duration::from_secs(20);
        while !began.exists() {
            assert!(std::time::Instant::now() < until, "the hook never began");
            std::thread::sleep(Duration::from_millis(20));
        }
        // It is the running operation with the highest id.
        assert!((1..100).rev().any(|op| f.rt.git.ops().cancel(op)));
        commit.join().unwrap()
    });
    assert!(matches!(result, Ok(OpResult::Cancelled { .. })), "{result:?}");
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
    done(f.op(&id, stage(&["y.txt"])));
}

/// What a hook's own git says of paths too long for Windows (husky and lint-staged run `git
/// status`) is no failure of a commit that was made: it is done, and Undo takes it back.
#[test]
fn a_commit_whose_hooks_speak_of_long_paths_is_done_and_kept_for_undo() {
    let Some(f) = fixture() else { return };
    let said = "echo \"warning: could not open directory 'a/b/': Filename too long\" >&2\n\
                echo 'x.txt: Filename too long' >&2";
    f.hook("pre-commit", said);
    f.hook("post-commit", said);
    let id = f.root_id();
    f.trust();
    let before = f.head();
    f.write("x.txt", "x\n");
    done(f.op(&id, stage(&["x.txt"])));
    let d = done(f.op(&id, commit("with hooks", false)));
    assert_eq!(d.head_message.as_deref(), Some("with hooks"));
    assert!(staged(&d).is_empty());
    assert_eq!(d.undo.map(|u| u.kind).as_deref(), Some("commit"));
    done(f.op(&id, GitOp::Undo));
    assert_eq!(f.head(), before);
    assert_eq!(staged(&f.detail(&id)), ["x.txt"]);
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
    f.rt.git.set_identities(Arc::new(Sam { nobody: true, asked: Mutex::default() }));
    let writes = |started: &[Vec<String>]| started.iter().flatten().any(|a| a == "add" || a == "update-index");
    let started = f.runs.args_of(|| assert_eq!(code(f.op(&id, stage(&["x.txt"]))).as_deref(), Some("noIdentity")));
    // Reads that look for its hooks at most; nothing that writes.
    assert!(!writes(&started), "{started:?}");
    assert_eq!(unstaged(&f.detail(&id)), ["x.txt"]);

    let sam = Arc::new(Sam { nobody: false, asked: Mutex::default() });
    f.rt.git.set_identities(Arc::clone(&sam) as Arc<dyn ProcessIdentities>);
    f.detail(&id);
    assert!(crate::git::lock(&sam.asked).is_empty(), "a read is nobody's");
    let started = f.runs.args_of(|| done(f.op(&id, stage(&["x.txt"]))));
    assert!(writes(&started), "{started:?}");
    let d = done(f.op(&id, commit("as Sam", false)));
    let made = read::commit_view(&f.open(&id).unwrap(), d.brief.head.oid.as_deref().unwrap()).unwrap();
    assert_eq!((made.author.name.as_str(), made.author.email.as_str()), ("Sam", "sam@x.invalid"));
    let asked = std::mem::take(&mut *crate::git::lock(&sam.asked));
    assert!(asked.iter().all(|(top, _)| monolith_git::same_path(top, &f.repo)));
    let uses: Vec<ProcessUse> = asked.into_iter().map(|(_, u)| u).collect();
    assert_eq!(uses, [ProcessUse::Write, ProcessUse::Commit], "once per write");
}
