//! What the workspace guard refuses stays out of every command (hard constraint 2).

use monolith_core::workspace::RootRefusal;

use super::*;
use crate::git::registry::{Access, access};
use crate::git::views::{BlobSide, DiffSource, DiffWhat, FolderState, GitOp, RepoProblem, SwitchTarget};

type GitCommand = (&'static str, fn(&Fixture, &str) -> Result<(), CommandError>);

/// Every command that takes a repository's id.
const COMMANDS: &[GitCommand] = &[
    ("repo", |f, id| f.detail_at(id, RepoLevel::Full).map(drop)),
    ("repo brief", |f, id| f.detail_at(id, RepoLevel::Brief).map(drop)),
    ("refs", |f, id| read::refs(&f.rt, &f.view, &f.open(id)?).map(drop)),
    ("graph", |f, id| read::graph(&f.rt, &f.open(id)?, &["0".repeat(40)], 0, 10, &mut |_| true).map(drop)),
    ("filter", |f, id| {
        crate::git::find::filter(&f.open(id)?, &["0".repeat(40)], &super::find::any(), None, &mut |_| true).map(drop)
    }),
    ("changes", |f, id| {
        let query = crate::git::views::ChangesQuery { text: "x".into(), case: false, regex: false };
        crate::git::find::changes(&f.open(id)?, &["0".repeat(40)], &super::find::any(), &query, &mut |_| true).map(drop)
    }),
    ("commit view", |f, id| read::commit_view(&f.open(id)?, &"0".repeat(40)).map(drop)),
    ("range view", |f, id| read::range_view(&f.open(id)?, &"0".repeat(40), &"0".repeat(40)).map(drop)),
    ("diff", |f, id| diff(f, id, &DiffSource::Unstaged { path: "src/lib.rs".into(), from: None }).map(drop)),
    ("untracked", |f, id| diff(f, id, &DiffSource::Untracked { path: "src/lib.rs".into() }).map(drop)),
    ("blob", |f, id| read::blob_bytes(&f.rt, &f.view, id, &BlobSide::Head { path: "src/lib.rs".into() }).map(drop)),
    ("blame", |f, id| read::blame(&f.rt, &f.view, id, "src/lib.rs", None).map(drop)),
    ("history", |f, id| read::history(&f.rt, &f.view, id, "src/lib.rs", None, 0).map(drop)),
    ("conflict", |f, id| read::conflict(&f.rt, &f.view, id, "src/lib.rs").map(drop)),
    ("worktree check", |f, id| crate::worktrees::check_listed(&f.rt, &f.view, id, r"C:\x").map(drop)),
    ("worktree plan", |f, id| {
        let plan = crate::worktrees::plan_blocking(&f.rt, &f.view, &f.project.id, Some(id))?;
        match plan.problem {
            Some(code) => Err(CommandError::refused(&code, "")),
            None => Ok(()),
        }
    }),
    ("identity", |f, id| f.open(id).map(|o| f.rt.git_identities.of(&o)).map(drop)),
    ("stage all", |f, id| f.op(id, GitOp::StageAll).map(drop)),
    ("stage", |f, id| f.op(id, stage("src/lib.rs")).map(drop)),
    ("unstage", |f, id| f.op(id, GitOp::Unstage { paths: vec!["src/lib.rs".into()] }).map(drop)),
    ("commit", |f, id| f.op(id, commit("m")).map(drop)),
    ("switch", |f, id| f.op(id, GitOp::Switch { to: SwitchTarget::Local { name: "main".into() } }).map(drop)),
    ("branch", |f, id| f.op(id, GitOp::BranchCreate { name: "x".into(), start: None, switch: true }).map(drop)),
];

fn stage(path: &str) -> GitOp {
    GitOp::Stage { paths: vec![path.into()] }
}

fn commit(message: &str) -> GitOp {
    GitOp::Commit { message: message.into(), amend: false, skip_hooks: false }
}

fn diff(f: &Fixture, id: &str, source: &DiffSource) -> Result<crate::git::views::FileDiff, CommandError> {
    read::file_diff(&f.rt, &f.view, id, source, None)
}

impl Fixture {
    /// No checkout is registered for the project.
    fn none_registered(&self, project: &str) {
        assert!(self.view.entries(&ProjectId::new(project)).is_empty());
    }

    fn refusals(list: &RepoList) -> Vec<(String, RootRefusal)> {
        list.repos
            .iter()
            .filter_map(|r| match r.problem {
                Some(RepoProblem::Refused { reason }) => Some((r.rel.clone(), reason)),
                _ => None,
            })
            .collect()
    }
}

#[test]
fn a_project_folder_the_guard_refuses_lists_nothing_and_says_why() {
    let Some(f) = fixture() else { return };
    let inside = f.refused("proj");
    f.init(&inside);
    let data_root = FolderState::Refused { reason: RootRefusal::DataRoot };
    let list = f.list_at("in", &inside);
    assert_eq!(list.folder, data_root);
    assert!(list.repos.is_empty());
    f.none_registered("in");
    // The same through a junction outside the data root.
    let alias = f.tmp.path().join("alias");
    junction(&alias, &inside);
    assert_eq!(f.list_at("alias", &alias).folder, data_root);
    // A folder the guard allows, for contrast.
    let list = f.list();
    assert_eq!((list.folder, list.repos.len()), (FolderState::Ok, 1));
}

#[test]
fn an_id_stops_working_when_its_folder_comes_to_lead_to_a_refused_one() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    assert!(f.detail_at(&id, RepoLevel::Full).is_ok());
    // The project folder is replaced by a junction to a repository in the data root.
    let inside = f.refused("proj");
    f.init(&inside);
    std::fs::write(inside.join("src").join("lib.rs"), "changed\n").unwrap();
    let entry = f.view.entry(&id).unwrap();
    std::fs::rename(&f.repo, f.tmp.path().join("moved")).unwrap();
    junction(&f.repo, &inside);
    for (name, run) in COMMANDS {
        // The first refusal forgets the id, so each command gets it again.
        f.view.put_back(&entry);
        assert_eq!(run(&f, &id).unwrap_err().code.as_deref(), Some("repoRefused"), "{name}");
        assert!(f.view.entry(&id).is_err(), "{name}: a refused id is forgotten");
        assert_eq!(run(&f, &id).unwrap_err().code.as_deref(), Some("repoUnknown"), "{name}");
    }
    assert_eq!(f.git(&inside, &["status", "--porcelain"]), "M src/lib.rs", "nothing was staged or committed there");
    assert_eq!(f.list().folder, FolderState::Refused { reason: RootRefusal::DataRoot });
    f.none_registered("p1");
}

#[test]
fn a_worktree_whose_main_repository_is_refused_does_not_slip_through() {
    let Some(f) = fixture() else { return };
    let main = f.refused("main");
    f.init(&main);
    let outer = f.tmp.path().join("outer");
    let wt = outer.join("wt");
    std::fs::create_dir_all(&outer).unwrap();
    f.git(&main, &["worktree", "add", "-q", "-b", "side", wt.to_str().unwrap()]);

    // The project is the worktree itself: its folder is allowed, its repository is not.
    let list = f.list_at("wt", &wt);
    assert_eq!(list.folder, FolderState::Refused { reason: RootRefusal::DataRoot });
    f.none_registered("wt");
    // The worktree is found inside the project's folder.
    let list = f.list_at("outer", &outer);
    assert_eq!(list.folder, FolderState::None);
    assert_eq!(Fixture::refusals(&list), [("wt".to_string(), RootRefusal::DataRoot)]);
    assert_eq!(list.repos.len(), 1);
    f.none_registered("outer");
    // An id handed out for such a folder (as if listed before) answers nothing.
    for (name, run) in COMMANDS {
        let id = f.view.put_at(&wt, &f.project.id).id.clone();
        assert_eq!(run(&f, &id).unwrap_err().code.as_deref(), Some("repoRefused"), "{name}");
    }
    // Its branch list names the refused main checkout, and gives no id for it.
    let own = f.tmp.path().join("dh").join("worktrees").join("pine");
    f.git(&main, &["worktree", "add", "-q", "-b", "monolith/pine", own.to_str().unwrap()]);
    let list = f.list_at("main", &main);
    assert!(list.repos.is_empty());
    assert_eq!(f.view.ws.folder_refusal(&own), None);
    assert!(matches!(
        access(&f.rt.git.git(&f.rt).unwrap(), &f.view.ws, &own),
        Ok(Access::Refused(RootRefusal::DataRoot, _))
    ));
}

#[test]
fn git_folders_and_work_trees_elsewhere_are_checked_too() {
    let Some(f) = fixture() else { return };
    let secret = f.refused("secret");
    f.init(&secret);
    let outer = f.tmp.path().join("outer");
    // A `.git` file that names a git folder in the data root.
    let pointed = outer.join("pointed");
    std::fs::create_dir_all(&pointed).unwrap();
    std::fs::write(pointed.join(".git"), format!("gitdir: {}\n", secret.join(".git").display())).unwrap();
    // An ordinary repository whose work tree is the refused folder.
    let moved = outer.join("moved");
    f.init(&moved);
    f.git(&moved, &["config", "core.worktree", secret.to_str().unwrap()]);
    // A git folder in the data root whose common folder is allowed.
    let plain = outer.join("plain");
    f.init(&plain);
    let split = outer.join("split");
    let split_dir = f.refused("split.git");
    std::fs::create_dir_all(&split).unwrap();
    std::fs::create_dir_all(&split_dir).unwrap();
    std::fs::write(split_dir.join("HEAD"), "ref: refs/heads/main\n").unwrap();
    std::fs::write(split_dir.join("commondir"), plain.join(".git").display().to_string()).unwrap();
    std::fs::write(split_dir.join("gitdir"), split.join(".git").display().to_string()).unwrap();
    std::fs::write(split.join(".git"), format!("gitdir: {}\n", split_dir.display())).unwrap();
    // A bare git folder behind a `.git` file: git names no work tree.
    let bare = outer.join("bare");
    let bare_dir = f.refused("bare.git");
    std::fs::create_dir_all(&bare).unwrap();
    f.git(f.tmp.path(), &["clone", "-q", "--bare", secret.to_str().unwrap(), bare_dir.to_str().unwrap()]);
    std::fs::write(bare.join(".git"), format!("gitdir: {}\n", bare_dir.display())).unwrap();

    let list = f.list_at("outer", &outer);
    assert_eq!(named(&list, "bare").problem, Some(RepoProblem::Bare));
    assert_eq!(named(&list, "plain").problem, None);
    let refused: Vec<RootRefusal> = Fixture::refusals(&list).into_iter().map(|(_, r)| r).collect();
    assert_eq!(refused, [RootRefusal::DataRoot; 3], "{list:?}");
    let registered = f.view.entries(&ProjectId::new("outer"));
    assert_eq!(registered.len(), 1);
    assert!(registered[0].path.ends_with("plain"));
}

#[test]
fn the_list_enters_and_names_nothing_the_guard_denies() {
    let Some(f) = fixture() else { return };
    f.init(&f.refused("deep"));
    // A worktree of an allowed repository, in the data root: named as refused, not opened.
    let hidden = f.refused("hidden");
    f.git(&f.repo, &["worktree", "add", "-q", "-b", "hidden", hidden.to_str().unwrap()]);
    let list = f.list();
    assert_eq!(list.repos.len(), 2);
    assert_eq!(Fixture::refusals(&list).len(), 1);
    assert_eq!(f.view.entries(&f.project.id).len(), 1);
    // The refs name it too, without an id to show it by.
    let refs = read::refs(&f.rt, &f.view, &f.open(&row(&list, RepoKind::Root).id).unwrap()).unwrap();
    let shown: Vec<(bool, bool)> = refs.worktrees.iter().map(|w| (w.shown, w.repo.is_some())).collect();
    assert_eq!(shown, [(true, true), (false, false)]);
    // A project folder that holds the data root: the walk does not enter it.
    let above = f.list_at("above", f.tmp.path());
    let names: Vec<&str> = above.repos.iter().filter(|r| r.problem.is_none()).map(|r| r.name.as_str()).collect();
    assert_eq!(names, ["proj"]);
    // A folder under `worktrees\` (allowed) whose repository is the data root itself.
    let own = f.tmp.path().join("dh").join("worktrees").join("w");
    std::fs::create_dir_all(&own).unwrap();
    f.git(&f.tmp.path().join("dh"), &["init", "-q"]);
    let list = f.list_at("w", &own);
    assert_eq!(list.folder, FolderState::Refused { reason: RootRefusal::DataRoot });
    f.none_registered("w");
}

#[test]
fn credential_files_are_never_staged_shown_or_committed_from_here() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    f.write(".credentials.json", "{\"secret\":1}");
    f.write("cfg/.claude.json", "{}");
    f.write("a.txt", "a\n");
    // Named as kept out, and no change that could be staged.
    let d = f.detail(&id);
    assert_eq!(d.kept_out, [".credentials.json", "cfg/.claude.json"]);
    assert_eq!(d.files.iter().map(|c| c.path.as_str()).collect::<Vec<_>>(), ["a.txt"]);
    assert_eq!(d.total, 1);
    for path in [".credentials.json", "cfg/.claude.json", "CFG/.CLAUDE.JSON"] {
        assert_eq!(code(f.op(&id, stage(path))).as_deref(), Some("protected"), "{path}");
        for source in [
            DiffSource::Untracked { path: path.into() },
            DiffSource::Unstaged { path: path.into(), from: None },
            DiffSource::Staged { path: "a.txt".into(), from: Some(path.into()) },
            DiffSource::Work { path: path.into(), from: None },
            DiffSource::Conflict { path: path.into() },
            DiffSource::Commit { id: f.head(), path: path.into(), from: None },
            DiffSource::Range { oldest: f.head(), id: f.head(), path: path.into(), from: None },
            DiffSource::Stash { oid: f.head(), path: path.into(), from: None },
        ] {
            let d = diff(&f, &id, &source).unwrap();
            assert_eq!((d.what, d.hunks.len()), (DiffWhat::Protected, 0), "{source:?}");
        }
        for side in [BlobSide::Index { path: path.into() }, BlobSide::Commit { id: f.head(), path: path.into() }] {
            let bytes = read::blob_bytes(&f.rt, &f.view, &id, &side);
            assert_eq!(code(bytes).as_deref(), Some("protected"), "{path}");
        }
        assert_eq!(code(read::blame(&f.rt, &f.view, &id, path, None)).as_deref(), Some("protected"));
        assert_eq!(code(read::conflict(&f.rt, &f.view, &id, path)).as_deref(), Some("protected"));
    }
    // Nor along with a folder that holds one.
    f.git(&f.repo, &["add", "cfg/.claude.json"]);
    f.write("cfg/.claude.json", "{\"secret\":2}");
    for source in [
        DiffSource::Unstaged { path: "cfg".into(), from: None },
        DiffSource::Staged { path: "cfg".into(), from: None },
        DiffSource::Work { path: "cfg".into(), from: None },
        DiffSource::Staged { path: "a.txt".into(), from: Some("cfg".into()) },
    ] {
        assert_eq!(code(diff(&f, &id, &source)).as_deref(), Some("invalid"), "{source:?}");
    }
    assert!(read::blob_bytes(&f.rt, &f.view, &id, &BlobSide::Index { path: "cfg".into() }).is_err());
    assert_eq!(code(f.op(&id, stage("cfg"))).as_deref(), Some("invalid"));
    f.git(&f.repo, &["reset", "-q"]);
    // Staged elsewhere (the user's own terminal): shown, so that it can be taken back; the
    // commit is refused and nothing was committed.
    f.git(&f.repo, &["add", ".credentials.json"]);
    let d = f.detail(&id);
    assert!(d.files.iter().any(|c| c.path == ".credentials.json"), "{:?}", d.files);
    assert_eq!(code(f.op(&id, commit("oops"))).as_deref(), Some("protected"));
    assert_eq!(f.git(&f.repo, &["rev-list", "--count", "HEAD"]), "1");
    f.op(&id, GitOp::Unstage { paths: vec![".credentials.json".into()] }).unwrap();
    assert_eq!(f.git(&f.repo, &["diff", "--cached", "--name-only"]), "");
    assert!(f.repo.join(".credentials.json").is_file());
}

#[test]
fn files_in_denied_places_are_never_staged_shown_or_committed_from_here() {
    let Some(f) = fixture() else { return };
    // A repository above the data root, as a dotfiles repository of the user's home would be.
    let top = f.tmp.path().join("top");
    f.init(&top);
    let data = top.join("dh");
    std::fs::create_dir_all(data.join("db")).unwrap();
    std::fs::write(data.join("db").join("x.txt"), "secret\n").unwrap();
    let spec = crate::workspace::deny_spec(&Paths { root: data.clone() }, &[]);
    // The list would refresh the rules from the fixture's own data root: registered directly.
    f.view.ws.set_rules(&spec);
    let id = f.view.put_at(&top, &f.project.id).id.clone();
    junction(&top.join("link"), &data.join("db"));
    std::fs::hard_link(data.join("db").join("x.txt"), top.join("alias.txt")).unwrap();
    for path in ["dh/db/x.txt", "dh", "link/x.txt", "alias.txt"] {
        assert_eq!(code(f.op(&id, stage(path))).as_deref(), Some("denied"), "{path}");
        for source in
            [DiffSource::Untracked { path: path.into() }, DiffSource::Unstaged { path: path.into(), from: None }]
        {
            assert_eq!(diff(&f, &id, &source).unwrap().what, DiffWhat::Protected, "{path}");
        }
        assert_eq!(code(read::blame(&f.rt, &f.view, &id, path, None)).as_deref(), Some("protected"), "{path}");
    }
    let source = DiffSource::Staged { path: "src/lib.rs".into(), from: Some("dh/db/x.txt".into()) };
    assert_eq!(diff(&f, &id, &source).unwrap().what, DiffWhat::Protected);
    // The lines of an untracked file that may not be opened are not counted.
    let d = f.detail(&id);
    let alias = d.files.iter().find(|c| c.path == "alias.txt").unwrap();
    assert_eq!((alias.added, alias.binary), (None, false), "{d:?}");
    assert!(d.files.iter().all(|c| !c.path.starts_with("dh/")), "{:?}", d.files);
    // Staged elsewhere: not committed from here.
    f.git(&top, &["add", "dh/db/x.txt"]);
    assert_eq!(code(f.op(&id, commit("oops"))).as_deref(), Some("protected"));
    assert_eq!(f.git(&top, &["rev-list", "--count", "HEAD"]), "1");
    // Other files of the repository work.
    f.git(&top, &["reset", "-q"]);
    std::fs::write(top.join("src").join("lib.rs"), "changed\n").unwrap();
    let Ok(OpResult::Done { detail: d, .. }) = f.op(&id, stage("src/lib.rs")) else { panic!("not staged") };
    assert_eq!(d.files.iter().filter(|c| c.group == crate::git::views::ChangeGroup::Staged).count(), 1);
}

#[test]
fn paths_and_ids_from_the_webview_are_checked() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    for bad in ["../outside.txt", "C:/Windows/win.ini", "", "a\nb", "/abs"] {
        let path = || bad.to_string();
        assert!(diff(&f, &id, &DiffSource::Unstaged { path: path(), from: None }).is_err(), "{bad:?}");
        assert!(diff(&f, &id, &DiffSource::Staged { path: "a".into(), from: Some(path()) }).is_err(), "{bad:?}");
        assert!(read::blob_bytes(&f.rt, &f.view, &id, &BlobSide::Head { path: path() }).is_err(), "{bad:?}");
        assert!(read::blame(&f.rt, &f.view, &id, bad, None).is_err(), "{bad:?}");
        assert!(read::history(&f.rt, &f.view, &id, bad, None, 0).is_err(), "{bad:?}");
        assert!(read::conflict(&f.rt, &f.view, &id, bad).is_err(), "{bad:?}");
    }
    for bad in ["HEAD", "main", "--all", "", "0123"] {
        let o = f.open(&id).unwrap();
        assert!(read::commit_view(&o, bad).is_err(), "{bad:?}");
        assert!(read::graph(&f.rt, &o, &[bad.into()], 0, 10, &mut |_| true).is_err(), "{bad:?}");
        assert!(super::find::texts(&o, &[bad.into()], "x").is_err(), "{bad:?}");
        let source = DiffSource::Commit { id: bad.into(), path: "src/lib.rs".into(), from: None };
        assert!(diff(&f, &id, &source).is_err(), "{bad:?}");
        let head = f.head();
        assert!(read::range_view(&o, bad, &head).is_err() && read::range_view(&o, &head, bad).is_err(), "{bad:?}");
        for (oldest, newest) in [(bad.to_string(), head.clone()), (head.clone(), bad.to_string())] {
            let source = DiffSource::Range { oldest, id: newest, path: "src/lib.rs".into(), from: None };
            assert!(diff(&f, &id, &source).is_err(), "{bad:?}");
        }
        assert!(read::blame(&f.rt, &f.view, &id, "src/lib.rs", Some(bad)).is_err(), "{bad:?}");
        assert!(read::history(&f.rt, &f.view, &id, "src/lib.rs", Some(bad), 0).is_err(), "{bad:?}");
    }
    let o = f.open(&id).unwrap();
    for bad in ["a\nb", "a\rb"] {
        assert!(super::find::texts(&o, &[f.head()], bad).is_err(), "{bad:?}");
    }
}

/// Nothing a bridge endpoint or an agent reaches can start what only a click starts:
/// those modules are named by the webview's command list alone.
#[test]
fn what_changes_a_repository_is_reached_by_the_webviews_commands_only() {
    fn sources(dir: &Path, out: &mut Vec<PathBuf>) {
        for e in std::fs::read_dir(dir).unwrap().flatten() {
            let path = e.path();
            match path.is_dir() {
                true => sources(&path, out),
                false if path.extension().is_some_and(|x| x == "rs") => out.push(path),
                false => {}
            }
        }
    }
    let src = Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
    let mut files = Vec::new();
    sources(&src, &mut files);
    let mut named = Vec::new();
    for file in files {
        let rel = file.strip_prefix(&src).unwrap().to_string_lossy().replace('\\', "/");
        let text = std::fs::read_to_string(&file).unwrap();
        if !rel.starts_with("git/") && ["git::ops", "git::folders"].iter().any(|m| text.contains(m)) {
            named.push(rel);
        }
    }
    assert_eq!(named, ["ipc.rs"]);
}
