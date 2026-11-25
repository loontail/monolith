//! Undo and Redo of every operation that can be taken back (docs/design/redesign/git.md 6.7): each
//! starts from a repository with work in it (a change, a staged change, a new file, a file with
//! Windows line ends) and after Undo is exactly as it was, every byte of the work tree, the index
//! and HEAD; after Redo exactly as the operation left it.

use std::collections::BTreeMap;

use super::*;
use crate::git::views::{
    DiffSource, DiscardFile, GitOp, IgnoreWhat, OpAnswer, OpNeed, OpNote, OpResult, Picks, ResetMode, SwitchTarget,
    UndoOff,
};

/// Everything Undo must give back.
#[derive(Debug, PartialEq, Eq)]
struct State {
    head: String,
    branch: String,
    /// Every ref but the stash's, which is the list below.
    refs: String,
    stashes: String,
    index: String,
    files: BTreeMap<String, Vec<u8>>,
}

fn files(dir: &Path, base: &Path, out: &mut BTreeMap<String, Vec<u8>>) {
    for e in std::fs::read_dir(dir).unwrap().flatten() {
        let path = e.path();
        if e.file_name() == ".git" {
            continue;
        }
        if path.is_dir() {
            files(&path, base, out);
        } else {
            let rel = path.strip_prefix(base).unwrap().to_string_lossy().replace('\\', "/");
            out.insert(rel, std::fs::read(&path).unwrap());
        }
    }
}

impl Fixture {
    fn state(&self) -> State {
        let mut all = BTreeMap::new();
        files(&self.repo, &self.repo, &mut all);
        State {
            head: self.git(&self.repo, &["rev-parse", "HEAD"]),
            branch: self.git(&self.repo, &["branch", "--show-current"]),
            refs: self.git(&self.repo, &["for-each-ref", "--format=%(refname) %(objectname)", "--exclude=refs/stash"]),
            stashes: self.git(&self.repo, &["stash", "list", "--format=%gs"]),
            index: self.git(&self.repo, &["ls-files", "--stage"]),
            files: all,
        }
    }

    /// An operation to its end: its questions are answered yes.
    fn through(&self, id: &str, op: GitOp) -> (RepoDetail, Option<OpNote>) {
        let mut answer = None;
        for _ in 0..3 {
            let result = match answer.take() {
                None => self.op(id, op.clone()),
                Some(a) => self.answer(id, op.clone(), a),
            };
            match result.unwrap() {
                OpResult::Done { detail, note, .. } => return (detail, note),
                OpResult::Need { need } => {
                    answer = Some(match need {
                        OpNeed::Programs { items } => {
                            OpAnswer::Programs { shas: items.into_iter().map(|i| i.sha).collect() }
                        }
                        OpNeed::MergeParent { .. } => OpAnswer::Mainline { parent: 1 },
                        OpNeed::Overwritten { .. } => OpAnswer::Carry,
                        _ => OpAnswer::Yes,
                    });
                }
                other => panic!("{op:?}: {other:?}"),
            }
        }
        panic!("{op:?} asked too often")
    }
}

/// `main` with a branch `side` that adds a file, and work of every kind in the work tree.
fn bench() -> Option<(Fixture, String)> {
    let f = fixture()?;
    f.write("f.txt", "1\n2\n3\n4\n5\n6\n7\n8\n");
    f.write("crlf.txt", "one\r\ntwo\r\nthree\r\n");
    f.write("g.txt", "g1\n");
    f.commit(&f.repo, "base");
    f.write("g.txt", "g2\n");
    f.commit(&f.repo, "second");
    f.git(&f.repo, &["switch", "-q", "-c", "side"]);
    f.write("s.txt", "side\n");
    f.commit(&f.repo, "side");
    f.git(&f.repo, &["switch", "-q", "main"]);
    f.git(&f.repo, &["branch", "-q", "behind", "HEAD~1"]);
    f.git(&f.repo, &["tag", "v1", "HEAD~1"]);
    // Work: changed, changed and staged, new, Windows line ends.
    f.write("f.txt", "1\n2\n3\n4\n5\n6\n7\nEIGHT\n");
    f.write("w.txt", "staged\n");
    f.git(&f.repo, &["add", "w.txt"]);
    f.write("n.txt", "new\n");
    f.write("crlf.txt", "one\r\nTWO\r\nthree\r\n");
    let id = f.root_id();
    Some((f, id))
}

type Case = (&'static str, &'static str, fn(&Fixture, &str) -> GitOp);

fn oid(f: &Fixture, rev: &str) -> String {
    f.git(&f.repo, &["rev-parse", rev])
}

fn stash_top(f: &Fixture) -> String {
    oid(f, "refs/stash")
}

/// Every operation that can be taken back, the kind it is kept as, and how it is made.
const CASES: &[Case] = &[
    ("commit", "commit", |_, _| GitOp::Commit { message: "with w".into(), amend: false, skip_hooks: false }),
    ("amend", "amend", |_, _| GitOp::Commit { message: "second, more".into(), amend: true, skip_hooks: false }),
    ("amend keeping its message", "amend", |_, _| GitOp::Commit {
        message: String::new(),
        amend: true,
        skip_hooks: false,
    }),
    ("switch", "switch", |_, _| GitOp::Switch { to: SwitchTarget::Local { name: "side".into() } }),
    ("switch to a commit", "switch", |f, _| GitOp::Switch { to: SwitchTarget::Commit { id: oid(f, "HEAD~1") } }),
    ("switch to a tag", "switch", |_, _| GitOp::Switch { to: SwitchTarget::Tag { name: "v1".into() } }),
    ("branch", "branchCreate", |_, _| GitOp::BranchCreate { name: "made".into(), start: None }),
    ("branch elsewhere", "branchCreate", |f, _| GitOp::BranchCreate {
        name: "made".into(),
        start: Some(oid(f, "HEAD~1")),
    }),
    ("rename", "branchRename", |_, _| GitOp::BranchRename { from: "side".into(), to: "renamed".into() }),
    ("rename the current", "branchRename", |_, _| GitOp::BranchRename { from: "main".into(), to: "trunk".into() }),
    ("delete", "branchDelete", |_, _| GitOp::BranchDelete { name: "side".into() }),
    ("forward", "forward", |f, _| {
        f.git(&f.repo, &["branch", "-q", "--set-upstream-to=main", "behind"]);
        GitOp::BranchForward { name: "behind".into() }
    }),
    ("tag", "tagCreate", |f, _| GitOp::TagCreate { name: "v2".into(), commit: oid(f, "HEAD"), message: None }),
    ("annotated tag", "tagCreate", |f, _| GitOp::TagCreate {
        name: "v2".into(),
        commit: oid(f, "HEAD"),
        message: Some("two".into()),
    }),
    ("tag delete", "tagDelete", |_, _| GitOp::TagDelete { name: "v1".into() }),
    ("merge", "merge", |_, _| GitOp::Merge { name: "side".into() }),
    ("cherry-pick", "cherryPick", |f, _| GitOp::CherryPick { commit: oid(f, "side"), onto: None }),
    ("revert", "revert", |f, _| GitOp::Revert { commit: oid(f, "HEAD") }),
    ("soft reset", "reset", |f, _| GitOp::Reset { commit: oid(f, "HEAD~1"), mode: ResetMode::Soft }),
    ("mixed reset", "reset", |f, _| GitOp::Reset { commit: oid(f, "HEAD~1"), mode: ResetMode::Mixed }),
    ("hard reset", "hardReset", |f, _| GitOp::Reset { commit: oid(f, "HEAD~1"), mode: ResetMode::Hard }),
    ("stash", "stashPush", |_, _| GitOp::StashPush { message: None, paths: None, staged: false }),
    ("stash of a file", "stashPush", |_, _| GitOp::StashPush {
        message: Some("f only".into()),
        paths: Some(vec!["f.txt".into()]),
        staged: false,
    }),
    ("stash pop", "stashPop", |f, id| {
        f.through(id, GitOp::StashPush { message: None, paths: Some(vec!["f.txt".into()]), staged: false });
        GitOp::StashPop { oid: stash_top(f) }
    }),
    ("stash apply", "stashApply", |f, id| {
        f.through(id, GitOp::StashPush { message: None, paths: Some(vec!["f.txt".into()]), staged: false });
        GitOp::StashApply { oid: stash_top(f) }
    }),
    ("stash drop", "stashDrop", |f, id| {
        f.through(id, GitOp::StashPush { message: None, paths: Some(vec!["n.txt".into()]), staged: false });
        GitOp::StashDrop { oid: stash_top(f) }
    }),
    ("stash rename", "stashRename", |f, id| {
        f.through(id, GitOp::StashPush { message: None, paths: Some(vec!["n.txt".into()]), staged: false });
        GitOp::StashRename { oid: stash_top(f), message: "called".into() }
    }),
    ("discard", "discard", |_, _| GitOp::Discard {
        files: vec![
            DiscardFile {
                path: "f.txt".into(),
                from: None,
                group: crate::git::views::ChangeGroup::Unstaged,
                untracked: false,
            },
            DiscardFile {
                path: "crlf.txt".into(),
                from: None,
                group: crate::git::views::ChangeGroup::Unstaged,
                untracked: false,
            },
            DiscardFile {
                path: "w.txt".into(),
                from: None,
                group: crate::git::views::ChangeGroup::Staged,
                untracked: false,
            },
            DiscardFile {
                path: "n.txt".into(),
                from: None,
                group: crate::git::views::ChangeGroup::Unstaged,
                untracked: true,
            },
        ],
    }),
    ("discard all", "discard", |_, _| GitOp::DiscardAll),
    ("discard lines", "discardLines", |f, id| {
        let source = DiffSource::Unstaged { path: "f.txt".into(), from: None };
        let rev = read::file_diff(&f.rt, &f.view, id, &source, None).unwrap().rev;
        GitOp::DiscardLines { source, rev, picks: Picks { old: vec![8], new: vec![8] } }
    }),
    ("ignore", "ignore", |_, _| GitOp::Ignore { what: IgnoreWhat::File { path: "n.txt".into() } }),
    ("restore a version", "restore", |f, _| GitOp::RestoreFrom { commit: oid(f, "HEAD~1"), path: "g.txt".into() }),
];

#[test]
fn every_operation_is_taken_back_to_the_byte_and_done_again() {
    for (name, kind, make) in CASES {
        let Some((f, id)) = bench() else { return };
        let op = make(&f, &id);
        let before = f.state();
        let (detail, _) = f.through(&id, op);
        let after = f.state();
        assert_ne!(after, before, "{name} did nothing");
        let undo = detail.undo.as_ref().unwrap_or_else(|| panic!("{name}: no undo: {detail:?}"));
        assert_eq!((undo.kind.as_str(), detail.undo_off), (*kind, None), "{name}");
        let (detail, _) = f.through(&id, GitOp::Undo);
        assert_eq!(f.state(), before, "{name}: undo");
        let redo = detail.redo.as_ref().unwrap_or_else(|| panic!("{name}: no redo"));
        assert_eq!((redo.kind.as_str(), detail.redo_off), (*kind, None), "{name}");
        let (detail, _) = f.through(&id, GitOp::Redo);
        assert_eq!(f.state(), after, "{name}: redo");
        assert!(detail.undo.as_ref().is_some_and(|u| u.kind == *kind), "{name}: undo again");
        // And back once more: the entry is the same one.
        f.through(&id, GitOp::Undo);
        assert_eq!(f.state(), before, "{name}: undo again");
    }
}

#[test]
fn a_rebase_is_taken_back_with_the_work_in_the_files() {
    let Some((f, id)) = bench() else { return };
    let before = f.state();
    let (detail, note) = f.through(&id, GitOp::Rebase { onto: "side".into() });
    assert_eq!(note, None);
    assert_eq!(detail.undo.as_ref().map(|u| u.kind.as_str()), Some("rebase"));
    assert_ne!(f.state().head, before.head);
    f.through(&id, GitOp::Undo);
    // Git's own autostash gives what was staged back unstaged; files and HEAD are as they were.
    let now = f.state();
    assert_eq!((now.head, now.branch, now.files), (before.head, before.branch, before.files));
}

#[test]
fn a_commit_is_taken_back_with_its_message_and_the_first_one_too() {
    let Some(f) = fixture() else { return };
    let fresh = f.tmp.path().join("fresh");
    std::fs::create_dir_all(&fresh).unwrap();
    f.git(&fresh, &["init", "-q", "-b", "main"]);
    let id = f.list_at("fresh", &fresh).repos[0].id.clone();
    std::fs::write(fresh.join("a.txt"), "a\n").unwrap();
    f.through(&id, GitOp::StageAll);
    let (detail, _) =
        f.through(&id, GitOp::Commit { message: "first\n\nbody".into(), amend: false, skip_hooks: false });
    assert_eq!(detail.undo.as_ref().map(|u| (u.kind.as_str(), u.label.as_str())), Some(("commit", "first")));
    // The message is in the commit, never in what Monolith keeps.
    let key = monolith_store::path_key(&f.open(&id).unwrap().checkout.roots.git_dir);
    let kept = f.rt.store.git_journal_top(&key, true).unwrap().unwrap();
    assert!(!kept.data.contains("first") && !kept.data.contains("body"), "{}", kept.data);
    let (detail, note) = f.through(&id, GitOp::Undo);
    assert_eq!(note, Some(OpNote::Draft { message: "first\n\nbody".into() }));
    assert!(detail.brief.head.oid.is_none(), "unborn again");
    assert_eq!(f.git(&fresh, &["ls-files"]), "a.txt", "still staged");
    let (detail, _) = f.through(&id, GitOp::Redo);
    assert!(detail.brief.head.oid.is_some());
    assert_eq!(f.git(&fresh, &["log", "--format=%s"]), "first");
}

#[test]
fn what_was_done_outside_is_taken_back_and_done_again() {
    let Some((f, id)) = bench() else { return };
    // A commit made in the user's own terminal.
    let before = f.state();
    f.git(&f.repo, &["commit", "-q", "-m", "outside"]);
    let after = f.state();
    let d = f.detail(&id);
    assert_eq!(d.undo.as_ref().map(|u| (u.kind.as_str(), u.label.as_str())), Some(("commit", "outside")));
    f.through(&id, GitOp::Undo);
    assert_eq!(f.state(), before);
    f.through(&id, GitOp::Redo);
    assert_eq!(f.state(), after);
    // A switch and a merge of the terminal.
    f.git(&f.repo, &["switch", "-q", "side"]);
    assert_eq!(f.detail(&id).undo.map(|u| u.kind), Some("switch".to_string()));
    f.through(&id, GitOp::Undo);
    assert_eq!(f.state().branch, "main");
    f.git(&f.repo, &["merge", "-q", "--no-edit", "side"]);
    assert_eq!(f.detail(&id).undo.map(|u| u.kind), Some("merge".to_string()));
    f.through(&id, GitOp::Undo);
    assert_eq!(f.state(), after);
    // What moved HEAD outside forgets what was taken back.
    f.through(&id, GitOp::Merge { name: "side".into() });
    f.through(&id, GitOp::Undo);
    assert!(f.detail(&id).redo.is_some());
    f.git(&f.repo, &["commit", "-q", "--allow-empty", "-m", "elsewhere"]);
    let d = f.detail(&id);
    assert_eq!((d.redo, d.redo_off), (None, Some(UndoOff::Nothing)));
}

#[test]
fn a_pushed_commit_is_not_taken_back() {
    let Some((f, id)) = bench() else { return };
    let remote = f.tmp.path().join("remote.git");
    f.git(f.tmp.path(), &["init", "-q", "--bare", remote.to_str().unwrap()]);
    f.git(&f.repo, &["remote", "add", "origin", remote.to_str().unwrap()]);
    f.through(&id, GitOp::Commit { message: "to push".into(), amend: false, skip_hooks: false });
    assert_eq!(f.detail(&id).undo_off, None);
    f.git(&f.repo, &["push", "-q", "-u", "origin", "main"]);
    let d = f.detail(&id);
    assert_eq!((d.undo.map(|u| u.kind), d.undo_off), (Some("commit".to_string()), Some(UndoOff::Pushed)));
    assert_eq!(code(f.op(&id, GitOp::Undo)).as_deref(), Some("stale"));
    // What moves no commit does not depend on it.
    f.through(&id, GitOp::TagCreate { name: "t".into(), commit: oid(&f, "HEAD"), message: None });
    assert_eq!(f.detail(&id).undo_off, None);
}

#[test]
fn files_changed_since_keep_undo_off_and_nothing_is_touched() {
    let Some((f, id)) = bench() else { return };
    let file = |name: &str| DiscardFile {
        path: name.into(),
        from: None,
        group: crate::git::views::ChangeGroup::Unstaged,
        untracked: false,
    };
    f.through(&id, GitOp::Discard { files: vec![file("f.txt")] });
    f.write("f.txt", "written since\n");
    let d = f.detail(&id);
    assert_eq!((d.undo.map(|u| u.kind), d.undo_off), (Some("discard".to_string()), Some(UndoOff::Changed)));
    assert_eq!(code(f.op(&id, GitOp::Undo)).as_deref(), Some("stale"));
    assert_eq!(std::fs::read_to_string(f.repo.join("f.txt")).unwrap(), "written since\n");
    // A merge to take back where the user worked on a file it changed: git refuses.
    let Some((f, id)) = bench() else { return };
    f.git(&f.repo, &["switch", "-q", "side"]);
    f.write("s.txt", "side, more\n");
    f.git(&f.repo, &["commit", "-q", "-am", "more"]);
    f.git(&f.repo, &["switch", "-q", "main"]);
    f.through(&id, GitOp::Merge { name: "side".into() });
    f.write("s.txt", "mine\n");
    let undone = f.op(&id, GitOp::Undo).unwrap();
    assert!(
        matches!(&undone, OpResult::Need { need: OpNeed::Overwritten { files, .. } } if files == &["s.txt"]),
        "{undone:?}"
    );
    assert_eq!(std::fs::read_to_string(f.repo.join("s.txt")).unwrap(), "mine\n");
    let (_, note) = f.through(&id, GitOp::Undo);
    assert_eq!(note, Some(OpNote::CarryConflict), "brought along, it conflicts and waits in a stash");
}

#[test]
fn something_unfinished_keeps_both_off() {
    let Some((f, id)) = bench() else { return };
    f.git(&f.repo, &["stash", "-q", "-u"]);
    f.git(&f.repo, &["switch", "-q", "-c", "c1"]);
    f.write(
        "f.txt", "1
C1
",
    );
    f.git(&f.repo, &["commit", "-q", "-am", "c1"]);
    f.git(&f.repo, &["switch", "-q", "main"]);
    f.write(
        "f.txt", "1
MAIN
",
    );
    f.git(&f.repo, &["commit", "-q", "-am", "main again"]);
    assert!(!f.git_try(&f.repo, &["merge", "-q", "c1"]));
    let d = f.detail(&id);
    assert_eq!((d.undo_off, d.redo_off), (Some(UndoOff::Unfinished), Some(UndoOff::Nothing)));
    assert_eq!(code(f.op(&id, GitOp::Undo)).as_deref(), Some("unfinished"));
}
