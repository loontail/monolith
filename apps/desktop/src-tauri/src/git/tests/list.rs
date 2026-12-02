//! A project's repositories: what is listed, what its folder says, trust, and what is known
//! before the folder was looked through.

use std::path::Path;
use std::sync::Arc;
use std::time::{Duration, Instant};

use monolith_core::workspace::RootRefusal;
use monolith_core::{IdentitySource, RemoteProtocol, RootId, Worktree, WorktreeId};
use monolith_git::Git;
use monolith_store::path_key;

use super::*;
use crate::git::folders;
use crate::git::registry::{list, repo_id, scan};
use crate::git::views::{FirstBranch, FolderState, Located, RepoProblem, WorktreeOrigin};

/// Waits for `done`, as long as a machine busy with other tests may need.
fn wait(what: &str, mut done: impl FnMut() -> bool) {
    let until = Instant::now() + Duration::from_secs(60);
    while !done() {
        assert!(Instant::now() < until, "{what}");
        std::thread::sleep(Duration::from_millis(10));
    }
}

impl Fixture {
    /// The row of a worktree Monolith made for the fixture's project.
    fn store_worktree(&self, id: &str, path: &Path) {
        let row = Worktree {
            id: WorktreeId::new(id),
            project_id: self.project.id.clone(),
            path: monolith_adapter_claude::adapter::normalize_cwd(path).unwrap(),
            branch: "monolith/cedar".into(),
            base: "main".into(),
            base_commit: None,
            main_checkout: self.repo.clone(),
            subdir: String::new(),
            ports: None,
            created_at: monolith_adapter_claude::session::now(),
            removed_at: None,
        };
        self.rt.db().unwrap().upsert_worktree(&row).unwrap();
    }
}

#[test]
fn projects_that_share_a_checkout_keep_what_each_knows_of_it() {
    for subfolder_last in [true, false] {
        let Some(f) = fixture() else { return };
        f.init(&f.repo.join("libs").join("a"));
        let wt = f.tmp.path().join("dh").join("worktrees").join("cedar");
        f.git(&f.repo, &["worktree", "add", "-q", "-b", "monolith/cedar", wt.to_str().unwrap()]);
        f.store_worktree("wt-1", &wt);
        // A subfolder of the same repository: it has no row for the worktree, and nothing in it.
        let sub = f.store_project("p0", &f.repo.join("src"));
        let mut order = [&f.project.id, &sub.id];
        if !subfolder_last {
            order.reverse();
        }
        for id in order {
            registry::scan_now(&f.rt, &f.view, id).unwrap();
        }
        let entry = |name: &str| {
            let all = f.view.entries(&f.project.id);
            all.into_iter().find(|e| e.path.ends_with(name)).unwrap_or_else(|| panic!("no {name}"))
        };
        assert_eq!(entry("cedar").worktree(), Some(WorktreeId::new("wt-1")), "{subfolder_last}");
        let root = entry("proj");
        assert_eq!(root.projects().len(), 2);
        assert_eq!(root.inner(), ["libs/a"], "{subfolder_last}");
        assert!(f.detail(&root.id).files.is_empty(), "a listed checkout is no untracked folder");
        // What only the removed project knew goes with it.
        f.rt.store.delete_project(&f.project.id).unwrap();
        f.view.forget_project(&f.project.id);
        assert!(root.inner().is_empty() && root.projects() == [sub.id]);
    }
}

#[test]
fn a_project_behind_a_link_lists_its_repositories() {
    let Some(f) = fixture() else { return };
    let real = f.tmp.path().join("real").join("atlas");
    f.init(&real);
    f.init(&real.join("libs").join("a"));
    let inside = real.join("wt").join("inside");
    f.git(&real, &["worktree", "add", "-q", "-b", "inside", inside.to_str().unwrap()]);
    link(&f.tmp.path().join("link"), &f.tmp.path().join("real"));
    let link = f.tmp.path().join("link").join("atlas");
    let list = f.list_at("linked", &link);
    assert_eq!(list.folder, FolderState::Ok);
    let root = row(&list, RepoKind::Root);
    assert_eq!((root.rel.as_str(), root.problem.is_none()), ("", true), "{list:?}");
    assert!(monolith_git::same_path(Path::new(&root.path), &link), "by the project's name for it");
    let rels: Vec<(RepoKind, &str)> = list.repos.iter().map(|r| (r.kind, r.rel.as_str())).collect();
    assert_eq!(rels.len(), 3, "each once: {rels:?}");
    assert!(rels.contains(&(RepoKind::Nested, "libs/a")) && rels.contains(&(RepoKind::Worktree, "wt/inside")));
    let d = f.detail(&root.id);
    assert_eq!((d.brief.head.label.as_str(), d.files.len()), ("main", 0), "{:?}", d.files);
    // The folder's own state, also where it is below the top level.
    let sub = f.list_at("sub", &link.join("src"));
    assert_eq!((row(&sub, RepoKind::Root).problem, sub.folder), (None, FolderState::Ok));
}

#[test]
fn a_submodule_and_its_worktrees_are_where_their_files_are() {
    let Some(f) = fixture() else { return };
    let lib = f.tmp.path().join("lib");
    f.init(&lib);
    let url = lib.display().to_string();
    f.git(&f.repo, &["-c", "protocol.file.allow=always", "submodule", "add", "-q", &url, "vendor/lib"]);
    f.commit(&f.repo, "submodule");
    let sub = f.repo.join("vendor").join("lib");
    let wt = f.tmp.path().join("lib-side");
    f.git(&sub, &["worktree", "add", "-q", "-b", "side", wt.to_str().unwrap()]);
    let list = f.list();
    assert!(list.repos.iter().all(|r| r.problem.is_none()), "{list:?}");
    let mut kinds: Vec<(RepoKind, &str)> = list.repos.iter().map(|r| (r.kind, r.name.as_str())).collect();
    kinds.sort_by_key(|(_, name)| name.to_string());
    assert_eq!(kinds, [(RepoKind::Submodule, "lib"), (RepoKind::Worktree, "lib-side"), (RepoKind::Root, "proj")]);
    let refs = read::refs(&f.rt, &f.view, &f.open(&named(&list, "lib").id).unwrap()).unwrap();
    let shown: Vec<_> = refs.worktrees.iter().map(|w| (w.name.as_str(), w.main, w.shown)).collect();
    assert_eq!(shown, [("lib", true, true), ("lib-side", false, false)]);
}

#[cfg(windows)]
#[test]
fn a_repository_that_leads_to_another_computer_is_listed_with_the_reason() {
    let Some(f) = fixture() else { return };
    let away = f.repo.join("away");
    std::fs::create_dir_all(&away).unwrap();
    std::fs::write(away.join(".git"), "gitdir: //192.0.2.90/share/x\n").unwrap();
    let far = f.repo.join(".git").join("worktrees").join("far");
    std::fs::create_dir_all(&far).unwrap();
    std::fs::write(far.join("HEAD"), format!("{}\n", f.head())).unwrap();
    std::fs::write(far.join("commondir"), "../..\n").unwrap();
    std::fs::write(far.join("gitdir"), "//192.0.2.91/share/far/.git\n").unwrap();
    // Each part that could go to those computers ends before a wait for them would (about 21 s);
    // the parts are timed alone, so a machine busy with other tests does not add them up.
    let quick = |what: &str, started: Instant| {
        assert!(started.elapsed() < Duration::from_secs(19), "{what}: {:?}", started.elapsed());
    };
    let started = Instant::now();
    let list = f.list();
    let Some(RepoProblem::Broken { detail, .. }) = named(&list, "away").problem else { panic!("{list:?}") };
    assert!(detail.contains("another computer"), "{detail}");
    assert!(list.repos.iter().all(|r| r.name != "far"));
    let root = row(&list, RepoKind::Root).id;
    let o = f.open(&root).unwrap();
    let refs = read::refs(&f.rt, &f.view, &o).unwrap();
    assert!(refs.worktrees.iter().any(|w| w.name == "far" && w.missing && w.repo.is_none()));
    assert!(f.detail(&root).files.is_empty(), "git would look there");
    quick("the list, the names and the files", started);
    // One that was a repository here in the run before.
    let kept = f.repo.join("kept");
    f.init(&kept);
    let started = Instant::now();
    assert!(f.list().repos.iter().any(|r| r.name == "kept" && r.problem.is_none()));
    quick("the list again", started);
    std::fs::remove_dir_all(kept.join(".git")).unwrap();
    std::fs::write(kept.join(".git"), "gitdir: //192.0.2.92/share/x\n").unwrap();
    let started = Instant::now();
    let view = Arc::new(GitView::new(Arc::clone(&f.view.ws)));
    let first = registry::list(&f.rt, &view, &f.project.id, false).unwrap();
    assert!(first.repos.iter().all(|r| r.name != "kept"));
    wait("the look", || registry::idle(&view, &f.project.id));
    quick("the look", started);
}

#[test]
fn a_project_lists_its_root_nested_repositories_and_worktrees() {
    let Some(f) = fixture() else { return };
    let nested = f.repo.join("tools").join("helper");
    f.init(&nested);
    std::fs::write(nested.join("src").join("lib.rs"), "changed\n").unwrap();
    f.write("notes.md", "n\n");
    // Ignored: not listed.
    f.init(&f.repo.join("target").join("gen"));
    // A Monolith worktree (outside the project folder), an external one, the CLI's, and one the
    // walk meets inside the folder.
    let wt = f.tmp.path().join("dh").join("worktrees").join("cedar");
    f.git(&f.repo, &["worktree", "add", "-q", "-b", "monolith/cedar", wt.to_str().unwrap()]);
    let ext = f.tmp.path().join("elsewhere");
    f.git(&f.repo, &["worktree", "add", "-q", "-b", "side", ext.to_str().unwrap()]);
    f.git(&f.repo, &["worktree", "lock", ext.to_str().unwrap()]);
    let cli = f.repo.join(".claude").join("worktrees").join("agent");
    f.git(&f.repo, &["worktree", "add", "-q", "-b", "worktree-agent", cli.to_str().unwrap()]);
    let inside = f.repo.join("wt").join("inside");
    f.git(&f.repo, &["worktree", "add", "-q", "-b", "inside", inside.to_str().unwrap()]);
    f.store_worktree("wt-1", &wt);

    let list = f.list();
    assert_eq!(list.folder, FolderState::Ok);
    assert!(!list.partial && !list.scanning);
    let root = row(&list, RepoKind::Root);
    assert_eq!((root.rel.as_str(), root.name.as_str(), root.problem.is_none()), ("", "proj", true));
    assert_eq!(root.key, path_key(&f.repo.join(".git")), "the same in every run");
    assert_eq!(root.identity.as_ref().unwrap().email, "test@example.invalid");
    let helper = row(&list, RepoKind::Nested);
    assert_eq!(helper.rel, "tools/helper");
    let worktrees: Vec<&RepoView> = list.repos.iter().filter(|r| r.kind == RepoKind::Worktree).collect();
    assert_eq!(worktrees.len(), 4, "{worktrees:?}");
    assert!(worktrees.iter().all(|w| w.parent.as_deref() == Some(root.id.as_str())));
    let facts = |name: &str| named(&list, name).worktree.unwrap();
    assert_eq!(facts("cedar").origin, WorktreeOrigin::Monolith);
    assert_eq!(facts("cedar").worktree_id, Some(WorktreeId::new("wt-1")));
    assert_eq!((facts("elsewhere").origin, facts("elsewhere").locked), (WorktreeOrigin::External, true));
    assert_eq!(facts("agent").origin, WorktreeOrigin::Cli);
    assert_eq!((named(&list, "inside").kind, named(&list, "inside").rel.as_str()), (RepoKind::Worktree, "wt/inside"));
    assert!(Path::new(&named(&list, "elsewhere").rel).is_absolute(), "outside the folder: the full path");
    assert_eq!(list.repos.len(), 6);

    // Every listed repository answers by its id; the state of each is its own.
    let detail = f.detail(&root.id);
    assert_eq!(detail.brief.head.branch.as_deref(), Some("main"));
    let changed: Vec<&str> = detail.files.iter().map(|c| c.path.as_str()).collect();
    assert_eq!(changed, ["notes.md"], "a listed checkout inside is no change of this one");
    let helper = f.detail(&helper.id);
    assert_eq!(helper.files.iter().map(|c| c.path.as_str()).collect::<Vec<_>>(), ["src/lib.rs"]);
    assert_eq!(f.detail(&named(&list, "elsewhere").id).brief.head.label, "side");
    for r in &list.repos {
        assert!(f.detail_at(&r.id, RepoLevel::Brief).is_ok(), "{}", r.name);
    }
    assert_eq!(code(f.open("0123456789abcdef")).as_deref(), Some("repoUnknown"));
    // What was read is part of the list from now on.
    let again = f.list();
    assert!(row(&again, RepoKind::Root).brief.unwrap().changed);
    assert!(!named(&again, "elsewhere").brief.unwrap().changed);

    // A linked worktree as the project: its main checkout and the other worktrees belong to it.
    let of_worktree = f.list_at("p2", &ext);
    assert_eq!(row(&of_worktree, RepoKind::Root).name, "elsewhere");
    let main = named(&of_worktree, "proj");
    assert_eq!((main.kind, main.id.as_str()), (RepoKind::Worktree, root.id.as_str()), "the same checkout, the same id");
}

#[test]
fn a_folder_that_is_not_a_repository_lists_the_repositories_inside_it() {
    let Some(f) = fixture() else { return };
    let outer = f.tmp.path().join("outer");
    f.init(&outer.join("a"));
    f.init(&outer.join("b"));
    let list = f.list_at("p2", &outer);
    assert_eq!(list.folder, FolderState::None);
    let names: Vec<&str> = list.repos.iter().map(|r| r.name.as_str()).collect();
    assert_eq!(names, ["a", "b"]);
    assert!(list.repos.iter().all(|r| r.kind == RepoKind::Nested));
    // The first project's repositories stay registered, and a project's go when it lists them no
    // more.
    let root = f.root_id();
    let a = named(&list, "a").id;
    std::fs::rename(outer.join("a"), f.tmp.path().join("moved")).unwrap();
    assert_eq!(code(f.open(&a)).as_deref(), Some("repoUnknown"));
    assert_eq!(f.list_at("p2", &outer).repos.len(), 1);
    assert!(f.view.entry(&a).is_err());
    assert!(f.open(&root).is_ok());
}

#[test]
fn a_removed_project_leaves_nothing_behind() {
    let Some(f) = fixture() else { return };
    f.init(&f.repo.join("libs").join("a"));
    let list = f.list();
    let (root, inner) = (row(&list, RepoKind::Root).id, named(&list, "a").id);
    // Another project lists one of them too.
    let other = f.list_at("p2", &f.repo.join("libs").join("a"));
    assert_eq!(row(&other, RepoKind::Root).id, inner);
    crate::git::watch::watch(&f.rt, &f.view, &f.project.id, Arc::new(|_| true)).unwrap();
    f.rt.store.delete_project(&f.project.id).unwrap();
    f.view.forget_project(&f.project.id);
    assert_eq!(code(f.open(&root)).as_deref(), Some("repoUnknown"));
    assert!(f.open(&inner).is_ok());
    assert!(!f.view.watches.has(&f.project.id) && f.view.known(&f.project.id).is_none());
    assert!(f.rt.store.project_repos(&f.project.id).unwrap().is_empty());
    // A look that was under way ends without a trace.
    registry::rescan(&f.rt, &f.view, &f.project.id);
    wait("the look ends", || crate::git::registry::idle(&f.view, &f.project.id));
    assert!(f.view.known(&f.project.id).is_none());
}

#[test]
fn a_project_inside_a_repository_shows_that_one() {
    let Some(f) = fixture() else { return };
    let list = f.list_at("sub", &f.repo.join("src"));
    let root = row(&list, RepoKind::Root);
    assert_eq!((list.folder, root.name.as_str()), (FolderState::Ok, "proj"));
    assert!(Path::new(&root.rel).is_absolute());
    f.write("src/more.rs", "x\n");
    assert_eq!(f.detail(&root.id).files[0].path, "src/more.rs", "paths are from its top level");
}

/// The repository picker says each one's branch: from its HEAD file, as fresh as the list, with
/// no status read for it.
#[test]
fn each_row_names_its_branch_as_its_head_says() {
    let Some(f) = fixture() else { return };
    let nested = f.repo.join("libs").join("a");
    f.init(&nested);
    f.git(&nested, &["switch", "-q", "-c", "development"]);
    let rows = f.list();
    assert_eq!(row(&rows, RepoKind::Root).head.as_deref(), Some("main"));
    assert_eq!(named(&rows, "a").head.as_deref(), Some("development"));
    assert!(rows.repos.iter().all(|r| r.brief.is_none()), "nothing was read of them");
    // Switched elsewhere: the list handed out next says so.
    f.git(&nested, &["switch", "-q", "--detach", "main"]);
    let short = f.git(&nested, &["rev-parse", "--short=7", "HEAD"]);
    let again = list(&f.rt, &f.view, &f.project.id, false).unwrap();
    assert_eq!(named(&again, "a").head, Some(short));
}

#[test]
fn the_states_of_a_folder_are_told_apart() {
    let Some(f) = fixture() else { return };
    let dir = |name: &str| {
        let d = f.tmp.path().join(name);
        std::fs::create_dir_all(&d).unwrap();
        d
    };
    let state = |id: &str, path: &Path| f.list_at(id, path).folder;
    assert_eq!(f.list().folder, FolderState::Ok);
    assert_eq!(state("none", &dir("plain")), FolderState::None);
    assert_eq!(state("missing", &f.tmp.path().join("gone")), FolderState::Missing);
    let refused = f.refused("x");
    std::fs::create_dir_all(&refused).unwrap();
    assert_eq!(state("refused", &refused), FolderState::Refused { reason: RootRefusal::DataRoot });
    let bare = dir("bare");
    f.git(&bare, &["init", "-q", "--bare"]);
    assert_eq!(state("bare", &bare), FolderState::Bare);
    let damaged = dir("damaged");
    f.init(&damaged);
    std::fs::write(damaged.join(".git").join("HEAD"), "garbage").unwrap();
    let list = f.list_at("damaged", &damaged);
    assert!(matches!(&list.folder, FolderState::Broken { code, .. } if code == "damaged"), "{:?}", list.folder);
    let problem = row(&list, RepoKind::Root).problem;
    assert!(matches!(problem, Some(RepoProblem::Broken { ref code, .. }) if code == "damaged"), "{problem:?}");
    assert_eq!(code(f.open(&row(&list, RepoKind::Root).id)).as_deref(), Some("repoUnknown"), "it was never registered");
    // Its work tree is elsewhere: git works, but not in this folder.
    let moved = dir("moved");
    f.init(&moved);
    f.git(&moved, &["config", "core.worktree", dir("files").to_str().unwrap()]);
    assert!(matches!(state("moved", &moved), FolderState::Broken { code, .. } if code == "failed"));

    // A nested one is a row with its problem.
    let outer = dir("outer");
    f.init(&outer.join("good"));
    f.init(&outer.join("broken"));
    std::fs::write(outer.join("broken").join(".git").join("config"), "[core\nx").unwrap();
    let list = f.list_at("outer", &outer);
    assert!(matches!(named(&list, "broken").problem, Some(RepoProblem::Broken { .. })), "{list:?}");
    assert!(named(&list, "good").problem.is_none());
    // It comes back when it is whole again, under the same key.
    let key = named(&list, "broken").key;
    std::fs::write(outer.join("broken").join(".git").join("config"), "[core]\n\tbare = false\n").unwrap();
    let list = f.list_at("outer", &outer);
    assert!(named(&list, "broken").problem.is_none() && named(&list, "broken").key == key);

    // Without git, and with one that is too old.
    let nowhere = f.tmp.path().join("nowhere").join("git.exe");
    assert!(matches!(Git::new(nowhere, Vec::new()), Err(monolith_git::GitError::Spawn(_))));
    let missing = registry::without_git(&monolith_git::GitError::Missing);
    assert_eq!(missing, FolderState::GitMissing);
    let old = monolith_git::GitError::TooOld { found: monolith_git::GitVersion { major: 2, minor: 30, patch: 1 } };
    assert_eq!(registry::without_git(&old), FolderState::GitTooOld { found: "2.30.1".into() });
}

#[test]
fn a_foreign_folder_opens_after_trust_and_closes_when_it_is_taken_back() {
    let more = [("GIT_TEST_ASSUME_DIFFERENT_OWNER", "1")];
    let Some(f) = fixture_with(&more, StoreHandle::memory(false)) else { return };
    let list = f.list();
    let FolderState::NotTrusted { path } = list.folder.clone() else { panic!("{list:?}") };
    assert!(monolith_git::same_path(Path::new(&path), &f.repo));
    let root = row(&list, RepoKind::Root);
    assert!(matches!(root.problem, Some(RepoProblem::NotTrusted { .. })));
    assert_eq!(code(f.open(&root.id)).as_deref(), Some("repoUnknown"));
    // Only a folder git refuses right now can be trusted.
    for other in [f.tmp.path().to_str().unwrap(), "C:/", ""] {
        assert_eq!(code(folders::trust(&f.rt, &f.view, &f.project.id, other)).as_deref(), Some("gone"), "{other}");
    }
    assert!(f.rt.store.git_folders().unwrap().is_empty());
    let list = folders::trust(&f.rt, &f.view, &f.project.id, &path).unwrap();
    assert_eq!(list.folder, FolderState::Ok);
    assert_eq!(row(&list, RepoKind::Root).key, root.key, "the pick stays");
    assert!(f.detail(&root.id).files.is_empty());
    let trusted = |f: &Fixture| -> Vec<String> {
        let rows = folders::trusted(&f.rt, &f.project).unwrap();
        rows.into_iter().map(|r| r.path.display().to_string()).collect()
    };
    assert_eq!(trusted(&f).len(), 1);
    assert!(f.rt.store.git_folders().unwrap()[0].safe.is_some());
    // The user's own settings were not written.
    let config = std::fs::read_to_string(f.tmp.path().join("gitconfig")).unwrap();
    assert!(!config.contains("safe"), "{config}");
    // A worktree of it in another place is another folder of another user.
    let list = folders::untrust(&f.rt, &f.view, &f.project.id, &trusted(&f)[0]).unwrap();
    assert!(matches!(list.folder, FolderState::NotTrusted { .. }));
    assert!(trusted(&f).is_empty() && f.rt.store.git_folders().unwrap().is_empty(), "nothing else was kept for it");
    assert_eq!(code(f.open(&root.id)).as_deref(), Some("repoUnknown"));
    let again = folders::untrust(&f.rt, &f.view, &f.project.id, &path);
    assert_eq!(code(again).as_deref(), Some("gone"));
}

#[test]
fn a_foreign_folder_outside_the_project_can_be_trusted_once_a_file_was_looked_for_in_it() {
    use monolith_core::workspace::RootKind;
    use monolith_workspace::RootSpec;
    let more = [("GIT_TEST_ASSUME_DIFFERENT_OWNER", "1")];
    let Some(f) = fixture_with(&more, StoreHandle::memory(false)) else { return };
    let added = f.tmp.path().join("added");
    f.init(&added);
    let folder = added.display().to_string();
    let trust = |f: &Fixture| folders::trust(&f.rt, &f.view, &f.project.id, &folder);
    assert_eq!(code(trust(&f)).as_deref(), Some("gone"), "nobody asked for it");
    let spec = RootSpec { kind: RootKind::AddedDir, path: added.clone(), scope: "s".into(), read_only: false };
    let root = f.view.ws.add_root(spec).unwrap().id;
    let locate = |f: &Fixture| read::locate(&f.rt, &f.view, &root, "src/lib.rs").unwrap();
    let Located::State { folder: FolderState::NotTrusted { path } } = locate(&f) else { panic!() };
    assert!(monolith_git::same_path(Path::new(&path), &added));
    trust(&f).unwrap();
    assert!(matches!(locate(&f), Located::Found { .. }));
    // It belongs to no project: any of them lists it and can take it back.
    let trusted = |f: &Fixture| folders::trusted(&f.rt, &f.project).unwrap().len();
    assert_eq!(trusted(&f), 1);
    let near = f.store_project("near", &added);
    assert_eq!((trusted(&f), folders::trusted(&f.rt, &near).unwrap().len()), (0, 1), "now it belongs to one");
    folders::untrust(&f.rt, &f.view, &near.id, &path).unwrap();
    assert!(matches!(locate(&f), Located::State { folder: FolderState::NotTrusted { .. } }));
}

#[test]
fn a_folder_becomes_a_repository_on_a_click_only_where_there_is_none() {
    let Some(f) = fixture() else { return };
    let plain = f.tmp.path().join("plain");
    std::fs::create_dir_all(&plain).unwrap();
    std::fs::write(plain.join("a.txt"), "a\n").unwrap();
    let project = f.store_project("plain", &plain);
    let made = folders::first_branch(&f.rt, &f.view, &project.id).unwrap();
    assert_eq!(made, FirstBranch { name: "main".into(), configured: false });
    let list = folders::init(&f.rt, &f.view, &project.id, None).unwrap();
    assert_eq!(list.folder, FolderState::Ok);
    let detail = f.detail(&row(&list, RepoKind::Root).id);
    assert_eq!((detail.brief.head.label.as_str(), detail.brief.head.oid.as_deref()), ("main", None));
    assert_eq!(detail.files.len(), 1);
    assert_eq!(code(folders::init(&f.rt, &f.view, &project.id, None)).as_deref(), Some("invalid"), "it is one already");
    let inside = f.store_project("inside", &f.repo.join("src"));
    assert_eq!(code(folders::init(&f.rt, &f.view, &inside.id, None)).as_deref(), Some("invalid"));
    let data = f.refused("x");
    std::fs::create_dir_all(&data).unwrap();
    let refused = f.store_project("refused", &data);
    assert_eq!(code(folders::init(&f.rt, &f.view, &refused.id, None)).as_deref(), Some("repoRefused"));
    let gone = f.store_project("gone", &f.tmp.path().join("gone"));
    assert_eq!(code(folders::init(&f.rt, &f.view, &gone.id, None)).as_deref(), Some("gone"));
    assert!(!f.repo.join("src").join(".git").exists() && !data.join(".git").exists());
    // `init.defaultBranch` of the user.
    let other = f.tmp.path().join("other");
    std::fs::create_dir_all(&other).unwrap();
    let config = f.tmp.path().join("gitconfig");
    let text = std::fs::read_to_string(&config).unwrap();
    std::fs::write(&config, format!("{text}[init]\n\tdefaultBranch = trunk\n")).unwrap();
    let project = f.store_project("other", &other);
    let first = |id: &ProjectId| folders::first_branch(&f.rt, &f.view, id).unwrap();
    assert_eq!(first(&project.id), FirstBranch { name: "trunk".into(), configured: true });
    let list = folders::init(&f.rt, &f.view, &project.id, None).unwrap();
    assert_eq!(f.detail(&row(&list, RepoKind::Root).id).brief.head.label, "trunk");
    // A first branch the user named; a name no branch can have makes nothing.
    let named = f.tmp.path().join("named");
    std::fs::create_dir_all(&named).unwrap();
    let project = f.store_project("named", &named);
    assert_eq!(code(folders::init(&f.rt, &f.view, &project.id, Some("a..b"))).as_deref(), Some("invalid"));
    assert!(!named.join(".git").exists());
    let list = folders::init(&f.rt, &f.view, &project.id, Some("develop")).unwrap();
    assert_eq!(f.detail(&row(&list, RepoKind::Root).id).brief.head.label, "develop");
}

#[test]
fn the_list_is_there_at_once_after_a_restart_and_the_look_follows() {
    let Some(f) = fixture() else { return };
    f.init(&f.repo.join("libs").join("a"));
    let ext = f.tmp.path().join("ext");
    f.git(&f.repo, &["worktree", "add", "-q", "-b", "side", ext.to_str().unwrap()]);
    let before = f.list();
    assert_eq!(before.repos.len(), 3);

    // Another run of the app, with a view that watches.
    let paths = Paths { root: f.tmp.path().join("dh") };
    let restart = || {
        let view = Arc::new(GitView::new(crate::workspace::create(&paths, &[])));
        let nobody = Arc::new(|_: &crate::git::views::GitEvent| true);
        crate::git::watch::watch(&f.rt, &view, &f.project.id, nobody).unwrap();
        view
    };
    let ended = |view: &Arc<GitView>| {
        wait("the look ends", || !list(&f.rt, view, &f.project.id, false).unwrap().scanning);
    };
    let view = restart();
    let mut first = None;
    let spawned = f.runs.of(|| first = Some(list(&f.rt, &view, &f.project.id, false).unwrap()));
    let first = first.unwrap();
    assert!(first.scanning);
    assert_eq!(first.folder, FolderState::Ok);
    let shown = |l: &RepoList| -> Vec<(String, String, RepoKind)> {
        l.repos.iter().map(|r| (r.id.clone(), r.key.clone(), r.kind)).collect()
    };
    assert_eq!(shown(&first), shown(&before), "the same ids, keys and kinds before anything was checked");
    // (The look behind it may have begun.)
    assert!(spawned <= 4, "{spawned}");
    // A command works on them at once: the guard is asked as always.
    assert!(view.open(&f.rt, &first.repos[0].id).is_ok());
    ended(&view);

    // What is gone is not shown even for a moment.
    f.git(&f.repo, &["worktree", "remove", ext.to_str().unwrap()]);
    let view = restart();
    assert_eq!(list(&f.rt, &view, &f.project.id, false).unwrap().repos.len(), 2);
    ended(&view);
    // What the guard refuses now is not either; with nothing left it is the folder's own.
    f.init(&f.refused("secret"));
    let rows = [monolith_store::ProjectRepo { path: f.refused("secret"), kind: "nested".into() }];
    f.rt.store.set_project_repos(&f.project.id, &rows).unwrap();
    let view = restart();
    let first = list(&f.rt, &view, &f.project.id, false).unwrap();
    assert_eq!(first.repos.iter().map(|r| r.kind).collect::<Vec<_>>(), [RepoKind::Root], "{first:?}");
    ended(&view);
    assert_eq!(f.rt.store.project_repos(&f.project.id).unwrap().len(), 2);
}

#[test]
fn without_a_database_the_list_works_for_the_run() {
    let Some(f) = fixture_with(&[], StoreHandle::memory(true)) else { return };
    let list = f.list();
    assert_eq!((list.folder, list.repos.len()), (FolderState::Ok, 1));
    assert_eq!(f.rt.store.project_repos(&f.project.id).unwrap().len(), 1);
    assert!(f.detail(&list.repos[0].id).files.is_empty());
}

#[test]
fn nothing_runs_for_a_list_while_nothing_changed() {
    let Some(f) = fixture() else { return };
    f.init(&f.repo.join("libs").join("a"));
    f.list();
    assert_eq!(f.runs.of(|| scan(&f.rt, &f.view, &f.project.id).unwrap()), 0);
    let id = repo_id(&monolith_adapter_claude::adapter::normalize_cwd(&f.repo).unwrap());
    assert_eq!(f.runs.of(|| f.open(&id).unwrap()), 0, "the guard needs no process");
    // A change of the settings asks git again, once.
    f.git(&f.repo, &["config", "core.abbrev", "9"]);
    assert_eq!(f.runs.of(|| f.open(&id).unwrap()), 2);
    assert_eq!(f.runs.of(|| f.open(&id).unwrap()), 0);
    // A repository that goes is noticed by its entry, not by a process.
    std::fs::rename(f.repo.join("libs").join("a").join(".git"), f.tmp.path().join("away")).unwrap();
    assert_eq!(f.list().repos.len(), 1);
}

#[test]
fn an_identity_is_gits_own_and_names_the_remote_without_a_secret() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    let of = |f: &Fixture| f.detail(&id).identity;
    let own = of(&f);
    assert_eq!((own.source, own.name.as_str(), own.signing), (IdentitySource::Own, "Test", false));
    assert!(own.remote.is_none() && own.profile_id.is_none());
    f.git(&f.repo, &["remote", "add", "origin", "https://me:s3cret@git.example.com/o/r.git"]);
    f.git(&f.repo, &["config", "remote.origin.pushurl", "git@push.example.com:o/r.git"]);
    f.git(&f.repo, &["config", "author.email", "author@example.invalid"]);
    f.git(&f.repo, &["config", "commit.gpgsign", "true"]);
    let own = of(&f);
    assert_eq!((own.email.as_str(), own.signing), ("author@example.invalid", true));
    let remote = own.remote.unwrap();
    assert_eq!((remote.name.as_str(), remote.protocol), ("origin", RemoteProtocol::Https));
    assert_eq!(remote.host.as_deref(), Some("git.example.com"));
    assert_eq!(remote.push_host.as_deref(), Some("push.example.com"));
    let detail = f.detail(&id);
    let text = serde_json::to_string(&detail).unwrap();
    assert!(!text.contains("s3cret") && !text.contains("me:"), "{text}");
    assert_eq!(detail.remotes[0].address, "https://git.example.com/o/r.git");
    assert_eq!(detail.remotes[0].push_address.as_deref(), Some("git@push.example.com:o/r.git"));
    // Nobody at all.
    std::fs::write(f.tmp.path().join("gitconfig"), "").unwrap();
    f.git(&f.repo, &["config", "--unset", "author.email"]);
    assert_eq!(of(&f).source, IdentitySource::None);
}

#[test]
fn a_file_is_located_in_its_repository() {
    let Some(f) = fixture() else { return };
    use monolith_core::workspace::RootKind;
    use monolith_workspace::RootSpec;
    let root_of = |path: &Path, kind: RootKind| -> RootId {
        let spec = RootSpec { kind, path: path.into(), scope: "s".into(), read_only: false };
        f.view.ws.add_root(spec).unwrap().id
    };
    let locate = |root: &RootId, path: &str| read::locate(&f.rt, &f.view, root, path).unwrap();
    let found = |l: Located| match l {
        Located::Found { repo, path } => (repo, path),
        l => panic!("{l:?}"),
    };
    let state = |l: Located| match l {
        Located::State { folder } => folder,
        l => panic!("{l:?}"),
    };
    let nested = f.repo.join("libs").join("a");
    f.init(&nested);
    let project = root_of(&f.repo, RootKind::Project);
    // Before any list: the repository is registered like a listed one.
    let (repo, path) = found(locate(&project, "src/lib.rs"));
    assert_eq!(path, "src/lib.rs");
    assert!(f.open(&repo).is_ok());
    assert_eq!(repo, f.root_id(), "the same id as in the list");
    assert_eq!(found(locate(&project, "libs/a/src/lib.rs")).1, "src/lib.rs", "the deepest repository");
    // A deleted file, also with its folder.
    f.write("deep/er/x.txt", "x\n");
    f.commit(&f.repo, "x");
    std::fs::remove_dir_all(f.repo.join("deep")).unwrap();
    assert_eq!(found(locate(&project, "deep/er/x.txt")), (repo.clone(), "deep/er/x.txt".into()));
    // A folder of a chat outside the project, and one that is no repository.
    let added = f.tmp.path().join("added");
    f.init(&added);
    let (other, path) = found(locate(&root_of(&added, RootKind::AddedDir), "src/lib.rs"));
    assert_eq!(path, "src/lib.rs");
    f.list();
    assert!(f.open(&other).is_ok(), "a look through the project keeps it");
    let plain = f.tmp.path().join("plain");
    std::fs::create_dir_all(&plain).unwrap();
    std::fs::write(plain.join("a.txt"), "a\n").unwrap();
    assert_eq!(state(locate(&root_of(&plain, RootKind::AddedDir), "a.txt")), FolderState::None);
    // Git's own files are no files of the repository.
    assert_eq!(state(locate(&project, ".git/config")), FolderState::None);
    // A repository the guard refuses: an allowed folder whose git folder is in the data root.
    let secret = f.refused("secret");
    f.init(&secret);
    let pointed = f.tmp.path().join("pointed");
    std::fs::create_dir_all(&pointed).unwrap();
    std::fs::write(pointed.join(".git"), format!("gitdir: {}\n", secret.join(".git").display())).unwrap();
    std::fs::write(pointed.join("a.txt"), "a\n").unwrap();
    let refused = state(locate(&root_of(&pointed, RootKind::AddedDir), "a.txt"));
    assert_eq!(refused, FolderState::Refused { reason: RootRefusal::DataRoot });
    let outside = read::locate(&f.rt, &f.view, &project, "../x");
    assert!(outside.is_err());
    let unknown = read::locate(&f.rt, &f.view, &RootId::new("nope"), "x");
    assert!(unknown.is_err());
}
