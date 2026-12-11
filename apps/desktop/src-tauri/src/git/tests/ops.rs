//! `git_op` against temporary repositories: what each local operation does, the questions it asks
//! before it changes anything, and the answers it takes.

use std::time::Duration;

use super::*;
use crate::git::state::Class;
use crate::git::views::{
    ChangeGroup, DiffSource, DiscardFile, GitFailure, GitOp, IgnoreWhat, OpAnswer, OpNeed, OpNote, OpResult, Picks,
    ResetMode, ResolveHow, ResolveSide, SwitchTarget,
};

fn done(r: Result<OpResult, CommandError>) -> (RepoDetail, Option<OpNote>) {
    match r.unwrap() {
        OpResult::Done { detail, note, .. } => (detail, note),
        other => panic!("{other:?}"),
    }
}

fn need(r: Result<OpResult, CommandError>) -> OpNeed {
    match r.unwrap() {
        OpResult::Need { need } => need,
        other => panic!("{other:?}"),
    }
}

fn failed(r: Result<OpResult, CommandError>) -> GitFailure {
    match r.unwrap() {
        OpResult::Failed { failure, .. } => failure,
        other => panic!("{other:?}"),
    }
}

/// Questions as they go to the view.
fn same(a: &OpNeed, b: &OpNeed) -> bool {
    serde_json::to_value(a).unwrap() == serde_json::to_value(b).unwrap()
}

fn group(d: &RepoDetail, group: ChangeGroup) -> Vec<&str> {
    d.files.iter().filter(|c| c.group == group).map(|c| c.path.as_str()).collect()
}

fn unstaged(path: &str) -> DiscardFile {
    DiscardFile { path: path.into(), from: None, group: ChangeGroup::Unstaged, untracked: false }
}

fn read(f: &Fixture, name: &str) -> String {
    std::fs::read_to_string(f.repo.join(name)).unwrap()
}

#[test]
fn files_are_staged_and_unstaged_one_by_one_and_all_at_once() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    f.write("src/lib.rs", "pub fn g() {}\n");
    f.write("new [1].txt", "new\n");
    f.write("fresh/a.txt", "a\n");
    f.write("fresh/.credentials.json", "{}");
    let (d, note) = done(f.op(&id, GitOp::Stage { paths: vec!["new [1].txt".into()] }));
    assert_eq!((group(&d, ChangeGroup::Staged), note), (vec!["new [1].txt"], None));
    let (d, note) = done(f.op(&id, GitOp::StageAll));
    assert_eq!(group(&d, ChangeGroup::Staged), ["fresh/a.txt", "new [1].txt", "src/lib.rs"]);
    assert_eq!(note, Some(OpNote::KeptOut { files: vec!["fresh/.credentials.json".into()] }));
    assert!(!f.git(&f.repo, &["ls-files"]).contains("credentials"));
    let (d, _) = done(f.op(&id, GitOp::UnstageAll));
    assert!(group(&d, ChangeGroup::Staged).is_empty());
    // A folder git lists as one is the files in it, without what Monolith never touches.
    let (_, note) = done(f.op(&id, GitOp::Stage { paths: vec!["fresh/".into()] }));
    assert_eq!(f.git(&f.repo, &["ls-files", "fresh"]), "fresh/a.txt");
    assert_eq!(note, Some(OpNote::KeptOut { files: vec!["fresh/.credentials.json".into()] }));
    let protected = f.op(&id, GitOp::Stage { paths: vec!["fresh/.credentials.json".into()] });
    assert_eq!(code(protected).as_deref(), Some("protected"));
    let gone = failed(f.op(&id, GitOp::Stage { paths: vec!["nowhere.txt".into()] }));
    assert_eq!(gone.code, "gone");
}

#[test]
fn lines_are_staged_unstaged_and_discarded() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    f.write("f.txt", "1\n2\n3\n4\n5\n6\n7\n8\n9\n10\n");
    f.commit(&f.repo, "f");
    f.write("f.txt", "ONE\n2\n3\n4\n5\n6\n7\n8\n9\nTEN\n");
    let source = DiffSource::Unstaged { path: "f.txt".into(), from: None };
    let rev = |source: &DiffSource| read::file_diff(&f.rt, &f.view, &id, source, None).unwrap().rev;
    let picks = |old: &[u32], new: &[u32]| Picks { old: old.to_vec(), new: new.to_vec() };
    let op = GitOp::StageLines { source: source.clone(), rev: rev(&source), picks: picks(&[1], &[1]) };
    done(f.op(&id, op.clone()));
    assert_eq!(f.git(&f.repo, &["show", ":f.txt"]).lines().next(), Some("ONE"));
    assert_eq!(code(f.op(&id, op)).as_deref(), Some("stale"), "the same lines are another diff now");
    let staged = DiffSource::Staged { path: "f.txt".into(), from: None };
    done(f.op(&id, GitOp::UnstageLines { source: staged.clone(), rev: rev(&staged), picks: picks(&[1], &[1]) }));
    assert_eq!(f.git(&f.repo, &["diff", "--cached", "--name-only"]), "");
    done(f.op(&id, GitOp::DiscardLines { source: source.clone(), rev: rev(&source), picks: picks(&[10], &[10]) }));
    assert_eq!(read(&f, "f.txt"), "ONE\n2\n3\n4\n5\n6\n7\n8\n9\n10\n", "nothing is asked: Undo brings them back");
    let (d, _) = done(f.op(&id, GitOp::Undo));
    assert_eq!(read(&f, "f.txt"), "ONE\n2\n3\n4\n5\n6\n7\n8\n9\nTEN\n");
    assert_eq!(d.redo.map(|r| r.kind), Some("discardLines".to_string()));
    let commit = DiffSource::Commit { id: f.head(), path: "f.txt".into(), from: None };
    let refused = f.op(&id, GitOp::StageLines { source: commit, rev: "ab".into(), picks: picks(&[1], &[]) });
    assert_eq!(code(refused).as_deref(), Some("invalid"));
}

#[test]
fn a_discard_asks_first_and_new_files_go_to_the_recycle_bin() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    f.write("src/lib.rs", "changed\r\n");
    f.write("new.txt", "new\n");
    let files = vec![unstaged("src/lib.rs"), DiscardFile { untracked: true, ..unstaged("new.txt") }];
    let op = GitOp::Discard { files };
    let asked = need(f.op(&id, op.clone()));
    let OpNeed::Discard { files, untracked, snapshot_missing } = asked else { panic!("{asked:?}") };
    assert_eq!((files, untracked, snapshot_missing), (vec!["src/lib.rs".into()], vec!["new.txt".into()], vec![]));
    assert_eq!(read(&f, "src/lib.rs"), "changed\r\n", "nothing changed before the answer");
    done(f.answer(&id, op.clone(), OpAnswer::Yes));
    assert_eq!(read(&f, "src/lib.rs"), "pub fn f() {}\n");
    assert!(!f.repo.join("new.txt").exists());
    assert_eq!(f.binned(), [("new.txt".to_string(), b"new\n".to_vec())]);
    // The answer was used up.
    assert_eq!(code(f.answer(&id, op, OpAnswer::Yes)).as_deref(), Some("invalid"));
    done(f.op(&id, GitOp::Undo));
    assert_eq!((read(&f, "src/lib.rs"), read(&f, "new.txt")), ("changed\r\n".into(), "new\n".into()));
    // A file only in the index goes from the index and to the Recycle Bin.
    f.write("added.txt", "added\n");
    f.git(&f.repo, &["add", "added.txt"]);
    let op = GitOp::Discard { files: vec![DiscardFile { group: ChangeGroup::Staged, ..unstaged("added.txt") }] };
    need(f.op(&id, op.clone()));
    let (d, _) = done(f.answer(&id, op, OpAnswer::Yes));
    assert!(!f.repo.join("added.txt").exists() && d.files.iter().all(|c| c.path != "added.txt"));
    assert_eq!(f.git(&f.repo, &["ls-files", "added.txt"]), "");
    // Conflicts are resolved, never discarded.
    let refused =
        f.op(&id, GitOp::Discard { files: vec![DiscardFile { group: ChangeGroup::Conflict, ..unstaged("x") }] });
    assert_eq!(code(refused).as_deref(), Some("invalid"));
}

#[test]
fn an_untracked_folder_row_is_discarded_as_git_lists_it() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    f.write("build/a.txt", "a\n");
    f.write("build/b.txt", "b\n");
    // As the status lists a folder when it does not list every file (`build/`).
    let op = GitOp::Discard { files: vec![DiscardFile { untracked: true, ..unstaged("build/") }] };
    let OpNeed::Discard { snapshot_missing, .. } = need(f.op(&id, op.clone())) else { panic!() };
    assert_eq!(snapshot_missing, ["build"], "a folder is not kept for Undo, and the dialog says so");
    done(f.answer(&id, op, OpAnswer::Yes));
    assert!(!f.repo.join("build").exists());
    assert_eq!(f.binned().iter().map(|(n, _)| n.as_str()).collect::<Vec<_>>(), ["build"]);
}

#[test]
fn what_a_discard_did_before_a_step_failed_is_taken_back() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    f.write("n.txt", "new\n");
    // A file git does not know as changed in the work tree: its restore fails, after the new
    // file went to the Recycle Bin.
    let files = vec![DiscardFile { untracked: true, ..unstaged("n.txt") }, unstaged("nope.txt")];
    let op = GitOp::Discard { files };
    need(f.op(&id, op.clone()));
    let failure = failed(f.answer(&id, op, OpAnswer::Yes));
    assert_eq!(failure.code, "gone", "git knows no nope.txt");
    assert!(!f.repo.join("n.txt").exists());
    let (d, _) = done(f.op(&id, GitOp::Undo));
    assert_eq!(read(&f, "n.txt"), "new\n");
    assert_eq!(d.redo.map(|r| r.kind), Some("discard".to_string()));
}

#[test]
fn ignore_adds_one_exact_line() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    std::fs::write(f.repo.join(".gitignore"), "target/").unwrap();
    f.write("odd [x] #1.log", "x");
    f.write("logs/a.txt", "a");
    done(f.op(&id, GitOp::Ignore { what: IgnoreWhat::File { path: "odd [x] #1.log".into() } }));
    done(f.op(&id, GitOp::Ignore { what: IgnoreWhat::Extension { path: "logs/a.txt".into() } }));
    done(f.op(&id, GitOp::Ignore { what: IgnoreWhat::Folder { path: "logs/".into() } }));
    assert_eq!(read(&f, ".gitignore"), "target/\n/odd \\[x\\] \\#1.log\n*.txt\n/logs/\n");
    let d = f.detail(&id);
    assert!(d.files.iter().all(|c| c.path == ".gitignore"), "{:?}", d.files);
    let none = f.op(&id, GitOp::Ignore { what: IgnoreWhat::Extension { path: "Makefile".into() } });
    assert_eq!(code(none).as_deref(), Some("invalid"));
    done(f.op(&id, GitOp::Undo));
    assert_eq!(read(&f, ".gitignore"), "target/\n/odd \\[x\\] \\#1.log\n*.txt\n");
}

#[test]
fn a_commit_needs_a_message_and_concludes_a_merge() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    let commit = |message: &str, amend: bool| GitOp::Commit { message: message.into(), amend, skip_hooks: false };
    assert_eq!(code(f.op(&id, commit(" ", false))).as_deref(), Some("invalid"));
    assert_eq!(code(f.op(&id, commit("nothing staged", false))).as_deref(), Some("invalid"));
    f.write("a.txt", "a\n");
    done(f.op(&id, GitOp::StageAll));
    let (d, _) = done(f.op(&id, commit("Add a\n\nwith a body", false)));
    assert_eq!(d.head_message.as_deref(), Some("Add a\n\nwith a body"));
    assert_eq!(d.undo.map(|u| (u.kind, u.label)), Some(("commit".into(), "Add a".into())));
    let (d, _) = done(f.op(&id, commit("", true)));
    assert_eq!(d.head_message.as_deref(), Some("Add a\n\nwith a body"), "an empty message keeps HEAD's");
    // A file that holds an AI sign-in, staged in the user's own terminal, is not committed.
    f.write(".credentials.json", "{}");
    f.git(&f.repo, &["add", "-f", ".credentials.json"]);
    assert_eq!(code(f.op(&id, commit("oops", false))).as_deref(), Some("protected"));
    f.git(&f.repo, &["reset", "-q"]);
    std::fs::remove_file(f.repo.join(".credentials.json")).unwrap();
    // A merge that stopped is concluded by a commit, and taken back as a merge.
    f.git(&f.repo, &["switch", "-q", "-c", "side"]);
    f.write("a.txt", "side\n");
    f.commit(&f.repo, "side");
    f.git(&f.repo, &["switch", "-q", "main"]);
    f.write("a.txt", "main\n");
    f.commit(&f.repo, "main");
    let before = f.head();
    let (d, note) = done(f.op(&id, GitOp::Merge { name: "side".into() }));
    assert_eq!(note, Some(OpNote::Stopped));
    assert!(d.op.is_some() && d.brief.conflicts);
    assert_eq!(code(f.op(&id, commit("x", true))).as_deref(), Some("unfinished"), "no amend in a merge");
    // The file was read for the view before.
    read::conflict(&f.rt, &f.view, &id, "a.txt").unwrap();
    let text = ResolveHow::Text { text: "both\n".into(), version: f.version("a.txt") };
    done(f.op(&id, GitOp::Resolve { path: "a.txt".into(), how: text }));
    let (d, _) = done(f.op(&id, commit("Merge side", false)));
    assert!(d.op.is_none());
    assert_eq!(d.undo.map(|u| u.kind), Some("merge".to_string()));
    done(f.op(&id, GitOp::Undo));
    assert_eq!(f.head(), before);
    assert_eq!(read(&f, "a.txt"), "main\n");
}

#[test]
fn conflicts_are_resolved_by_side_by_text_and_marked() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    for name in ["t.txt", "u.txt", "v.txt"] {
        f.write(name, "base\n");
    }
    f.commit(&f.repo, "base");
    f.git(&f.repo, &["switch", "-q", "-c", "side"]);
    for name in ["t.txt", "u.txt", "v.txt"] {
        f.write(name, "side\n");
    }
    std::fs::remove_file(f.repo.join("src/lib.rs")).unwrap();
    f.commit(&f.repo, "side");
    f.git(&f.repo, &["switch", "-q", "main"]);
    for name in ["t.txt", "u.txt", "v.txt"] {
        f.write(name, "main\n");
    }
    f.write("src/lib.rs", "main's\n");
    f.commit(&f.repo, "main");
    done(f.op(&id, GitOp::Merge { name: "side".into() }));
    let conflicts = |f: &Fixture| f.git(&f.repo, &["diff", "--name-only", "--diff-filter=U"]);
    assert_eq!(conflicts(&f), "src/lib.rs\nt.txt\nu.txt\nv.txt");
    done(f.op(&id, GitOp::Resolve { path: "t.txt".into(), how: ResolveHow::Incoming }));
    done(f.op(&id, GitOp::ResolveAll { how: ResolveSide::Current, paths: vec!["u.txt".into()] }));
    assert_eq!((read(&f, "t.txt"), read(&f, "u.txt")), ("side\n".into(), "main\n".into()));
    // Deleted on their side: taking theirs deletes it, into the Recycle Bin.
    done(f.op(&id, GitOp::Resolve { path: "src/lib.rs".into(), how: ResolveHow::Incoming }));
    assert!(!f.repo.join("src/lib.rs").exists());
    assert_eq!(f.binned(), [("lib.rs".to_string(), b"main's\n".to_vec())]);
    // Only a file in conflict is marked or started over: never a folder, which would take every
    // file in it along, nor a file that is resolved already.
    f.write("dir/x.txt", "x\n");
    f.write("dir/.credentials.json", "{}");
    for paths in [vec!["dir".to_string()], vec!["t.txt".into()], vec!["v.txt".into(), "dir".into()]] {
        let refused = f.op(&id, GitOp::MarkResolved { paths: paths.clone() });
        assert_eq!(code(refused).as_deref(), Some("invalid"), "{paths:?}");
    }
    assert_eq!(code(f.op(&id, GitOp::ResolveReset { path: "dir".into() })).as_deref(), Some("invalid"));
    assert_eq!(f.git(&f.repo, &["ls-files", "dir"]), "", "nothing of it was staged");
    std::fs::remove_dir_all(f.repo.join("dir")).unwrap();
    // Markers left: asked before it is marked resolved.
    let mark = GitOp::MarkResolved { paths: vec!["v.txt".into()] };
    assert!(same(&need(f.op(&id, mark.clone())), &OpNeed::Markers { files: vec!["v.txt".into()] }));
    // Start over brings back what git made of it.
    f.write("v.txt", "edited\n");
    done(f.op(&id, GitOp::ResolveReset { path: "v.txt".into() }));
    assert!(read(&f, "v.txt").contains("<<<<<<<"));
    done(f.answer(&id, mark, OpAnswer::Yes));
    assert_eq!(conflicts(&f), "");
    // Continue asks about markers in what is staged.
    let asked = need(f.op(&id, GitOp::Proceed));
    assert!(same(&asked, &OpNeed::Markers { files: vec!["v.txt".into()] }), "{asked:?}");
    let (d, _) = done(f.answer(&id, GitOp::Proceed, OpAnswer::Yes));
    assert!(d.op.is_none());
    assert_eq!(f.git(&f.repo, &["rev-list", "--count", "--merges", "HEAD"]), "1");
}

#[test]
fn a_rebase_stops_goes_on_skips_and_ends() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    f.write("f.txt", "base\n");
    f.commit(&f.repo, "base");
    f.git(&f.repo, &["switch", "-q", "-c", "side"]);
    f.write("f.txt", "side\n");
    f.commit(&f.repo, "side");
    f.git(&f.repo, &["switch", "-q", "main"]);
    f.write("f.txt", "main\n");
    f.commit(&f.repo, "main one");
    f.write("g.txt", "g\n");
    f.commit(&f.repo, "main two");
    let before = f.head();
    let (d, note) = done(f.op(&id, GitOp::Rebase { onto: "side".into() }));
    assert_eq!(note, Some(OpNote::Stopped));
    assert!(matches!(&d.op, Some(crate::git::views::InProgress::Rebase { onto, .. }) if onto == "side"), "{:?}", d.op);
    assert_eq!(d.undo_off, Some(crate::git::views::UndoOff::Unfinished));
    let left = failed(f.op(&id, GitOp::Proceed));
    assert_eq!((left.code.as_str(), left.files), ("conflictsLeft", vec!["f.txt".to_string()]));
    done(f.op(&id, GitOp::Abort));
    assert_eq!(f.head(), before);
    done(f.op(&id, GitOp::Rebase { onto: "side".into() }));
    let (d, note) = done(f.op(&id, GitOp::Skip));
    assert_eq!((note, d.op.is_none()), (None, true));
    assert_eq!(f.git(&f.repo, &["log", "--format=%s", "-n", "3"]), "main two\nside\nbase");
    assert_eq!(d.undo.map(|u| u.kind), Some("rebase".to_string()));
    done(f.op(&id, GitOp::Undo));
    assert_eq!(f.head(), before);
    assert!(f.op(&id, GitOp::Proceed).is_err(), "nothing is in progress");
}

#[test]
fn a_rebase_goes_onto_a_commit_no_name_is_at_by_its_id() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    f.write("f.txt", "base\n");
    f.commit(&f.repo, "base");
    f.git(&f.repo, &["switch", "-q", "-c", "side"]);
    f.write("s.txt", "s\n");
    f.commit(&f.repo, "side");
    let onto = f.head();
    f.write("later.txt", "later\n");
    f.commit(&f.repo, "later");
    f.git(&f.repo, &["switch", "-q", "main"]);
    f.write("m.txt", "m\n");
    f.commit(&f.repo, "main");
    let before = f.head();
    // A short id is read as a name, which no branch or tag has; an id no commit has is gone too.
    assert_eq!(failed(f.op(&id, GitOp::Rebase { onto: onto[..7].to_string() })).code, "gone");
    assert_eq!(failed(f.op(&id, GitOp::Rebase { onto: "0".repeat(40) })).code, "gone");
    assert_eq!(f.head(), before);
    let (d, note) = done(f.op(&id, GitOp::Rebase { onto: onto.clone() }));
    assert_eq!((note, d.op.is_none()), (None, true));
    assert_eq!(f.git(&f.repo, &["log", "--format=%s", "-n", "3"]), "main\nside\nbase");
    assert_eq!(f.git(&f.repo, &["rev-parse", "HEAD~1"]), onto);
    let undo = d.undo.expect("the rebase is taken back");
    assert_eq!((undo.kind.as_str(), undo.label), ("rebase", onto[..7].to_string()));
    done(f.op(&id, GitOp::Undo));
    assert_eq!(f.head(), before);
}

#[test]
fn a_merge_commit_asks_which_side_stays() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    f.git(&f.repo, &["switch", "-q", "-c", "side"]);
    f.write("s.txt", "s\n");
    f.commit(&f.repo, "side");
    f.git(&f.repo, &["switch", "-q", "main"]);
    f.write("m.txt", "m\n");
    f.commit(&f.repo, "main");
    f.git(&f.repo, &["merge", "-q", "--no-ff", "-m", "Merge side", "side"]);
    let merge = f.head();
    let op = GitOp::Revert { commit: merge.clone() };
    let OpNeed::MergeParent { parents } = need(f.op(&id, op.clone())) else { panic!() };
    assert_eq!(parents.iter().map(|p| p.subject.as_str()).collect::<Vec<_>>(), ["main", "side"]);
    let wrong = f.answer(&id, op.clone(), OpAnswer::Mainline { parent: 3 });
    assert_eq!(code(wrong).as_deref(), Some("invalid"));
    need(f.op(&id, op.clone()));
    done(f.answer(&id, op, OpAnswer::Mainline { parent: 1 }));
    assert!(!f.repo.join("s.txt").exists());
    // A commit not in the branch is not reverted from here.
    f.git(&f.repo, &["switch", "-q", "-c", "lone", "main~1"]);
    f.write("l.txt", "l\n");
    let lone = f.commit(&f.repo, "lone");
    f.git(&f.repo, &["switch", "-q", "main"]);
    assert_eq!(code(f.op(&id, GitOp::Revert { commit: lone.clone() })).as_deref(), Some("invalid"));
    // Picked onto another branch: that one is checked out first.
    done(f.op(&id, GitOp::CherryPick { commit: lone, onto: Some("side".into()) }));
    assert_eq!(f.git(&f.repo, &["branch", "--show-current"]), "side");
    assert!(f.repo.join("l.txt").is_file());
    let (d, _) = done(f.op(&id, GitOp::Undo));
    assert_eq!(d.undo.map(|u| u.kind), Some("switch".to_string()), "the pick went first, the switch is next");
}

#[test]
fn changes_in_the_way_are_carried_along_or_stashed() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    f.write("f.txt", "1\n2\n3\n4\n5\n6\n7\n8\n");
    f.commit(&f.repo, "f");
    f.git(&f.repo, &["switch", "-q", "-c", "other"]);
    f.write("f.txt", "ONE\n2\n3\n4\n5\n6\n7\n8\n");
    f.commit(&f.repo, "other");
    f.git(&f.repo, &["switch", "-q", "main"]);
    f.write("f.txt", "1\n2\n3\n4\n5\n6\n7\nEIGHT\n");
    let op = GitOp::Switch { to: SwitchTarget::Local { name: "other".into() } };
    let asked = need(f.op(&id, op.clone()));
    assert!(same(&asked, &OpNeed::Overwritten { files: vec!["f.txt".into()], untracked: vec![] }), "{asked:?}");
    // An answer to another question, or to another operation, is no answer.
    let elsewhere = GitOp::Switch { to: SwitchTarget::Local { name: "main".into() } };
    assert_eq!(code(f.answer(&id, elsewhere, OpAnswer::Carry)).as_deref(), Some("invalid"));
    need(f.op(&id, op.clone()));
    assert_eq!(code(f.answer(&id, op.clone(), OpAnswer::Yes)).as_deref(), Some("invalid"));
    need(f.op(&id, op.clone()));
    let (_, note) = done(f.answer(&id, op.clone(), OpAnswer::Carry));
    assert_eq!(note, None);
    assert_eq!(read(&f, "f.txt"), "ONE\n2\n3\n4\n5\n6\n7\nEIGHT\n", "brought along");
    assert_eq!(f.git(&f.repo, &["stash", "list"]), "");
    // Back the same way: Undo of a switch asks too.
    need(f.op(&id, GitOp::Undo));
    done(f.answer(&id, GitOp::Undo, OpAnswer::Carry));
    assert_eq!(
        (f.git(&f.repo, &["branch", "--show-current"]), read(&f, "f.txt")),
        ("main".into(), "1\n2\n3\n4\n5\n6\n7\nEIGHT\n".into())
    );
    // Stashed: the stash stays, and Undo takes both back one after the other.
    let back = GitOp::Switch { to: SwitchTarget::Local { name: "other".into() } };
    need(f.op(&id, back.clone()));
    done(f.answer(&id, back, OpAnswer::Stash));
    assert_eq!(read(&f, "f.txt"), "ONE\n2\n3\n4\n5\n6\n7\n8\n");
    assert!(f.git(&f.repo, &["stash", "list", "--format=%gs"]).ends_with("Before other"));
    done(f.op(&id, GitOp::Undo));
    let (d, _) = done(f.op(&id, GitOp::Undo));
    assert_eq!((read(&f, "f.txt").as_str(), d.stashes), ("1\n2\n3\n4\n5\n6\n7\nEIGHT\n", 0));
}

/// A file another program holds open stops git's stash half way, after it stored the entry and
/// removed other untracked files: the switch does not happen, and the files, the index and the
/// stash are as they were, whichever the answer.
#[cfg(windows)]
#[test]
fn changes_that_cannot_all_be_put_aside_stay_where_they_are() {
    use std::os::windows::fs::OpenOptionsExt;
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    f.write("f.txt", "1\n2\n3\n4\n5\n6\n7\n8\n");
    f.commit(&f.repo, "f");
    f.git(&f.repo, &["switch", "-q", "-c", "other"]);
    f.write("f.txt", "ONE\n2\n3\n4\n5\n6\n7\n8\n");
    f.commit(&f.repo, "other");
    f.git(&f.repo, &["switch", "-q", "main"]);
    f.write("f.txt", "1\n2\n3\n4\n5\n6\n7\nEIGHT\n");
    f.write("notes.txt", "notes\n");
    f.write("server.log", "log\n");
    // As a running server holds its log: others may read and write it, not delete it.
    let held = std::fs::OpenOptions::new().read(true).share_mode(1 | 2).open(f.repo.join("server.log")).unwrap();
    let state = || {
        let git = |args: &[&str]| f.git(&f.repo, args);
        let files = (read(&f, "f.txt"), read(&f, "notes.txt"));
        (git(&["branch", "--show-current"]), git(&["status", "--porcelain"]), git(&["stash", "list"]), files)
    };
    let before = state();
    let op = GitOp::Switch { to: SwitchTarget::Local { name: "other".into() } };
    for answer in [OpAnswer::Carry, OpAnswer::Stash] {
        need(f.op(&id, op.clone()));
        let failed = f.answer(&id, op.clone(), answer.clone()).unwrap();
        assert!(matches!(failed, OpResult::Failed { .. }), "{answer:?}: {failed:?}");
        assert_eq!(state(), before, "{answer:?}");
    }
    drop(held);
    need(f.op(&id, op.clone()));
    let (_, note) = done(f.answer(&id, op, OpAnswer::Carry));
    assert_eq!(note, None);
    assert_eq!((read(&f, "f.txt"), read(&f, "notes.txt")), ("ONE\n2\n3\n4\n5\n6\n7\nEIGHT\n".into(), "notes\n".into()));
}

#[test]
fn a_file_that_holds_a_sign_in_is_never_put_aside() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    f.write("f.txt", "1\n2\n3\n4\n5\n6\n7\n8\n");
    f.commit(&f.repo, "f");
    f.git(&f.repo, &["switch", "-q", "-c", "other"]);
    f.write("f.txt", "ONE\n2\n3\n4\n5\n6\n7\n8\n");
    f.commit(&f.repo, "other");
    f.git(&f.repo, &["switch", "-q", "main"]);
    f.write("f.txt", "1\n2\n3\n4\n5\n6\n7\nEIGHT\n");
    f.write(".credentials.json", "{\"t\":1}");
    f.write("cfg/.claude.json", "{}");
    let signed_in = || (read(&f, ".credentials.json"), read(&f, "cfg/.claude.json"));
    let kept = OpNote::KeptOut { files: vec![".credentials.json".into(), "cfg/.claude.json".into()] };
    let op = GitOp::Switch { to: SwitchTarget::Local { name: "other".into() } };
    need(f.op(&id, op.clone()));
    let (_, note) = done(f.answer(&id, op, OpAnswer::Carry));
    assert_eq!(note, Some(kept.clone()));
    assert_eq!(read(&f, "f.txt"), "ONE\n2\n3\n4\n5\n6\n7\nEIGHT\n", "brought along");
    assert_eq!(signed_in(), ("{\"t\":1}".into(), "{}".into()), "they never left");
    // Stashed: the stash holds the change, and nothing of the files that stay.
    let back = GitOp::Switch { to: SwitchTarget::Local { name: "main".into() } };
    need(f.op(&id, back.clone()));
    let (_, note) = done(f.answer(&id, back, OpAnswer::Stash));
    assert_eq!(note, Some(kept));
    let stashed = f.git(&f.repo, &["stash", "show", "--include-untracked", "--name-only", "stash@{0}"]);
    assert_eq!(stashed, "f.txt");
    assert_eq!(signed_in(), ("{\"t\":1}".into(), "{}".into()));
    // Redo of that stash pushes the same files again.
    done(f.op(&id, GitOp::Undo));
    done(f.op(&id, GitOp::Undo));
    assert_eq!(f.git(&f.repo, &["stash", "list"]), "");
    done(f.op(&id, GitOp::Redo));
    let stashed = f.git(&f.repo, &["stash", "show", "--include-untracked", "--name-only", "stash@{0}"]);
    assert_eq!(stashed, "f.txt");
    // What is staged alone goes into a stash without them; with one of them staged (git names no
    // files of such a stash) it is refused, as a commit is.
    f.git(&f.repo, &["stash", "pop", "-q"]);
    f.git(&f.repo, &["add", "f.txt"]);
    let staged = GitOp::StashPush { message: None, paths: None, staged: true };
    let (_, note) = done(f.op(&id, staged.clone()));
    assert_eq!(note, None);
    assert_eq!(f.git(&f.repo, &["stash", "show", "--include-untracked", "--name-only", "stash@{0}"]), "f.txt");
    f.git(&f.repo, &["stash", "pop", "-q", "--index"]);
    f.git(&f.repo, &["add", "-f", ".credentials.json"]);
    assert_eq!(code(f.op(&id, staged)).as_deref(), Some("protected"));
    assert_eq!(f.git(&f.repo, &["stash", "list"]), "");
    assert_eq!(signed_in(), ("{\"t\":1}".into(), "{}".into()));
}

#[test]
fn which_parent_stays_and_the_changes_in_the_way_are_asked_one_after_the_other() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    f.write("f.txt", "1\n2\n3\n4\n5\n6\n7\n8\n");
    f.commit(&f.repo, "base");
    let base = f.head();
    f.git(&f.repo, &["switch", "-q", "-c", "side"]);
    f.write("f.txt", "ONE\n2\n3\n4\n5\n6\n7\n8\n");
    f.commit(&f.repo, "side");
    f.git(&f.repo, &["switch", "-q", "main"]);
    f.write("m.txt", "m\n");
    f.commit(&f.repo, "main");
    f.git(&f.repo, &["merge", "-q", "--no-ff", "-m", "Merge side", "side"]);
    let merge = f.head();
    f.git(&f.repo, &["switch", "-q", "-c", "target", &base]);
    f.write("f.txt", "1\n2\n3\n4\n5\n6\n7\nEIGHT\n");
    let pick = GitOp::CherryPick { commit: merge, onto: None };
    assert!(matches!(need(f.op(&id, pick.clone())), OpNeed::MergeParent { .. }));
    let asked = need(f.answer(&id, pick.clone(), OpAnswer::Mainline { parent: 1 }));
    assert!(matches!(asked, OpNeed::Overwritten { .. }), "{asked:?}");
    // The parent chosen before still holds.
    let (_, note) = done(f.answer(&id, pick, OpAnswer::Carry));
    assert_eq!(note, None);
    assert_eq!(read(&f, "f.txt"), "ONE\n2\n3\n4\n5\n6\n7\nEIGHT\n");
    assert_eq!(f.git(&f.repo, &["log", "-1", "--format=%s"]), "Merge side");
}

#[test]
fn a_rebase_brings_staged_changes_back_staged() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    f.git(&f.repo, &["switch", "-q", "-c", "side"]);
    f.write("s.txt", "s\n");
    f.commit(&f.repo, "side");
    f.git(&f.repo, &["switch", "-q", "main"]);
    f.write("m.txt", "m\n");
    f.commit(&f.repo, "main");
    f.write("m.txt", "m, staged\n");
    f.git(&f.repo, &["add", "m.txt"]);
    f.write("m.txt", "m, staged, then more\n");
    f.write("u.txt", "untracked\n");
    let (_, note) = done(f.op(&id, GitOp::Rebase { onto: "side".into() }));
    assert_eq!(note, None);
    assert_eq!(f.git(&f.repo, &["log", "--format=%s", "-2"]), "main\nside");
    assert_eq!(f.git(&f.repo, &["status", "--porcelain"]), "MM m.txt\n?? u.txt");
    assert_eq!(f.git(&f.repo, &["show", ":m.txt"]), "m, staged");
    assert_eq!(read(&f, "m.txt"), "m, staged, then more\n");
    assert_eq!(f.git(&f.repo, &["stash", "list"]), "", "nothing waits in a stash");
}

/// A rebase that stops keeps the changes it put aside for its end: Continue (after a Skip that
/// stopped again) and Abort bring them back as they were, and nothing waits in a stash.
#[test]
fn the_changes_of_a_rebase_that_stops_come_back_when_it_is_over() {
    for end in [GitOp::Proceed, GitOp::Abort] {
        let Some(f) = fixture() else { return };
        let id = f.root_id();
        f.git(&f.repo, &["switch", "-q", "-c", "side"]);
        f.write("c.txt", "side\n");
        f.write("d.txt", "side\n");
        f.commit(&f.repo, "side");
        f.git(&f.repo, &["switch", "-q", "main"]);
        f.write("c.txt", "main\n");
        f.commit(&f.repo, "main c");
        f.write("d.txt", "main\n");
        f.commit(&f.repo, "main d");
        f.write("m.txt", "m, staged\n");
        f.git(&f.repo, &["add", "m.txt"]);
        f.write("m.txt", "m, staged, then more\n");
        f.write("src/lib.rs", "pub fn mine() {}\n");
        let (_, note) = done(f.op(&id, GitOp::Rebase { onto: "side".into() }));
        assert_eq!(note, Some(OpNote::Stopped));
        assert_eq!(f.git(&f.repo, &["stash", "list"]), "");
        // Skipped, it stops at the next one: the changes wait on.
        assert_eq!(done(f.op(&id, GitOp::Skip)).1, Some(OpNote::Stopped));
        assert_eq!(f.git(&f.repo, &["stash", "list"]), "");
        f.write("d.txt", "both\n");
        f.git(&f.repo, &["add", "d.txt"]);
        let (d, note) = done(f.op(&id, end.clone()));
        assert_eq!((note, d.op), (None, None), "{end:?}");
        assert_eq!(f.git(&f.repo, &["status", "--porcelain"]), "AM m.txt\n M src/lib.rs", "{end:?}");
        assert_eq!(f.git(&f.repo, &["show", ":m.txt"]), "m, staged");
        assert_eq!(read(&f, "m.txt"), "m, staged, then more\n");
        assert_eq!(f.git(&f.repo, &["stash", "list"]), "", "{end:?}");
        let log = f.git(&f.repo, &["log", "--format=%s", "-2"]);
        assert_eq!(log, if end == GitOp::Abort { "main d\nmain c" } else { "main d\nside" }, "{end:?}");
    }
}

#[test]
fn an_untracked_file_in_the_way_of_a_rebase_is_put_aside() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    f.git(&f.repo, &["switch", "-q", "-c", "side"]);
    f.write("u.txt", "theirs\n");
    f.commit(&f.repo, "side");
    f.git(&f.repo, &["switch", "-q", "main"]);
    f.write("m.txt", "m\n");
    f.commit(&f.repo, "main");
    f.write("u.txt", "mine\n");
    let op = GitOp::Rebase { onto: "side".into() };
    let asked = need(f.op(&id, op.clone()));
    assert!(same(&asked, &OpNeed::Overwritten { files: vec![], untracked: vec!["u.txt".into()] }), "{asked:?}");
    let (_, note) = done(f.answer(&id, op, OpAnswer::Carry));
    // Rebased; the file the stash took does not fit back where side has its own: it waits there.
    assert_eq!(note, Some(OpNote::CarryConflict));
    assert_eq!(f.git(&f.repo, &["log", "--format=%s", "-2"]), "main\nside");
    assert_eq!(read(&f, "u.txt"), "theirs\n");
    assert_eq!(f.git(&f.repo, &["show", "stash@{0}^3:u.txt"]), "mine");
    // Continue and Skip never put anything aside: a stash would take what they need staged.
    assert!(!GitOp::Proceed.carries() && !GitOp::Skip.carries() && GitOp::Rebase { onto: "x".into() }.carries());
}

#[test]
fn a_program_that_changed_after_the_question_is_asked_about_again() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    let log = f.tmp.path().join("ran.log");
    let to = log.display().to_string().replace('\\', "/");
    let hook = |name: &str, text: &str| {
        write_program(&f.repo.join(".git/hooks").join(name), &format!("#!/bin/sh\necho {text} >> '{to}'\n"));
    };
    hook("pre-commit", "shown");
    f.write("a.txt", "a\n");
    done(f.op(&id, GitOp::StageAll));
    let commit = GitOp::Commit { message: "m".into(), amend: false, skip_hooks: false };
    let OpNeed::Programs { items } = need(f.op(&id, commit.clone())) else { panic!() };
    let shown: Vec<String> = items.iter().map(|i| i.sha.clone()).collect();
    // While the dialog is open, something else writes the hook, and adds another.
    hook("pre-commit", "planted");
    hook("post-commit", "planted too");
    let again = need(f.answer(&id, commit.clone(), OpAnswer::Programs { shas: shown.clone() }));
    let OpNeed::Programs { items } = again else { panic!("{again:?}") };
    let names: Vec<&str> = items.iter().map(|i| i.name.as_str()).collect();
    assert_eq!(names, ["pre-commit", "post-commit"]);
    assert!(items.iter().all(|i| !shown.contains(&i.sha)));
    assert!(!log.exists(), "nothing ran");
    assert!(crate::git::programs::accepted(&f.rt, &f.open(&id).unwrap().checkout).is_empty(), "nor was accepted");
    // Allowed as they are now, they run.
    let shas = items.into_iter().map(|i| i.sha).collect();
    done(f.answer(&id, commit, OpAnswer::Programs { shas }));
    assert_eq!(std::fs::read_to_string(&log).unwrap(), "planted\nplanted too\n");
}

#[test]
fn branches_and_tags_are_made_renamed_and_deleted() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    let first = f.head();
    let (d, _) = done(f.op(&id, GitOp::BranchCreate { name: "feature/x".into(), start: None, switch: true }));
    assert_eq!(d.brief.head.branch.as_deref(), Some("feature/x"));
    f.write("x.txt", "x\n");
    f.commit(&f.repo, "only here");
    done(f.op(&id, GitOp::Switch { to: SwitchTarget::Local { name: "main".into() } }));
    let delete = GitOp::BranchDelete { name: "feature/x".into() };
    let asked = need(f.op(&id, delete.clone()));
    let unmerged = OpNeed::Unmerged { branch: "feature/x".into(), subjects: vec!["only here".into()], more: false };
    assert!(same(&asked, &unmerged), "{asked:?}");
    done(f.answer(&id, delete, OpAnswer::Yes));
    assert!(!f.git(&f.repo, &["branch"]).contains("feature/x"));
    done(f.op(&id, GitOp::Undo));
    assert!(f.git(&f.repo, &["branch"]).contains("feature/x"));
    done(f.op(&id, GitOp::BranchRename { from: "feature/x".into(), to: "feature/y".into() }));
    assert!(f.git(&f.repo, &["branch"]).contains("feature/y"));
    let taken = failed(f.op(&id, GitOp::BranchRename { from: "feature/y".into(), to: "main".into() }));
    assert_eq!(taken.code, "failed");
    done(f.op(&id, GitOp::TagCreate { name: "v1".into(), commit: first.clone(), message: Some("one".into()) }));
    assert_eq!(f.git(&f.repo, &["tag", "-n1"]), "v1              one");
    done(f.op(&id, GitOp::TagDelete { name: "v1".into() }));
    done(f.op(&id, GitOp::Undo));
    assert_eq!(f.git(&f.repo, &["cat-file", "-t", "v1"]), "tag", "the same annotated tag");
    // A branch that follows another goes forward to it.
    f.write("m.txt", "m\n");
    f.commit(&f.repo, "main moves");
    f.git(&f.repo, &["branch", "-q", "--set-upstream-to=main", "feature/y"]);
    let behind = failed(f.op(&id, GitOp::BranchForward { name: "feature/y".into() }));
    assert_eq!(behind.code, "behind");
    f.git(&f.repo, &["branch", "-q", "-f", "old", &first]);
    f.git(&f.repo, &["branch", "-q", "--set-upstream-to=main", "old"]);
    done(f.op(&id, GitOp::BranchForward { name: "old".into() }));
    assert_eq!(f.git(&f.repo, &["rev-parse", "old"]), f.head());
    let none = failed(f.op(&id, GitOp::Switch { to: SwitchTarget::Local { name: "none".into() } }));
    assert_eq!(none.code, "gone");
}

#[test]
fn a_hard_reset_lists_what_it_writes_over_first() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    let first = f.head();
    f.write("a.txt", "committed\n");
    f.commit(&f.repo, "a");
    f.write("src/lib.rs", "mine\n");
    let op = GitOp::Reset { commit: first, mode: ResetMode::Hard };
    assert!(same(&need(f.op(&id, op.clone())), &OpNeed::ResetHard { files: vec!["src/lib.rs".into()] }));
    done(f.answer(&id, op, OpAnswer::Yes));
    assert_eq!((read(&f, "src/lib.rs"), f.repo.join("a.txt").exists()), ("pub fn f() {}\n".into(), false));
    let (d, _) = done(f.op(&id, GitOp::Undo));
    assert_eq!((read(&f, "src/lib.rs"), read(&f, "a.txt")), ("mine\n".into(), "committed\n".into()));
    assert_eq!(d.redo.map(|r| r.kind), Some("hardReset".to_string()));
}

#[test]
fn the_stash_is_named_by_its_commit() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    let (_, note) = done(f.op(&id, GitOp::StashPush { message: None, paths: None, staged: false }));
    assert_eq!(note, None, "nothing to put aside");
    f.write("src/lib.rs", "mine\n");
    f.write(".credentials.json", "{}");
    let (d, note) = done(f.op(&id, GitOp::StashPush { message: None, paths: None, staged: false }));
    assert_eq!(note, Some(OpNote::KeptOut { files: vec![".credentials.json".into()] }));
    assert_eq!((d.stashes, read(&f, ".credentials.json")), (1, "{}".into()), "it stayed where it is");
    let refs = read::refs(&f.rt, &f.view, &f.open(&id).unwrap()).unwrap();
    let stash = refs.stashes[0].clone();
    assert_eq!(stash.message, "WIP on main");
    done(f.op(&id, GitOp::StashRename { oid: stash.oid.clone(), message: "named".into() }));
    let refs = read::refs(&f.rt, &f.view, &f.open(&id).unwrap()).unwrap();
    assert_eq!(refs.stashes[0].message, "named");
    done(f.op(&id, GitOp::StashApply { oid: stash.oid.clone() }));
    assert_eq!(read(&f, "src/lib.rs"), "mine\n");
    f.git(&f.repo, &["checkout", "-q", "--", "src/lib.rs"]);
    done(f.op(&id, GitOp::StashBranch { oid: stash.oid.clone(), name: "from-stash".into() }));
    assert_eq!(
        (f.git(&f.repo, &["branch", "--show-current"]), read(&f, "src/lib.rs")),
        ("from-stash".into(), "mine\n".into())
    );
    let gone = failed(f.op(&id, GitOp::StashDrop { oid: stash.oid }));
    assert_eq!(gone.code, "gone");
}

#[test]
fn programs_of_a_repository_run_once_they_are_allowed() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    let log = f.tmp.path().join("ran.log");
    let to = log.display().to_string().replace('\\', "/");
    let hook = |text: &str| {
        write_program(&f.repo.join(".git/hooks/pre-commit"), &format!("#!/bin/sh\necho {text} >> '{to}'\n"));
    };
    hook("one");
    f.write("a.txt", "a\n");
    done(f.op(&id, GitOp::StageAll));
    let commit = GitOp::Commit { message: "with a hook".into(), amend: false, skip_hooks: false };
    let OpNeed::Programs { items } = need(f.op(&id, commit.clone())) else { panic!() };
    assert_eq!(items.iter().map(|i| (i.name.as_str(), i.changed)).collect::<Vec<_>>(), [("pre-commit", false)]);
    assert!(!log.exists());
    let shas: Vec<String> = items.iter().map(|i| i.sha.clone()).collect();
    let wrong = f.answer(&id, commit.clone(), OpAnswer::Programs { shas: vec!["0".repeat(64)] });
    assert_eq!(code(wrong).as_deref(), Some("invalid"));
    need(f.op(&id, commit.clone()));
    done(f.answer(&id, commit.clone(), OpAnswer::Programs { shas }));
    assert_eq!(std::fs::read_to_string(&log).unwrap(), "one\n");
    // Accepted: it runs without a question. Changed: asked again.
    f.write("b.txt", "b\n");
    done(f.op(&id, GitOp::StageAll));
    done(f.op(&id, GitOp::Commit { message: "again".into(), amend: false, skip_hooks: false }));
    hook("two");
    f.write("c.txt", "c\n");
    done(f.op(&id, GitOp::StageAll));
    let OpNeed::Programs { items } = need(f.op(&id, commit.clone())) else { panic!() };
    assert!(items[0].changed);
    // "Commit anyway" runs none of those that could refuse it.
    let anyway = GitOp::Commit { message: "anyway".into(), amend: false, skip_hooks: true };
    done(f.op(&id, anyway));
    assert_eq!(std::fs::read_to_string(&log).unwrap(), "one\none\n");
    // What the settings name is asked about too, and a read uses it once it is allowed.
    f.git(&f.repo, &["config", "filter.up.clean", "tr a-z A-Z"]);
    std::fs::write(f.repo.join(".gitattributes"), "*.up filter=up\n").unwrap();
    f.write("x.up", "x\n");
    let stage = GitOp::Stage { paths: vec!["x.up".into()] };
    let OpNeed::Programs { items } = need(f.op(&id, stage.clone())) else { panic!() };
    assert_eq!(items.iter().map(|i| i.name.as_str()).collect::<Vec<_>>(), ["filter.up.clean"]);
    let shas = items.into_iter().map(|i| i.sha).collect();
    done(f.answer(&id, stage, OpAnswer::Programs { shas }));
    assert_eq!(f.git(&f.repo, &["show", ":x.up"]), "X");
}

#[test]
fn a_trusted_projects_hooks_are_accepted_at_first_sight() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    write_program(&f.repo.join(".git/hooks/post-commit"), "#!/bin/sh\nexit 0\n");
    f.trust();
    f.write("a.txt", "a\n");
    done(f.op(&id, GitOp::StageAll));
    done(f.op(&id, GitOp::Commit { message: "trusted".into(), amend: false, skip_hooks: false }));
    write_program(&f.repo.join(".git/hooks/post-commit"), "#!/bin/sh\nexit 1\n");
    f.write("b.txt", "b\n");
    done(f.op(&id, GitOp::StageAll));
    let asked = need(f.op(&id, GitOp::Commit { message: "changed".into(), amend: false, skip_hooks: false }));
    assert!(matches!(asked, OpNeed::Programs { items } if items[0].changed), "a changed hook is asked about");
}

#[test]
fn a_failed_hook_says_which_one_and_keeps_the_output() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    f.trust();
    write_program(&f.repo.join(".git/hooks/pre-commit"), "#!/bin/sh\necho 'lint: 3 problems' >&2\nexit 1\n");
    f.write("a.txt", "a\n");
    done(f.op(&id, GitOp::StageAll));
    let failure = failed(f.op(&id, GitOp::Commit { message: "m".into(), amend: false, skip_hooks: false }));
    assert_eq!(
        (failure.code.as_str(), failure.subject.as_deref(), failure.output),
        ("hookFailed", Some("pre-commit"), true)
    );
    assert!(f.rt.git.ops().output(failure.op).unwrap().contains("lint: 3 problems"));
}

#[test]
fn a_cancelled_operation_leaves_no_lock_of_its_own() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    f.trust();
    let began = f.tmp.path().join("began");
    let mark = began.display().to_string().replace('\\', "/");
    write_program(&f.repo.join(".git/hooks/post-checkout"), &format!("#!/bin/sh\necho x > '{mark}'\nsleep 30\n"));
    let head = f.head();
    let result = std::thread::scope(|s| {
        let switched = s.spawn(|| f.op(&id, GitOp::BranchCreate { name: "slow".into(), start: None, switch: true }));
        // As long as a machine busy with other tests may need to start the hook.
        let until = std::time::Instant::now() + Duration::from_secs(60);
        while !began.exists() {
            assert!(std::time::Instant::now() < until, "the hook never began");
            std::thread::sleep(Duration::from_millis(20));
        }
        assert!((1..100).rev().any(|op| f.rt.git.ops().cancel(op)));
        switched.join().unwrap()
    });
    assert!(matches!(result, Ok(OpResult::Cancelled { .. })), "{result:?}");
    assert_eq!(f.head(), head);
    let locks: Vec<String> =
        snapshot(&f.repo.join(".git")).into_iter().map(|(n, ..)| n).filter(|n| n.ends_with(".lock")).collect();
    assert!(locks.is_empty(), "{locks:?}");
}

#[test]
fn worktrees_are_locked_forgotten_and_removed_after_their_checks() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    let (one, two) = (f.tmp.path().join("one"), f.tmp.path().join("two"));
    for (path, branch) in [(&one, "one"), (&two, "two")] {
        f.git(&f.repo, &["worktree", "add", "-q", "-b", branch, path.to_str().unwrap()]);
    }
    let path = |p: &Path| p.display().to_string();
    done(f.op(&id, GitOp::WorktreeLock { path: path(&one) }));
    assert!(f.git(&f.repo, &["worktree", "list", "--porcelain"]).contains("locked"));
    done(f.op(&id, GitOp::WorktreeUnlock { path: path(&one) }));
    std::fs::write(two.join("work.txt"), "work\n").unwrap();
    // The dialog asks with nothing ticked; Remove answers with what the user ticked in it.
    let remove = |p: &Path, ticked: &[String]| GitOp::WorktreeRemove { path: path(p), confirmed: ticked.to_vec() };
    let OpNeed::WorktreeChecks(check) = need(f.op(&id, remove(&two, &[]))) else { panic!() };
    assert!(!check.can_remove, "untracked work would be lost");
    let refused = f.answer(&id, remove(&two, &check.needs_confirm), OpAnswer::Yes);
    assert_eq!(code(refused).as_deref(), Some("worktreeNotClean"));
    assert!(two.join("work.txt").is_file());
    let OpNeed::WorktreeChecks(check) = need(f.op(&id, remove(&one, &[]))) else { panic!() };
    assert!(check.can_remove && !check.needs_confirm.is_empty(), "{check:?}");
    // An answer for another worktree is no answer to this question.
    assert_eq!(code(f.answer(&id, remove(&two, &check.needs_confirm), OpAnswer::Yes)).as_deref(), Some("invalid"));
    need(f.op(&id, remove(&one, &[])));
    // Without the ticks the removal does not go.
    assert_eq!(code(f.answer(&id, remove(&one, &[]), OpAnswer::Yes)).as_deref(), Some("confirmationNeeded"));
    assert!(one.exists());
    need(f.op(&id, remove(&one, &[])));
    done(f.answer(&id, remove(&one, &check.needs_confirm), OpAnswer::Yes));
    assert!(!one.exists());
    std::fs::remove_dir_all(&two).unwrap();
    done(f.op(&id, GitOp::WorktreeForget { path: path(&two) }));
    assert_eq!(f.git(&f.repo, &["worktree", "list"]).lines().count(), 1);
}

#[test]
fn a_lock_nobody_holds_is_removed_on_a_click_and_long_paths_are_allowed() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    let lock = f.repo.join(".git").join("index.lock");
    std::fs::write(&lock, "").unwrap();
    f.write("a.txt", "a\n");
    let held = failed(f.op(&id, GitOp::StageAll));
    assert_eq!(held.code, "indexLocked");
    assert_eq!(failed(f.op(&id, GitOp::RemoveLock)).code, "indexLocked", "too young to be left behind");
    let old = std::time::SystemTime::now() - Duration::from_secs(120);
    std::fs::File::options().write(true).open(&lock).unwrap().set_modified(old).unwrap();
    assert_eq!(failed(f.op(&id, GitOp::StageAll)).code, "lockLeft");
    done(f.op(&id, GitOp::RemoveLock));
    assert!(!lock.exists());
    done(f.op(&id, GitOp::StageAll));
    done(f.op(&id, GitOp::AllowLongPaths));
    assert!(options_of(&f, &id).long_paths);
}

#[test]
fn what_reaches_a_remote_refuses_without_one_and_changes_nothing() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    f.write("x.txt", "x\n");
    let before = snapshot(&f.repo.join(".git"));
    for (op, expected) in [
        (GitOp::Pull, "invalid"),
        (GitOp::Push, "invalid"),
        (GitOp::ForcePush, "invalid"),
        (GitOp::RemoteBranchDelete { remote: "origin".into(), name: "x".into() }, "invalid"),
        (GitOp::TagPush { remote: "origin".into(), name: "x".into() }, "invalid"),
        (GitOp::RemoteTagDelete { remote: "origin".into(), name: "x".into() }, "invalid"),
        (GitOp::Switch { to: SwitchTarget::Pr { remote: "origin".into(), number: 5 } }, "gone"),
    ] {
        assert_eq!(code(f.op(&id, op.clone())).as_deref(), Some(expected), "{op:?}");
    }

    assert_eq!(snapshot(&f.repo.join(".git")), before);
    // What is refused is refused before anything.
    assert_eq!(code(f.op(&id, GitOp::Stage { paths: vec!["../x".into()] })).as_deref(), Some("invalid"));
    assert_eq!(code(f.op("0123456789abcdef", GitOp::StageAll)).as_deref(), Some("repoUnknown"));
    assert_eq!(
        code(f.answer(&id, GitOp::StageAll, OpAnswer::Yes)).as_deref(),
        Some("invalid"),
        "no question was asked"
    );
    let roots = f.open(&id).unwrap().checkout.roots.clone();
    let held = f.rt.git.begin(&roots, &[Class::Index]).unwrap();
    assert_eq!(code(f.op(&id, GitOp::StageAll)).as_deref(), Some("gitBusy"));
    drop(held);
}

#[test]
fn remotes_are_added_and_changed_without_reaching_them() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    done(f.op(&id, GitOp::RemoteAdd { name: "origin".into(), address: "https://host.invalid/o/r.git".into() }));
    let (d, _) =
        done(f.op(&id, GitOp::RemoteAddress { name: "origin".into(), address: "git@host.invalid:o/r.git".into() }));
    assert_eq!(d.remotes.iter().map(|r| r.address.as_str()).collect::<Vec<_>>(), ["git@host.invalid:o/r.git"]);
    done(f.op(&id, GitOp::RemoteRename { from: "origin".into(), to: "up".into() }));
    let (d, _) = done(f.op(&id, GitOp::RemoteRemove { name: "up".into() }));
    assert!(d.remotes.is_empty());
    let bad = f.op(&id, GitOp::RemoteAdd { name: "x".into(), address: "ext::sh -c evil".into() });
    assert_eq!(code(bad).as_deref(), Some("invalid"));
}

#[test]
fn a_file_takes_a_commits_version_and_back() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    let first = f.head();
    f.write("src/lib.rs", "second\n");
    f.write("new.txt", "new\n");
    f.commit(&f.repo, "second");
    done(f.op(&id, GitOp::RestoreFrom { commit: first.clone(), path: "src/lib.rs".into() }));
    assert_eq!(read(&f, "src/lib.rs"), "pub fn f() {}\n");
    done(f.op(&id, GitOp::RestoreFrom { commit: first, path: "new.txt".into() }));
    assert!(!f.repo.join("new.txt").exists(), "the commit did not have it");
    done(f.op(&id, GitOp::Undo));
    done(f.op(&id, GitOp::Undo));
    assert_eq!((read(&f, "src/lib.rs"), read(&f, "new.txt")), ("second\n".into(), "new\n".into()));
}

/// A folder of several repositories, the nested one shown: a local branch far behind what it
/// follows is checked out with changes and untracked files about, and the state and the names say
/// so at once.
#[test]
fn a_nested_repository_switches_to_a_branch_behind_its_upstream() {
    let Some(f) = fixture() else { return };
    let folder = f.tmp.path().join("doctify");
    let platform = folder.join("platform");
    f.init(&platform);
    f.init(&folder.join("athena-domain"));
    let origin = f.tmp.path().join("origin.git");
    f.git(f.tmp.path(), &["clone", "-q", "--bare", platform.to_str().unwrap(), origin.to_str().unwrap()]);
    f.git(&platform, &["remote", "add", "origin", origin.to_str().unwrap()]);
    f.git(&platform, &["switch", "-q", "-c", "development"]);
    for i in 0..5 {
        std::fs::write(platform.join("dev.txt"), format!("{i}\n")).unwrap();
        f.commit(&platform, &format!("dev {i}"));
    }
    f.git(&platform, &["push", "-q", "origin", "development"]);
    f.git(&platform, &["fetch", "-q", "origin"]);
    f.git(&platform, &["branch", "-q", "--set-upstream-to=origin/development"]);
    f.git(&platform, &["reset", "-q", "--hard", "HEAD~5"]);
    f.git(&platform, &["switch", "-q", "main"]);
    std::fs::write(platform.join("src").join("lib.rs"), "changed\n").unwrap();
    std::fs::write(platform.join("notes.md"), "n\n").unwrap();

    let list = f.list_at("doctify", &folder);
    let id = named(&list, "platform").id;
    f.detail(&id);
    let before = read::refs(&f.rt, &f.view, &f.open(&id).unwrap()).unwrap();
    let development = before.locals.iter().find(|b| b.name == "development").unwrap();
    assert_eq!((development.behind, development.worktree.as_deref()), (Some(5), None));

    let (d, _) = done(f.op(&id, GitOp::Switch { to: SwitchTarget::Local { name: "development".into() } }));
    assert_eq!(d.brief.head.branch.as_deref(), Some("development"));
    assert_eq!(d.brief.behind, 5);
    assert_eq!(f.git(&platform, &["branch", "--show-current"]), "development");
    let refs = read::refs(&f.rt, &f.view, &f.open(&id).unwrap()).unwrap();
    let head = refs.tips.iter().find(|t| t.kind == crate::git::views::TipKind::Head).unwrap();
    assert_eq!(head.name, "development");
    assert!(refs.locals.iter().any(|b| b.name == "development" && b.current));
    assert_eq!(std::fs::read_to_string(platform.join("notes.md")).unwrap(), "n\n");
    assert_eq!(std::fs::read_to_string(platform.join("src").join("lib.rs")).unwrap(), "changed\n");
}

/// The project's folder is a repository on `development` too, and the nested one has its
/// `development` checked out in a worktree whose folder was deleted: git refuses, the failure names
/// that worktree (the view says its folder is gone, and offers to forget it), the project's own
/// repository stays as it was, and once the worktree is forgotten the branch is checked out.
#[test]
fn a_branch_of_a_worktree_whose_folder_is_gone_is_refused_with_why_until_it_is_forgotten() {
    let Some(f) = fixture() else { return };
    let folder = f.tmp.path().join("doctify");
    f.init(&folder);
    f.git(&folder, &["switch", "-q", "-c", "development"]);
    let platform = folder.join("platform");
    f.init(&platform);
    f.git(&platform, &["branch", "-q", "development"]);
    let gone = f.tmp.path().join("gone");
    f.git(&platform, &["worktree", "add", "-q", gone.to_str().unwrap(), "development"]);
    std::fs::remove_dir_all(&gone).unwrap();

    let list = f.list_at("doctify", &folder);
    let (root, id) = (row(&list, RepoKind::Root), named(&list, "platform").id);
    assert_eq!((root.head.as_deref(), named(&list, "platform").head.as_deref()), (Some("development"), Some("main")));
    let refs = read::refs(&f.rt, &f.view, &f.open(&id).unwrap()).unwrap();
    let development = refs.locals.iter().find(|b| b.name == "development").unwrap();
    let held = refs.worktrees.iter().find(|w| w.branch.as_deref() == Some("development")).unwrap();
    assert!(development.worktree.is_some());
    assert_eq!((held.missing, held.repo.as_deref()), (true, None), "it cannot be opened");

    let to = GitOp::Switch { to: SwitchTarget::Local { name: "development".into() } };
    let refused = failed(f.op(&id, to.clone()));
    assert_eq!(refused.code, "checkedOutElsewhere");
    let named_path = refused.subject.unwrap().replace('\\', "/").to_lowercase();
    assert_eq!(named_path, held.path.replace('\\', "/").to_lowercase());
    assert!(refused.line.contains("development"), "{}", refused.line);
    assert_eq!(f.git(&platform, &["branch", "--show-current"]), "main");
    assert_eq!(f.git(&folder, &["branch", "--show-current"]), "development", "the project's own stays");

    done(f.op(&id, GitOp::WorktreeForget { path: held.path.clone() }));
    let (d, _) = done(f.op(&id, to));
    assert_eq!(d.brief.head.branch.as_deref(), Some("development"));
    assert_eq!(f.git(&platform, &["branch", "--show-current"]), "development");
}

/// What checking out `origin/<name>` says of the local branch of that name.
fn tracking(branch: &str, switched: bool, forwarded: bool, ahead: u32, behind: u32) -> Option<OpNote> {
    let (branch, made, follows) = (branch.to_string(), false, None);
    Some(OpNote::Tracking { branch, switched, made, forwarded, ahead, behind, follows })
}

fn from_origin(name: &str) -> GitOp {
    GitOp::Switch { to: SwitchTarget::Remote { remote: "origin".into(), name: name.into() } }
}

/// `development` three commits behind `origin/development`, which it follows, and `main` checked
/// out; the commits change `src/lib.rs`. Where `development` was, and where its remote is.
fn behind_its_remote(f: &Fixture) -> (String, String) {
    let base = f.head();
    f.git(&f.repo, &["remote", "add", "origin", "https://host.example/o/r.git"]);
    f.git(&f.repo, &["switch", "-q", "-c", "development"]);
    for i in 0..3 {
        f.write("src/lib.rs", &format!("pub fn f{i}() {{}}\n"));
        f.commit(&f.repo, &format!("dev {i}"));
    }
    let tip = f.head();
    f.git(&f.repo, &["update-ref", "refs/remotes/origin/development", &tip]);
    f.git(&f.repo, &["branch", "-q", "--set-upstream-to=origin/development"]);
    f.git(&f.repo, &["switch", "-q", "main"]);
    f.git(&f.repo, &["branch", "-q", "-f", "development", &base]);
    (base, tip)
}

/// The user's double click on `origin/development` with `development` behind it: the branch goes
/// there before HEAD does, and Undo takes both back in one step. Changes in the way are asked
/// about before anything moved.
#[test]
fn a_remote_branch_is_checked_out_as_the_local_one_brought_up_to_it() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    let (base, tip) = behind_its_remote(&f);
    let at = |name: &str| f.git(&f.repo, &["rev-parse", name]);
    let branch = || f.git(&f.repo, &["branch", "--show-current"]);
    f.write("src/lib.rs", "mine\n");
    let asked = need(f.op(&id, from_origin("development")));
    assert!(matches!(&asked, OpNeed::Overwritten { files, .. } if files == &["src/lib.rs"]), "{asked:?}");
    assert_eq!((branch(), at("development")), ("main".into(), base.clone()), "nothing moved");
    f.git(&f.repo, &["restore", "src/lib.rs"]);
    f.write("notes.md", "n\n");

    let (d, note) = done(f.op(&id, from_origin("development")));
    assert_eq!(note, tracking("development", true, true, 0, 0));
    assert_eq!((branch(), at("HEAD"), d.brief.behind), ("development".into(), tip.clone(), 0));
    assert_eq!((read(&f, "src/lib.rs"), read(&f, "notes.md")), ("pub fn f2() {}\n".into(), "n\n".into()));
    let undo = d.undo.unwrap();
    assert_eq!((undo.kind.as_str(), undo.label.as_str(), d.undo_off), ("switch", "development", None));
    done(f.op(&id, GitOp::Undo));
    assert_eq!((branch(), at("development"), at("HEAD")), ("main".into(), base.clone(), base.clone()));
    assert_eq!(read(&f, "src/lib.rs"), "pub fn f() {}\n");
    done(f.op(&id, GitOp::Redo));
    assert_eq!((branch(), at("HEAD")), ("development".into(), tip.clone()));
    done(f.op(&id, GitOp::Undo));
    assert_eq!((branch(), at("development")), ("main".into(), base));
    assert_eq!(read(&f, "notes.md"), "n\n");
}

/// Checked out here it goes forward with HEAD; with commits of its own it is checked out where it
/// is and the note counts them; checked out in another worktree it is not touched; and where there
/// is none, it is made.
#[test]
fn a_local_branch_goes_forward_to_its_remote_only_where_that_loses_nothing() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    let (base, tip) = behind_its_remote(&f);
    let at = |name: &str| f.git(&f.repo, &["rev-parse", name]);
    let branch = || f.git(&f.repo, &["branch", "--show-current"]);

    f.git(&f.repo, &["switch", "-q", "development"]);
    let (d, note) = done(f.op(&id, from_origin("development")));
    assert_eq!(note, tracking("development", false, true, 0, 0));
    assert_eq!((at("HEAD"), d.undo.map(|u| u.kind)), (tip.clone(), Some("merge".to_string())));
    done(f.op(&id, GitOp::Undo));
    assert_eq!((branch(), at("HEAD")), ("development".into(), base.clone()));

    // A commit of its own: checked out, never moved.
    f.write("own.txt", "own\n");
    let own = f.commit(&f.repo, "own");
    f.git(&f.repo, &["switch", "-q", "main"]);
    let (_, note) = done(f.op(&id, from_origin("development")));
    assert_eq!(note, tracking("development", true, false, 1, 3));
    assert_eq!((branch(), at("HEAD")), ("development".into(), own.clone()));
    let (_, note) = done(f.op(&id, from_origin("development")));
    assert_eq!(note, tracking("development", false, false, 1, 3), "here it stays as well");
    assert_eq!(at("HEAD"), own);

    // In another worktree: git refuses, and the branch stays where it is.
    f.git(&f.repo, &["switch", "-q", "main"]);
    f.git(&f.repo, &["branch", "-q", "-f", "development", &base]);
    let wt = f.tmp.path().join("dev-wt");
    f.git(&f.repo, &["worktree", "add", "-q", wt.to_str().unwrap(), "development"]);
    assert_eq!(failed(f.op(&id, from_origin("development"))).code, "checkedOutElsewhere");
    assert_eq!((branch(), at("development")), ("main".into(), base));
    f.git(&f.repo, &["worktree", "remove", wt.to_str().unwrap()]);

    // None of that name: it is made, following the remote branch.
    f.git(&f.repo, &["update-ref", "refs/remotes/origin/topic", &tip]);
    let (_, note) = done(f.op(&id, from_origin("topic")));
    let made = OpNote::Tracking {
        branch: "topic".into(),
        switched: true,
        made: true,
        forwarded: false,
        ahead: 0,
        behind: 0,
        follows: None,
    };
    assert_eq!(note, Some(made));
    assert_eq!((branch(), at("HEAD")), ("topic".into(), tip));
    assert_eq!(f.git(&f.repo, &["config", "branch.topic.merge"]), "refs/heads/topic");
}

/// A hook that fails once HEAD is on the branch the switch took forward (Git LFS's, without
/// git-lfs): the failure is told, as any switch's is, and Undo takes the branch back with HEAD.
#[test]
fn a_hook_that_fails_after_the_checkout_is_told_and_undo_takes_the_branch_back() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    let (base, tip) = behind_its_remote(&f);
    let at = |name: &str| f.git(&f.repo, &["rev-parse", name]);
    let branch = || f.git(&f.repo, &["branch", "--show-current"]);
    f.trust();
    let hook = f.repo.join(".git/hooks/post-checkout");
    let lfs = "This repository is configured for Git LFS but 'git-lfs' was not found on your path.";
    write_program(&hook, &format!("#!/bin/sh\necho \"{lfs}\" >&2\nexit 2\n"));
    assert_eq!(failed(f.op(&id, from_origin("development"))).code, "lfsMissing");
    assert_eq!((branch(), at("development")), ("development".into(), tip));
    std::fs::remove_file(&hook).unwrap();
    let (d, _) = done(f.op(&id, GitOp::Undo));
    assert_eq!((branch(), at("development")), ("main".into(), base));
    assert_eq!(d.redo.map(|r| r.kind).as_deref(), Some("switch"));
}

/// Checked out here, the branch goes forward from where it was read only: a commit made on it
/// meanwhile (an agent's, in the same folder) stays on it, and nothing moves.
#[test]
fn a_branch_checked_out_here_that_moved_meanwhile_is_not_taken_forward() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    behind_its_remote(&f);
    // The remote branch adds a file; a new file of that name is in the way.
    f.git(&f.repo, &["switch", "-q", "--detach", "origin/development"]);
    f.write("added.txt", "theirs\n");
    let tip = f.commit(&f.repo, "added");
    f.git(&f.repo, &["update-ref", "refs/remotes/origin/development", &tip]);
    f.git(&f.repo, &["switch", "-q", "development"]);
    f.write("added.txt", "mine\n");
    let op = from_origin("development");
    let asked = need(f.op(&id, op.clone()));
    assert!(matches!(&asked, OpNeed::Overwritten { untracked, .. } if untracked == &["added.txt"]), "{asked:?}");
    // While the changes are put aside, a commit lands on the branch.
    f.runs.hold_command(Some("stash"));
    let before = f.runs.held();
    let result = std::thread::scope(|s| {
        let carried = s.spawn(|| f.answer(&id, op.clone(), OpAnswer::Carry));
        let until = std::time::Instant::now() + Duration::from_secs(30);
        while f.runs.held() == before {
            assert!(std::time::Instant::now() < until, "the stash never began");
            std::thread::sleep(Duration::from_millis(5));
        }
        std::fs::remove_file(f.repo.join("added.txt")).unwrap();
        f.git(&f.repo, &["commit", "-q", "--allow-empty", "-m", "meanwhile"]);
        f.runs.hold_command(None);
        carried.join().unwrap()
    });
    let failure = failed(result);
    assert_eq!(
        (failure.code.as_str(), failure.line.as_str()),
        ("failed", "development moved meanwhile; nothing changed")
    );
    let subject = f.git(&f.repo, &["log", "-1", "--format=%s", "refs/heads/development"]);
    assert_eq!((f.git(&f.repo, &["branch", "--show-current"]), subject), ("development".into(), "meanwhile".into()));
}

/// Fast-forward of the branch checked out here goes forward from where it was read only: a commit
/// made on it meanwhile (an agent's, in the same folder) stays on it, and nothing moves.
#[test]
fn a_fast_forward_of_the_branch_here_that_moved_meanwhile_is_not_taken() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    behind_its_remote(&f);
    f.git(&f.repo, &["switch", "-q", "development"]);
    // A change of the file the remote's commits change is in the way of the move.
    f.write("src/lib.rs", "mine\n");
    let op = GitOp::BranchForward { name: "development".into() };
    let asked = need(f.op(&id, op.clone()));
    assert!(matches!(&asked, OpNeed::Overwritten { files, .. } if files == &["src/lib.rs"]), "{asked:?}");
    // While the changes are put aside, a commit lands on the branch.
    f.runs.hold_command(Some("stash"));
    let before = f.runs.held();
    let result = std::thread::scope(|s| {
        let carried = s.spawn(|| f.answer(&id, op.clone(), OpAnswer::Carry));
        let until = std::time::Instant::now() + Duration::from_secs(30);
        while f.runs.held() == before {
            assert!(std::time::Instant::now() < until, "the stash never began");
            std::thread::sleep(Duration::from_millis(5));
        }
        f.git(&f.repo, &["commit", "-q", "--allow-empty", "-m", "meanwhile"]);
        f.runs.hold_command(None);
        carried.join().unwrap()
    });
    let failure = failed(result);
    assert_eq!(
        (failure.code.as_str(), failure.line.as_str()),
        ("failed", "development moved meanwhile; nothing changed")
    );
    let subject = f.git(&f.repo, &["log", "-1", "--format=%s", "refs/heads/development"]);
    assert_eq!((f.git(&f.repo, &["branch", "--show-current"]), subject), ("development".into(), "meanwhile".into()));
}

/// A file that holds an AI sign-in stays out of the stash of the changes in the way: that is told,
/// over what became of the branch.
#[test]
fn what_stays_out_of_the_stash_is_told_over_what_became_of_the_branch() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    let (_, tip) = behind_its_remote(&f);
    f.write("src/lib.rs", "mine\n");
    f.write(".credentials.json", "{}");
    let op = from_origin("development");
    let asked = need(f.op(&id, op.clone()));
    assert!(matches!(&asked, OpNeed::Overwritten { files, .. } if files == &["src/lib.rs"]), "{asked:?}");
    let (_, note) = done(f.answer(&id, op, OpAnswer::Stash));
    assert_eq!(note, Some(OpNote::KeptOut { files: vec![".credentials.json".into()] }));
    assert_eq!((f.head(), read(&f, ".credentials.json")), (tip, "{}".into()));
}
