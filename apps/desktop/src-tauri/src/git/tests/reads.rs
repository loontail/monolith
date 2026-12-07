//! What the views read: a checkout's state, refs, history, diffs.

use std::time::{Duration, Instant};

use monolith_core::{HostKind, Timestamp};
use monolith_store::CommitOrder;

use super::*;
use crate::git::state::set_options;
use crate::git::views::{
    BlameView, BlobSide, ChangeEntry, ChangeGroup, CommitView, ConflictKind, DiffLineKind, DiffSource, DiffWhat,
    FileDiff, GraphChunk, GraphEnd, HeadKind, InProgress, LineSpan, MergePiece, RefsView, SideNames, TipKind, UndoOff,
};

impl Fixture {
    fn refs(&self, id: &str) -> RefsView {
        read::refs(&self.rt, &self.view, &self.open(id).unwrap()).unwrap()
    }

    fn graph(&self, id: &str, tips: &[String], skip: u32, limit: u32) -> (Vec<GraphChunk>, GraphEnd) {
        self.page(id, tips, skip, limit, None)
    }

    /// A read in the order `ordered` asks for, the core's choice without it.
    fn page(
        &self,
        id: &str,
        tips: &[String],
        skip: u32,
        limit: u32,
        ordered: Option<bool>,
    ) -> (Vec<GraphChunk>, GraphEnd) {
        let mut chunks = Vec::new();
        let end = read::graph(&self.rt, &self.open(id).unwrap(), tips, skip, limit, ordered, &mut |c| {
            chunks.push(c);
            true
        })
        .unwrap();
        (chunks, end)
    }

    fn view_of(&self, id: &str, commit: &str) -> CommitView {
        read::commit_view(&self.open(id).unwrap(), commit).unwrap()
    }

    fn diff(&self, id: &str, source: &DiffSource) -> FileDiff {
        read::file_diff(&self.rt, &self.view, id, source, None).unwrap()
    }

    /// A bare repository as `origin`, with `main` pushed and followed.
    fn with_remote(&self) -> std::path::PathBuf {
        let bare = self.tmp.path().join("remote.git");
        self.git(self.tmp.path(), &["init", "-q", "--bare", "-b", "main", bare.to_str().unwrap()]);
        self.git(&self.repo, &["remote", "add", "origin", bare.to_str().unwrap()]);
        self.git(&self.repo, &["push", "-q", "-u", "origin", "main"]);
        bare
    }
}

fn entry<'a>(d: &'a RepoDetail, path: &str, group: ChangeGroup) -> &'a ChangeEntry {
    d.files.iter().find(|c| c.path == path && c.group == group).unwrap_or_else(|| panic!("no {path}: {:?}", d.files))
}

fn texts(d: &FileDiff, kind: DiffLineKind) -> Vec<&str> {
    d.hunks.iter().flat_map(|h| &h.lines).filter(|l| l.kind == kind).map(|l| l.text.as_str()).collect()
}

#[test]
fn a_checkouts_changes_come_by_side_with_their_lines() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    f.write("both.txt", "a\nb\n");
    f.write("gone.txt", "x\n");
    f.write("old name.txt", "one\ntwo\nthree\nfour\n");
    f.write("pic.bin", "\0\u{1}");
    f.commit(&f.repo, "files\n\nwith a body");
    f.write("both.txt", "a\nB\n");
    f.git(&f.repo, &["add", "both.txt"]);
    f.write("both.txt", "a\nB\nc\n");
    std::fs::remove_file(f.repo.join("gone.txt")).unwrap();
    f.git(&f.repo, &["mv", "old name.txt", "new name.txt"]);
    f.write("pic.bin", "\0\u{2}");
    f.write("fresh/a.txt", "1\n2\n3");
    let d = f.detail(&id);
    let lines = |path: &str, group: ChangeGroup| {
        let c = entry(&d, path, group);
        (c.letter.clone(), c.added, c.removed)
    };
    assert_eq!(lines("both.txt", ChangeGroup::Staged), ("M".into(), Some(1), Some(1)));
    assert_eq!(lines("both.txt", ChangeGroup::Unstaged), ("M".into(), Some(1), Some(0)));
    assert_eq!(lines("gone.txt", ChangeGroup::Unstaged), ("D".into(), Some(0), Some(1)));
    assert_eq!(lines("new name.txt", ChangeGroup::Staged).0, "R");
    assert_eq!(entry(&d, "new name.txt", ChangeGroup::Staged).from.as_deref(), Some("old name.txt"));
    let pic = entry(&d, "pic.bin", ChangeGroup::Unstaged);
    assert!(pic.binary && pic.added.is_none());
    let fresh = entry(&d, "fresh/a.txt", ChangeGroup::Unstaged);
    assert_eq!((fresh.letter.as_str(), fresh.untracked, fresh.added), ("A", true, Some(3)));
    assert_eq!((d.total, d.truncated), (6, false));
    assert!(d.brief.changed && !d.brief.conflicts && !d.brief.upstream && !d.brief.remotes);
    assert_eq!(d.head_message.as_deref(), Some("files\n\nwith a body"));
    // The commit made in the user's terminal is what Undo would take back.
    assert_eq!(
        (d.undo.clone().map(|u| (u.kind, u.label)), d.undo_off, d.redo_off, d.push.clone(), d.upstream.clone()),
        (Some(("commit".to_string(), "files".to_string())), None, Some(UndoOff::Nothing), None, None)
    );
    // Less for the other levels.
    let files = f.detail_at(&id, RepoLevel::Files).unwrap();
    assert_eq!(files.files.len(), 6);
    assert!(files.files.iter().all(|c| c.added.is_none()) && files.head_message.is_none());
    let brief = f.detail_at(&id, RepoLevel::Brief).unwrap();
    assert!(brief.files.is_empty() && brief.brief.changed && brief.head_message.is_none());
    assert!(f.runs.of(|| f.detail_at(&id, RepoLevel::Brief).unwrap()) == 1, "one status");
}

#[test]
fn head_is_a_branch_a_tag_a_hash_or_nothing_yet() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    let head = |f: &Fixture| f.detail(&id).brief.head;
    assert_eq!((head(&f).kind, head(&f).label.as_str()), (HeadKind::Branch, "main"));
    let oid = f.head();
    f.git(&f.repo, &["switch", "-q", "--detach"]);
    let h = head(&f);
    assert_eq!(
        (h.kind, h.label.as_str(), h.branch, h.oid.as_deref()),
        (HeadKind::Detached, &oid[..7], None, Some(oid.as_str()))
    );
    f.git(&f.repo, &["tag", "v1.0"]);
    assert_eq!(head(&f).label, "v1.0", "the shown checkout asks again");
    let tips = f.refs(&id).tips;
    assert_eq!((tips[0].kind, tips[0].name.as_str(), tips[0].full.as_str()), (TipKind::Head, "v1.0", "HEAD"));
    let fresh = f.tmp.path().join("fresh");
    std::fs::create_dir_all(&fresh).unwrap();
    f.git(&fresh, &["init", "-q", "-b", "trunk"]);
    let unborn = row(&f.list_at("fresh", &fresh), RepoKind::Root).id;
    let d = f.detail(&unborn);
    assert_eq!(
        (d.brief.head.kind, d.brief.head.label.as_str(), d.brief.head.oid.clone()),
        (HeadKind::Unborn, "trunk", None)
    );
    assert!(d.push.is_none() && !d.pushed_head && d.head_message.is_none());
    let refs = f.refs(&unborn);
    assert!(refs.tips.is_empty() && refs.locals.is_empty());
    assert_eq!(f.graph(&unborn, &[], 0, 10).1.total, 0);
}

#[test]
fn where_push_goes_and_what_is_there_already() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    assert!(f.detail(&id).push.is_none(), "no remote");
    let bare = f.with_remote();
    let d = f.detail(&id);
    let up = d.upstream.unwrap();
    assert_eq!(
        (up.name.as_str(), up.remote.as_str(), up.branch.as_str(), up.gone),
        ("origin/main", "origin", "main", false)
    );
    let push = d.push.unwrap();
    assert_eq!((push.name.as_str(), push.ahead, push.rewritten, push.new), ("origin/main", 0, false, false));
    assert!(d.pushed_head && d.brief.upstream && d.brief.remotes);
    assert_eq!(d.remotes[0].kind, None, "a folder has no kind");
    assert_eq!(d.remotes[0].host, None);

    // Ahead.
    f.write("a.txt", "a\n");
    let first = f.commit(&f.repo, "ahead");
    let d = f.detail(&id);
    assert_eq!((d.brief.ahead, d.push.as_ref().unwrap().ahead, d.pushed_head), (1, 1, false));
    // Behind: somebody else pushed.
    let other = f.tmp.path().join("other");
    f.git(f.tmp.path(), &["clone", "-q", bare.to_str().unwrap(), other.to_str().unwrap()]);
    std::fs::write(other.join("b.txt"), "b\n").unwrap();
    f.commit(&other, "theirs");
    f.git(&other, &["push", "-q"]);
    assert!(f.detail(&id).fetched_at.is_none());
    f.git(&f.repo, &["fetch", "-q"]);
    let d = f.detail(&id);
    assert_eq!((d.brief.ahead, d.brief.behind, d.push.as_ref().unwrap().rewritten), (1, 1, false));
    assert!(d.fetched_at.is_some_and(|t| t > Timestamp(1_700_000_000_000)));
    f.git(&f.repo, &["pull", "-q", "--rebase"]);
    f.git(&f.repo, &["push", "-q"]);
    assert!(!f.detail(&id).push.unwrap().rewritten);
    // Rewritten: a pushed commit was amended.
    f.git(&f.repo, &["commit", "-q", "--amend", "-m", "other words"]);
    let d = f.detail(&id);
    let push = d.push.unwrap();
    assert!(push.rewritten && push.ahead == 1 && !d.pushed_head, "{push:?}");
    let _ = first;

    // A branch the remote does not have.
    f.git(&f.repo, &["switch", "-q", "-c", "topic"]);
    let d = f.detail(&id);
    let push = d.push.unwrap();
    assert_eq!((push.name.as_str(), push.new, push.ahead), ("origin/topic", true, 0));
    assert!(d.upstream.is_none() && !d.brief.upstream);
    // One that follows a branch of another name; then the user chose where it goes.
    f.git(&f.repo, &["branch", "-q", "--set-upstream-to=origin/main"]);
    let d = f.detail(&id);
    assert_eq!((d.push.unwrap().name.as_str(), d.upstream.unwrap().name.as_str()), ("origin/main", "origin/main"));
    set_options(&f.rt, &f.open(&id).unwrap().checkout.roots, |o| {
        o.push_to.insert("topic".into(), "origin/topic".into());
    });
    assert!(f.detail(&id).push.unwrap().new);
    f.git(&f.repo, &["push", "-q", "origin", "topic"]);
    f.write("t.txt", "t\n");
    f.commit(&f.repo, "more");
    let push = f.detail(&id).push.unwrap();
    assert_eq!((push.name.as_str(), push.new, push.ahead), ("origin/topic", false, 1));
    // The upstream was deleted.
    f.git(&f.repo, &["switch", "-q", "main"]);
    f.git(&f.repo, &["update-ref", "-d", "refs/remotes/origin/main"]);
    let d = f.detail(&id);
    assert!(d.upstream.unwrap().gone && d.push.unwrap().new);
    // Several remotes: nothing is chosen for the user.
    f.git(&f.repo, &["remote", "add", "fork", "https://github.com/o/r.git"]);
    f.git(&f.repo, &["switch", "-q", "-c", "lone"]);
    let d = f.detail(&id);
    assert!(d.push.is_none());
    let fork = d.remotes.iter().find(|r| r.name == "fork").unwrap();
    assert_eq!((fork.kind, fork.web.as_deref()), (Some(HostKind::Github), Some("https://github.com/o/r")));
    f.git(&f.repo, &["config", "remote.pushDefault", "fork"]);
    assert_eq!(f.detail(&id).push.unwrap().name, "fork/lone");
}

#[test]
fn what_is_unfinished_and_the_message_that_waits() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    f.write("f.txt", "a\nb\nc\n");
    f.commit(&f.repo, "base");
    f.git(&f.repo, &["switch", "-q", "-c", "side"]);
    f.write("f.txt", "a\nSIDE\nc\n");
    f.commit(&f.repo, "side change");
    f.git(&f.repo, &["switch", "-q", "main"]);
    f.write("f.txt", "a\nMAIN\nc\n");
    f.commit(&f.repo, "main change");
    assert!(f.detail(&id).op.is_none());
    assert!(!f.git_try(&f.repo, &["merge", "side"]));
    let d = f.detail(&id);
    assert_eq!(d.op, Some(InProgress::Merge { from: "side".into(), squash: false }));
    assert_eq!(d.pending_message.as_deref(), Some("Merge branch 'side'"));
    let c = entry(&d, "f.txt", ChangeGroup::Conflict);
    assert_eq!((c.letter.as_str(), c.conflict), ("!", Some(ConflictKind::BothChanged)));
    assert!(d.brief.conflicts);
    assert_eq!(d.marked, ["f.txt"]);
    assert_eq!(d.sides, Some(SideNames { current: "main".into(), incoming: "side".into() }));

    let v = read::conflict(&f.rt, &f.view, &id, "f.txt").unwrap();
    assert_eq!(
        (v.kind, v.current.label.as_str(), v.incoming.label.as_str()),
        (ConflictKind::BothChanged, "main", "side")
    );
    assert!(v.markers && v.base.is_some() && v.current.exists && !v.incoming.binary);
    // The merge tool's sides and pieces: what merged, the one conflict, as A and B have it.
    let m = v.merge.clone().expect("text on both sides");
    assert_eq!((m.current.as_str(), m.incoming.as_str(), m.rebuilt), ("a\nMAIN\nc\n", "a\nSIDE\nc\n", false));
    let one = LineSpan { from: 1, to: 2 };
    assert_eq!(
        m.pieces,
        [
            MergePiece::Clean { text: "a\n".into() },
            MergePiece::Conflict { current: one, incoming: one },
            MergePiece::Clean { text: "c\n".into() },
        ]
    );
    assert!(!v.too_large);
    assert_eq!(v.encoding.as_ref().map(|e| (e.encoding.as_str(), e.bom)), Some(("UTF-8", false)));
    assert!(v.version.is_some_and(|v| v.sha256.is_some()));
    let d = f.diff(&id, &DiffSource::Conflict { path: "f.txt".into() });
    assert!(texts(&d, DiffLineKind::Add).contains(&"SIDE"));
    // Resolved by hand: the markers are gone, the conflict is still the index's.
    f.write("f.txt", "a\nBOTH\nc\n");
    let v = read::conflict(&f.rt, &f.view, &id, "f.txt").unwrap();
    let all = [MergePiece::Clean { text: "a\nBOTH\nc\n".into() }];
    assert!(!v.markers && v.merge.is_some_and(|m| m.pieces == all));
    assert!(f.detail(&id).marked.is_empty(), "Mark resolved is offered");
    f.git(&f.repo, &["add", "f.txt"]);
    assert_eq!(code(read::conflict(&f.rt, &f.view, &id, "f.txt")).as_deref(), Some("gone"));
    f.git(&f.repo, &["merge", "--abort"]);

    // A rebase names both sides the other way round.
    assert!(!f.git_try(&f.repo, &["rebase", "-q", "side"]));
    let d = f.detail(&id);
    let Some(InProgress::Rebase { branch, onto, conflicts, .. }) = &d.op else { panic!("{:?}", d.op) };
    assert_eq!((branch.as_str(), onto.as_str(), *conflicts), ("main", "side", true));
    let v = read::conflict(&f.rt, &f.view, &id, "f.txt").unwrap();
    let stopped = f.git(&f.repo, &["rev-parse", "--short=7", "REBASE_HEAD"]);
    assert_eq!((v.current.label.as_str(), v.incoming.label.as_str()), ("side", stopped.trim()));
    assert_eq!(d.sides, Some(SideNames { current: "side".into(), incoming: stopped.trim().into() }));
    f.git(&f.repo, &["rebase", "--abort"]);

    // The user's template, unless it is in a place the guard denies.
    let template = f.tmp.path().join("template.txt");
    std::fs::write(&template, "# a comment\nTicket: \n").unwrap();
    f.git(&f.repo, &["config", "commit.template", template.to_str().unwrap()]);
    assert_eq!(f.detail(&id).pending_message.as_deref(), Some("Ticket:"));
    let secret = f.refused("x");
    std::fs::create_dir_all(&secret).unwrap();
    std::fs::write(secret.join("t.txt"), "secret\n").unwrap();
    f.git(&f.repo, &["config", "commit.template", secret.join("t.txt").to_str().unwrap()]);
    assert_eq!(f.detail(&id).pending_message, None);
    f.git(&f.repo, &["config", "commit.template", f.repo.join(".credentials.json").to_str().unwrap()]);
    f.write(".credentials.json", "{\"secret\":1}");
    assert_eq!(f.detail(&id).pending_message, None);
}

#[test]
fn a_submodules_own_work_is_shown_and_is_no_change_to_commit() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    let lib = f.tmp.path().join("lib");
    f.init(&lib);
    f.git(
        &f.repo,
        &["-c", "protocol.file.allow=always", "submodule", "add", "-q", lib.to_str().unwrap(), "vendor/lib"],
    );
    f.commit(&f.repo, "submodule");
    let sub = f.repo.join("vendor").join("lib");
    assert!(f.detail(&id).files.is_empty());
    std::fs::write(sub.join("src").join("lib.rs"), "changed\n").unwrap();
    let d = f.detail(&id);
    let row = entry(&d, "vendor/lib", ChangeGroup::Unstaged);
    let state = row.submodule.clone().unwrap();
    assert!(state.dirty && state.from == state.to && state.from.is_some(), "{state:?}");
    assert_eq!((d.total, d.brief.changed, row.added), (1, false, None));
    let shown = f.diff(&id, &DiffSource::Unstaged { path: "vendor/lib".into(), from: None });
    assert_eq!((shown.what, shown.submodule), (DiffWhat::Submodule, Some(state)));
    assert!(!f.detail_at(&id, RepoLevel::Brief).unwrap().brief.changed);
    assert!(f.detail_at(&id, RepoLevel::Files).unwrap().files.is_empty());
    // At another commit it can be staged.
    f.commit(&sub, "moved on");
    let d = f.detail(&id);
    let state = entry(&d, "vendor/lib", ChangeGroup::Unstaged).submodule.clone().unwrap();
    assert!(!state.dirty && state.from != state.to && state.to == Some(f.git(&sub, &["rev-parse", "HEAD"])));
    assert!(d.brief.changed && f.detail_at(&id, RepoLevel::Brief).unwrap().brief.changed);
}

#[test]
fn a_folder_that_holds_only_a_listed_repository_is_no_change() {
    let Some(f) = fixture() else { return };
    f.init(&f.repo.join("libs").join("a"));
    let id = f.root_id();
    for level in [RepoLevel::Brief, RepoLevel::Files, RepoLevel::Full] {
        let d = f.detail_at(&id, level).unwrap();
        assert!(!d.brief.changed && d.total == 0, "{level:?}: {:?}", d.files);
    }
    f.write("libs/notes.txt", "x\n");
    assert!(f.detail_at(&id, RepoLevel::Brief).unwrap().brief.changed);
}

#[test]
fn a_commit_names_its_co_authors() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    let message = "Pair\n\nCo-authored-by: Ann Bee <ann@x.invalid>\nco-authored-by: Cy <cy@x.invalid>\n";
    f.git(&f.repo, &["commit", "-q", "--allow-empty", "-m", message]);
    let v = f.view_of(&id, &f.head());
    let named: Vec<(&str, &str)> = v.co_authors.iter().map(|a| (a.name.as_str(), a.email.as_str())).collect();
    assert_eq!(named, [("Ann Bee", "ann@x.invalid"), ("Cy", "cy@x.invalid")]);
    assert!(v.body.contains("Co-authored-by: Ann Bee"), "the message shows them still");
    let first = f.git(&f.repo, &["rev-parse", "HEAD~1"]);
    assert!(f.view_of(&id, &first).co_authors.is_empty());
}

#[test]
fn a_message_too_long_to_edit_is_not_handed_out() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    let message = f.tmp.path().join("message.txt");
    std::fs::write(&message, format!("subject\n\n{}\n", "long ".repeat(100_000))).unwrap();
    f.git(&f.repo, &["commit", "-q", "--allow-empty", "-F", message.to_str().unwrap()]);
    let d = f.detail(&id);
    assert_eq!((d.head_message, d.brief.head.label.as_str()), (None, "main"));
    let v = f.view_of(&id, &f.head());
    assert_eq!((v.subject.as_str(), v.body.chars().count()), ("subject", 64 << 10));
    std::fs::write(&message, "y".repeat(200_000)).unwrap();
    f.git(&f.repo, &["commit", "-q", "--allow-empty", "-F", message.to_str().unwrap()]);
    let v = f.view_of(&id, &f.head());
    assert_eq!((v.subject.chars().count(), v.body.as_str()), (400, ""));
}

#[test]
fn files_past_the_cut_are_counted() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    std::fs::create_dir_all(f.repo.join("many")).unwrap();
    for n in 0..read::MAX_FILES + 3 {
        std::fs::write(f.repo.join("many").join(format!("{n}.txt")), "").unwrap();
    }
    let d = f.detail(&id);
    assert_eq!((d.files.len(), d.total as usize, d.truncated), (read::MAX_FILES, read::MAX_FILES + 3, true));
}

#[test]
fn refs_come_with_worktrees_and_stashes() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    f.with_remote();
    let first = f.head();
    f.git(&f.repo, &["tag", "v0.9"]);
    f.git(&f.repo, &["tag", "-a", "-m", "one", "v0.10"]);
    f.git(&f.repo, &["branch", "topic"]);
    f.git(&f.repo, &["branch", "old"]);
    for to in ["old", "topic", "main"] {
        f.git(&f.repo, &["switch", "-q", to]);
    }
    f.git(&f.repo, &["branch", "-D", "old"]);
    let ext = f.tmp.path().join("ext");
    f.git(&f.repo, &["worktree", "add", "-q", "-b", "side", ext.to_str().unwrap()]);
    let gone = f.tmp.path().join("gone");
    f.git(&f.repo, &["worktree", "add", "-q", "--detach", gone.to_str().unwrap()]);
    std::fs::remove_dir_all(&gone).unwrap();
    f.git(&f.repo, &["remote", "add", "empty", "https://h.example/x"]);
    f.write("a.txt", "a\n");
    f.commit(&f.repo, "second");
    f.write("a.txt", "b\n");
    f.git(&f.repo, &["stash", "push", "-q", "-m", "half done"]);

    let r = f.refs(&id);
    let local = |name: &str| r.locals.iter().find(|b| b.name == name).unwrap();
    assert_eq!(r.locals[0].name, "main");
    assert!(local("main").current && local("main").ahead == Some(1) && local("main").behind == Some(0));
    assert_eq!(local("main").worktree, None, "checked out here");
    assert!(local("side").worktree.as_deref().is_some_and(|w| w.ends_with("ext")));
    assert_eq!(local("topic").upstream, None);
    let names: Vec<(&str, usize)> = r.remotes.iter().map(|g| (g.name.as_str(), g.branches.len())).collect();
    assert_eq!(names, [("origin", 1), ("empty", 0)], "a remote nothing was fetched from yet");
    assert_eq!(r.remotes[0].branches[0].full, "refs/remotes/origin/main");
    let mut tags: Vec<(&str, bool, &str)> =
        r.tags.iter().map(|t| (t.name.as_str(), t.annotated, t.oid.as_str())).collect();
    tags.sort();
    assert_eq!(tags, [("v0.10", true, first.as_str()), ("v0.9", false, first.as_str())]);
    assert_eq!(r.default_branch.as_deref(), Some("main"));
    assert_eq!(r.recent, ["main", "topic"], "checked out last, of the branches still here");
    let kinds: Vec<(TipKind, &str)> = r.tips.iter().map(|t| (t.kind, t.name.as_str())).collect();
    assert_eq!(kinds[0], (TipKind::Head, "main"));
    assert!(kinds.contains(&(TipKind::Worktree, "side")) && kinds.contains(&(TipKind::Local, "topic")));
    assert!(kinds.contains(&(TipKind::Remote, "origin/main")) && kinds.contains(&(TipKind::Tag, "v0.9")));

    let worktree = |name: &str| r.worktrees.iter().find(|w| w.name == name).unwrap();
    assert!(worktree("proj").main && worktree("proj").shown);
    assert_eq!(worktree("proj").repo.as_deref(), Some(id.as_str()));
    assert!(worktree("gone").missing && worktree("gone").repo.is_none() && worktree("gone").branch.is_none());
    // A worktree nobody listed yet can be shown at once.
    let shown = worktree("ext").repo.clone().unwrap();
    assert_eq!(f.detail(&shown).brief.head.label, "side");
    let of_it = f.refs(&shown);
    assert!(of_it.worktrees.iter().any(|w| w.name == "proj" && w.main && !w.shown && w.repo.as_ref() == Some(&id)));
    assert!(of_it.locals.iter().find(|b| b.name == "main").unwrap().worktree.is_some());
    assert_eq!(named(&f.list(), "ext").id, shown, "the list gives it the same id");

    let stash = &r.stashes[0];
    assert_eq!((stash.index, stash.message.as_str(), stash.branch.as_deref()), (0, "half done", Some("main")));
    let v = f.view_of(&id, &stash.oid);
    assert_eq!(v.files.iter().map(|c| c.path.as_str()).collect::<Vec<_>>(), ["a.txt"]);
    let d = f.diff(&id, &DiffSource::Stash { oid: stash.oid.clone(), path: "a.txt".into(), from: None });
    assert_eq!(texts(&d, DiffLineKind::Add), ["b"]);
    assert_eq!(f.detail(&id).stashes, 1);
}

#[test]
fn the_graph_is_streamed_in_pages() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    for n in 0..25 {
        f.git(
            &f.repo,
            &["-c", &format!("user.name=P{}", n % 3), "commit", "-q", "--allow-empty", "-m", &format!("commit {n}")],
        );
    }
    let tips = vec![f.head()];
    let (chunks, end) = f.graph(&id, &tips, 0, 10);
    assert_eq!((end.total, end.more, end.ordered, chunks.len(), chunks[0].ordered), (10, true, true, 1, true));
    assert_eq!(chunks[0].rows[0].subject, "commit 24");
    let who = |at: u32| chunks[0].authors[at as usize].name.as_str();
    assert_eq!(who(chunks[0].rows[0].author), "P0");
    assert_eq!(chunks[0].authors.len(), 3);
    assert_eq!(chunks[0].rows[0].parents, [chunks[0].rows[1].id.clone()]);
    let (chunks, end) = f.graph(&id, &tips, 10, 100);
    assert_eq!((end.total, end.more), (16, false), "with the first commit");
    assert_eq!(chunks[0].rows[0].subject, "commit 14");
    // A tip that is gone is passed over; no tips, nothing.
    let gone = vec!["1".repeat(40), f.head()];
    assert_eq!(f.graph(&id, &gone, 0, 100).1.total, 26);
    assert_eq!(f.graph(&id, &[], 0, 100).1.total, 0);
    // Ordering took too long: for a while a read from the top comes as git finds the commits, and
    // each of its chunks says so.
    let o = f.open(&id).unwrap();
    crate::git::lock(&o.entry.kept).plain.tried(Instant::now(), true);
    let (chunks, end) = f.graph(&id, &tips, 0, 10);
    assert!(!end.ordered && chunks.iter().all(|c| !c.ordered));
    assert_eq!(options_of(&f, &id).order, None, "a small history was slow this once");
    // It may be ordered again from the top, while a page goes on in the order of its rows.
    crate::git::lock(&o.entry.kept).plain.tried(Instant::now(), false);
    let (chunks, end) = f.page(&id, &tips, 10, 10, Some(false));
    assert!(!end.ordered && chunks.iter().all(|c| !c.ordered));
    assert!(f.graph(&id, &tips, 0, 10).1.ordered && f.page(&id, &tips, 10, 10, Some(true)).1.ordered);
    // A huge one is remembered as such; the ordered rows read before go on ordered.
    set_options(&f.rt, &o.checkout.roots, |o| o.order = Some(CommitOrder::Plain));
    assert!(!f.graph(&id, &tips, 0, 100).1.ordered);
    let (chunks, end) = f.page(&id, &tips, 10, 10, Some(true));
    assert!(end.ordered && chunks.iter().all(|c| c.ordered));
    assert_eq!(options_of(&f, &id).order, Some(CommitOrder::Plain));
}

#[test]
fn a_new_stream_ends_the_older_one_and_a_gone_view_its_own() {
    let Some(f) = fixture() else { return };
    let big = f.repo.join("big");
    f.fast_import(&big, 6_000);
    let id = named(&f.list(), "big").id;
    let tips = vec![f.git(&big, &["rev-parse", "main"])];
    let o = f.open(&id).unwrap();
    let mut rows = 0usize;
    let err = read::graph(&f.rt, &o, &tips, 0, 20_000, None, &mut |c| {
        rows += c.rows.len();
        // Another one starts from the top while this one runs.
        read::graph(&f.rt, &o, &tips, 0, 5, None, &mut |_| true).unwrap();
        true
    })
    .unwrap_err();
    assert_eq!(err.code.as_deref(), Some("cancelled"));
    assert!(rows < 6_000, "{rows}");
    // The view is gone: nothing more is read.
    let mut chunks = 0;
    let gone = read::graph(&f.rt, &o, &tips, 0, 20_000, None, &mut |_| {
        chunks += 1;
        false
    });
    assert_eq!((code(gone).as_deref(), chunks), (Some("cancelled"), 1));
}

#[test]
fn commits_are_found_by_words_people_and_ids() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    f.write("a.txt", "a\n");
    f.git(&f.repo, &["add", "-A"]);
    f.git(&f.repo, &["commit", "-q", "--author", "Ki Other <ki@example.invalid>", "-m", "Clamp resize [limits]"]);
    let second = f.head();
    f.git(&f.repo, &["switch", "-q", "-c", "side"]);
    f.git(&f.repo, &["commit", "-q", "--allow-empty", "-m", "On a side branch"]);
    let side = f.head();
    f.git(&f.repo, &["switch", "-q", "main"]);
    let (o, tips) = (f.open(&id).unwrap(), vec![f.head(), side.clone()]);
    let find = |text: &str| super::find::texts(&o, &tips, text).unwrap();
    assert_eq!(find("clamp"), vec![second.clone()]);
    assert_eq!(find("[limits]"), vec![second.clone()], "words, not patterns");
    assert_eq!(find("ki other"), vec![second.clone()]);
    assert_eq!(find("side branch"), vec![side.clone()], "on any branch");
    assert_eq!(find(&second[..10]), vec![second.clone()]);
    assert!(find("no such words").is_empty());
}

#[test]
fn a_commit_is_shown_whole() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    f.with_remote();
    let first = f.head();
    f.write("src/lib.rs", "pub fn f() {}\npub fn g() {}\n");
    f.write("pic.bin", "\0");
    f.git(&f.repo, &["add", "-A"]);
    f.git(
        &f.repo,
        &[
            "commit",
            "-q",
            "--author",
            "Ki Other <ki@example.invalid>",
            "-m",
            "The subject",
            "-m",
            "The body\nof two lines",
        ],
    );
    let second = f.head();
    let v = f.view_of(&id, &second);
    assert_eq!((v.subject.as_str(), v.body.as_str()), ("The subject", "The body\nof two lines"));
    assert_eq!((v.author.name.as_str(), v.committer.as_ref().map(|c| c.name.as_str())), ("Ki Other", Some("Test")));
    assert_eq!(v.parents.len(), 1);
    assert_eq!((v.parents[0].id.as_str(), v.parents[0].subject.as_str()), (first.as_str(), "init"));
    assert_eq!(v.refs, ["refs/heads/main"]);
    assert!(v.in_head && !v.pushed && !v.files_truncated);
    let files: Vec<(&str, &str, Option<u32>, bool)> =
        v.files.iter().map(|c| (c.path.as_str(), c.letter.as_str(), c.added, c.binary)).collect();
    assert_eq!(files, [("pic.bin", "A", None, true), ("src/lib.rs", "M", Some(1), false)]);
    let v = f.view_of(&id, &first);
    assert!(v.parents.is_empty() && v.pushed && v.committer.is_none());
    let gone = read::commit_view(&f.open(&id).unwrap(), &"1".repeat(40));
    assert_eq!(code(gone).as_deref(), Some("gone"));
}

#[test]
fn a_run_of_commits_reads_as_one_change() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    let first = f.git(&f.repo, &["rev-list", "--max-parents=0", "HEAD"]);
    let mut run = Vec::new();
    for (text, subject) in [("pub fn f() {}\npub fn g() {}\n", "g"), ("pub fn g() {}\n", "f goes")] {
        f.write("src/lib.rs", text);
        f.write(&format!("{subject}.txt"), "x\n");
        f.git(&f.repo, &["add", "-A"]);
        f.git(&f.repo, &["commit", "-q", "-m", subject]);
        run.push(f.head());
    }
    let (oldest, newest) = (run[0].clone(), run[1].clone());
    let v = read::range_view(&f.open(&id).unwrap(), &oldest, &newest).unwrap();
    assert_eq!((v.oldest.as_str(), v.newest.as_str(), v.files_truncated), (oldest.as_str(), newest.as_str(), false));
    let files: Vec<(&str, &str, Option<u32>, Option<u32>)> =
        v.files.iter().map(|c| (c.path.as_str(), c.letter.as_str(), c.added, c.removed)).collect();
    assert_eq!(
        files,
        [
            ("f goes.txt", "A", Some(1), Some(0)),
            ("g.txt", "A", Some(1), Some(0)),
            ("src/lib.rs", "M", Some(1), Some(1))
        ]
    );
    let source =
        DiffSource::Range { oldest: oldest.clone(), id: newest.clone(), path: "src/lib.rs".into(), from: None };
    let d = f.diff(&id, &source);
    assert_eq!(
        (texts(&d, DiffLineKind::Del), texts(&d, DiffLineKind::Add)),
        (vec!["pub fn f() {}"], vec!["pub fn g() {}"])
    );
    // From the first commit: all of it is new.
    let all = read::range_view(&f.open(&id).unwrap(), &first, &newest).unwrap();
    let all: Vec<(&str, &str)> = all.files.iter().map(|c| (c.path.as_str(), c.letter.as_str())).collect();
    assert!(all.iter().all(|(_, letter)| *letter == "A") && all.iter().any(|(p, _)| *p == "src/lib.rs"), "{all:?}");
}

#[test]
fn diffs_of_every_source() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    let path = || "src/lib.rs".to_string();
    f.write("src/lib.rs", "pub fn f() {}\npub fn g() {}\n");
    let unstaged = DiffSource::Unstaged { path: path(), from: None };
    let d = f.diff(&id, &unstaged);
    assert_eq!((d.what, texts(&d, DiffLineKind::Add)), (DiffWhat::Text, vec!["pub fn g() {}"]));
    assert_eq!(d.hunks[0].lines[0].new, Some(1));
    assert!(!d.rev.is_empty() && !d.truncated && !d.image);
    let staged = DiffSource::Staged { path: path(), from: None };
    assert_eq!(f.diff(&id, &staged).what, DiffWhat::Empty);
    f.git(&f.repo, &["add", "-A"]);
    f.write("src/lib.rs", "pub fn f() {}\npub fn g() {}\npub fn h() {}\n");
    assert_eq!(texts(&f.diff(&id, &staged), DiffLineKind::Add), ["pub fn g() {}"]);
    assert_eq!(texts(&f.diff(&id, &unstaged), DiffLineKind::Add), ["pub fn h() {}"]);
    let work = f.diff(&id, &DiffSource::Work { path: path(), from: None });
    assert_eq!(texts(&work, DiffLineKind::Add), ["pub fn g() {}", "pub fn h() {}"]);
    // The whole file as context; the same change has the same version.
    let whole = read::file_diff(&f.rt, &f.view, &id, &unstaged, Some(1_000_000)).unwrap();
    assert_eq!((texts(&whole, DiffLineKind::Context).len(), whole.rev), (2, f.diff(&id, &unstaged).rev));
    f.write("todo.md", "one\ntwo");
    let d = f.diff(&id, &DiffSource::Untracked { path: "todo.md".into() });
    assert_eq!(texts(&d, DiffLineKind::Add), ["one", "two"]);
    assert!(d.hunks[0].lines[1].no_newline);
    f.write("blob.bin", "\0\u{1}\u{2}");
    assert_eq!(f.diff(&id, &DiffSource::Untracked { path: "blob.bin".into() }).what, DiffWhat::Binary);
    f.write("icon.png", "\0");
    let d = f.diff(&id, &DiffSource::Untracked { path: "icon.png".into() });
    assert!(d.image && d.new_size == Some(1), "{d:?}");
    let d = f.diff(&id, &DiffSource::Commit { id: f.head(), path: path(), from: None });
    assert_eq!(texts(&d, DiffLineKind::Add), ["pub fn f() {}"]);
    // A file that is the same again.
    f.git(&f.repo, &["checkout", "-q", "HEAD", "--", "src/lib.rs"]);
    assert_eq!(f.diff(&id, &unstaged).what, DiffWhat::Empty);
    assert_eq!(f.diff(&id, &DiffSource::Untracked { path: "never was".into() }).what, DiffWhat::Empty);
    // A rename, and a mode of its own.
    f.git(&f.repo, &["mv", "src/lib.rs", "src/new.rs"]);
    let d = f.diff(&id, &DiffSource::Staged { path: "src/new.rs".into(), from: Some(path()) });
    assert_eq!((d.what, d.from.as_deref()), (DiffWhat::Empty, Some("src/lib.rs")));
}

#[test]
fn lines_are_decoded_side_by_side_and_lose_only_a_files_own_line_ends() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    f.git(&f.repo, &["config", "core.autocrlf", "false"]);
    let cp1251 = |text: &str| -> Vec<u8> {
        text.chars()
            .map(|c| match c {
                'А'..='я' => 0xC0 + (u32::from(c) - u32::from('А')) as u8,
                'ё' => 0xB8,
                c => u8::try_from(c).unwrap(),
            })
            .collect()
    };
    let old = "Съешь же ещё этих мягких французских булок\nда выпей чаю\n";
    std::fs::write(f.repo.join("ru.txt"), cp1251(old)).unwrap();
    f.write("crlf.txt", "a\r\nb\r\n");
    f.write("turns.txt", "a\nb\n");
    f.commit(&f.repo, "texts");
    // The encoding changed with the text: each side reads right.
    f.write("ru.txt", "Съешь же ещё этих мягких французских булок\nда выпей кофе\n");
    let d = f.diff(&id, &DiffSource::Unstaged { path: "ru.txt".into(), from: None });
    assert_eq!(texts(&d, DiffLineKind::Del), old.lines().collect::<Vec<_>>());
    assert!(texts(&d, DiffLineKind::Add).contains(&"да выпей кофе"), "{d:?}");
    f.write("crlf.txt", "a\r\nB\r\nc");
    let d = f.diff(&id, &DiffSource::Unstaged { path: "crlf.txt".into(), from: None });
    assert_eq!(texts(&d, DiffLineKind::Add), ["B", "c"]);
    assert_eq!(texts(&d, DiffLineKind::Context), ["a"]);
    // Line ends that changed are the change.
    f.write("turns.txt", "a\r\nb\r\n");
    let d = f.diff(&id, &DiffSource::Unstaged { path: "turns.txt".into(), from: None });
    assert_eq!((texts(&d, DiffLineKind::Del), texts(&d, DiffLineKind::Add)), (vec!["a", "b"], vec!["a\r", "b\r"]));
    // Text stays text.
    f.write("hostile.txt", "<img src=x onerror=alert(1)>\u{202e}evil\n");
    let d = f.diff(&id, &DiffSource::Untracked { path: "hostile.txt".into() });
    assert_eq!(texts(&d, DiffLineKind::Add), ["<img src=x onerror=alert(1)>\u{202e}evil"]);
}

#[test]
fn pictures_come_from_every_side() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    f.write("a.png", "one");
    let first = f.commit(&f.repo, "one");
    f.write("a.png", "two");
    f.git(&f.repo, &["add", "-A"]);
    let bytes = |side: BlobSide| read::blob_bytes(&f.rt, &f.view, &id, &side).map(|b| b.0);
    let path = || "a.png".to_string();
    assert_eq!(bytes(BlobSide::Index { path: path() }).unwrap(), b"two");
    assert_eq!(bytes(BlobSide::Head { path: path() }).unwrap(), b"one");
    assert_eq!(bytes(BlobSide::Commit { id: first, path: path() }).unwrap(), b"one");
    f.write("new.png", "untracked");
    f.git(&f.repo, &["stash", "push", "-q", "--include-untracked"]);
    let oid = f.refs(&id).stashes[0].oid.clone();
    assert_eq!(bytes(BlobSide::Stash { oid: oid.clone(), path: path() }).unwrap(), b"two");
    assert_eq!(bytes(BlobSide::Stash { oid, path: "new.png".into() }).unwrap(), b"untracked");
    assert_eq!(code(bytes(BlobSide::Head { path: "nope.png".into() })).as_deref(), Some("gone"));
}

/// A merge from elsewhere brought "docs/EDD: Practice Booking.md": its diff is read from the
/// commit, as its picture and its History would be; on Windows, what would read or write the work
/// tree says why it does not.
#[test]
fn a_commits_file_with_a_name_no_windows_folder_holds_has_its_diff() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    let path = "docs/EDD: Practice Booking.md".to_string();
    f.write("blob.txt", "# Practice booking\n");
    let blob = f.git(&f.repo, &["hash-object", "-w", "blob.txt"]);
    std::fs::remove_file(f.repo.join("blob.txt")).unwrap();
    let entry = format!("100644,{blob},{path}");
    f.git(&f.repo, &["-c", "core.protectNTFS=false", "update-index", "--add", "--cacheinfo", &entry]);
    f.git(&f.repo, &["commit", "-q", "-m", "made elsewhere"]);
    let commit = f.head();
    let files = f.view_of(&id, &commit).files;
    assert_eq!(files.iter().map(|e| e.path.as_str()).collect::<Vec<_>>(), [path.as_str()]);

    let d = f.diff(&id, &DiffSource::Commit { id: commit.clone(), path: path.clone(), from: None });
    assert_eq!((d.what, texts(&d, DiffLineKind::Add)), (DiffWhat::Text, vec!["# Practice booking"]));
    let range = DiffSource::Range { oldest: commit.clone(), id: commit.clone(), path: path.clone(), from: None };
    assert_eq!(texts(&f.diff(&id, &range), DiffLineKind::Add), ["# Practice booking"]);
    let side = BlobSide::Commit { id: commit.clone(), path: path.clone() };
    assert_eq!(read::blob_bytes(&f.rt, &f.view, &id, &side).unwrap().0, b"# Practice booking\n");
    // The History the Git tab shows in place of a file the work tree does not have.
    for rev in [None, Some(commit.as_str())] {
        let page = read::history(&f.rt, &f.view, &id, &path, rev, 0).unwrap();
        let rows: Vec<(&str, &str)> = page.rows.iter().map(|r| (r.id.as_str(), r.path.as_str())).collect();
        assert_eq!(rows, [(commit.as_str(), path.as_str())], "{rev:?}");
    }

    let refused = |e: CommandError| (e.code.unwrap_or_default(), e.message);
    let work = read::file_diff(&f.rt, &f.view, &id, &DiffSource::Work { path: path.clone(), from: None }, None);
    // Lines go into the work tree, whichever diff showed them.
    let lines = GitOp::DiscardLines {
        source: DiffSource::Commit { id: commit, path, from: None },
        rev: "ab".into(),
        picks: crate::git::views::Picks { old: vec![1], new: vec![] },
    };
    let lines = f.op(&id, lines);
    #[cfg(windows)]
    {
        let (code, why) = refused(work.unwrap_err());
        assert_eq!(code, "invalid");
        assert!(why.contains("commits only"), "{why}");
        assert!(refused(lines.unwrap_err()).1.contains("commits only"));
    }
    // Where a folder holds the name, the work tree's side is read as any other's (the file was
    // never written there), and lines are taken out of a work tree's diff only.
    #[cfg(unix)]
    {
        assert_eq!(texts(&work.unwrap(), DiffLineKind::Del), ["# Practice booking"]);
        let (code, why) = refused(lines.unwrap_err());
        assert_eq!(code, "invalid");
        assert!(!why.contains("commits only"), "{why}");
    }
}

/// On macOS, where a folder holds a name with ':', such a file the user made is a file of the work
/// tree as any other: its diff reads, it is staged, unstaged and discarded by its own name, and
/// `1:x.md` is never taken for stage 1 of `x.md` beside it.
#[cfg(unix)]
#[test]
fn a_work_trees_file_with_a_colon_in_its_name_is_diffed_staged_and_discarded() {
    use crate::git::views::{DiscardFile, OpAnswer};
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    f.write("x.md", "x\n");
    f.commit(&f.repo, "x");
    let named = "docs/EDD: Practice Booking.md";
    f.write(named, "# Practice booking\n");
    f.write("1:x.md", "one\n");
    for source in [DiffSource::Untracked { path: named.into() }, DiffSource::Work { path: named.into(), from: None }] {
        source.check().unwrap();
        assert_eq!(texts(&f.diff(&id, &source), DiffLineKind::Add), ["# Practice booking"]);
    }
    let done = |r: Result<OpResult, CommandError>| match r.unwrap() {
        OpResult::Done { .. } => {}
        other => panic!("{other:?}"),
    };
    done(f.op(&id, GitOp::Stage { paths: vec![named.into(), "1:x.md".into()] }));
    let staged = |f: &Fixture| -> Vec<String> {
        let mut paths: Vec<String> =
            f.detail(&id).files.into_iter().filter(|c| c.group == ChangeGroup::Staged).map(|c| c.path).collect();
        paths.sort();
        paths
    };
    assert_eq!(staged(&f), ["1:x.md", named]);
    let index = BlobSide::Index { path: "1:x.md".into() };
    assert_eq!(read::blob_bytes(&f.rt, &f.view, &id, &index).unwrap().0, b"one\n");
    f.write("1:x.md", "two\n");
    let unstaged = DiffSource::Unstaged { path: "1:x.md".into(), from: None };
    assert_eq!(texts(&f.diff(&id, &unstaged), DiffLineKind::Add), ["two"]);
    let file = DiscardFile { path: "1:x.md".into(), from: None, group: ChangeGroup::Unstaged, untracked: false };
    let op = GitOp::Discard { files: vec![file] };
    assert!(matches!(f.op(&id, op.clone()).unwrap(), OpResult::Need { .. }));
    done(f.answer(&id, op, OpAnswer::Yes));
    assert_eq!(std::fs::read_to_string(f.repo.join("1:x.md")).unwrap(), "one\n");
    assert_eq!(std::fs::read_to_string(f.repo.join("x.md")).unwrap(), "x\n", "only the file named");
    done(f.op(&id, GitOp::Unstage { paths: vec![named.into()] }));
    assert_eq!(staged(&f), ["1:x.md"]);
}

#[test]
fn blame_and_history_of_a_file() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    f.write("a.txt", "one\ntwo\n");
    let first = f.commit(&f.repo, "first");
    f.git(&f.repo, &["mv", "a.txt", "b.txt"]);
    f.write("b.txt", "one\nTWO\n");
    f.git(&f.repo, &["add", "-A"]);
    f.git(&f.repo, &["commit", "-q", "--author", "Ki <ki@example.invalid>", "-m", "second"]);
    let second = f.head();
    f.write("b.txt", "one\nTWO\nthree\n");
    let blame = read::blame(&f.rt, &f.view, &id, "b.txt", None).unwrap();
    let of = |line: usize| &blame.commits[blame.lines[line] as usize];
    assert_eq!((of(0).id.as_str(), of(0).summary.as_str()), (first.as_str(), "first"));
    assert_eq!((of(1).id.as_str(), of(1).author.name.as_str()), (second.as_str(), "Ki"));
    assert!(of(2).uncommitted && !of(0).uncommitted && !blame.truncated);
    // As it streams, the parts are the answer: every commit once, every line once.
    let mut parts = Vec::new();
    let streamed = read::blame_streamed(&f.rt, &f.view, &id, "b.txt", None, &mut |p| parts.push(p)).unwrap();
    // The same, but for the time of the lines not committed, which is git's "now".
    let ids = |b: &BlameView| b.lines.iter().map(|at| b.commits[*at as usize].id.clone()).collect::<Vec<_>>();
    assert_eq!(ids(&streamed), ids(&blame));
    assert!(!parts.is_empty());
    let commits: Vec<_> = parts.iter().flat_map(|p| p.commits.clone()).collect();
    let mut lines = [u32::MAX; 3];
    for run in parts.iter().flat_map(|p| p.runs.iter()) {
        lines[run.line as usize..(run.line + run.count) as usize].fill(run.commit);
    }
    // What came after the last part sent is in the answer only.
    let told = lines.iter().filter(|l| **l != u32::MAX).count();
    assert!(told > 0 && commits.len() <= streamed.commits.len());
    for (line, at) in lines.iter().enumerate().filter(|(_, at)| **at != u32::MAX) {
        assert_eq!(commits[*at as usize], streamed.commits[streamed.lines[line] as usize], "line {line}");
    }
    let at = read::blame(&f.rt, &f.view, &id, "a.txt", Some(&first)).unwrap();
    assert_eq!(at.lines, [0, 0]);
    f.write("new.txt", "x\n");
    let untracked = read::blame(&f.rt, &f.view, &id, "new.txt", None);
    assert_eq!(code(untracked).as_deref(), Some("notTracked"));

    let page = read::history(&f.rt, &f.view, &id, "b.txt", None, 0).unwrap();
    let rows: Vec<(&str, &str, &str)> =
        page.rows.iter().map(|r| (r.subject.as_str(), r.path.as_str(), r.letter.as_str())).collect();
    assert_eq!(rows, [("second", "b.txt", "R"), ("first", "a.txt", "A")]);
    assert!(!page.more);
    assert_eq!(read::history(&f.rt, &f.view, &id, "b.txt", None, 1).unwrap().rows.len(), 1);
    assert!(read::history(&f.rt, &f.view, &id, "new.txt", None, 0).unwrap().rows.is_empty());
}

#[test]
fn every_read_leaves_the_git_folder_as_it_was() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    f.with_remote();
    f.write("a.txt", "a\n");
    f.commit(&f.repo, "second");
    f.write("a.txt", "stashed\n");
    f.git(&f.repo, &["stash", "push", "-q"]);
    f.write("a.txt", "changed\n");
    f.git(&f.repo, &["add", "-A"]);
    f.write("a.txt", "changed again\n");
    f.write("new.txt", "new\n");
    // Files whose time moved while their content stayed: a plain `git status` refreshes the
    // index for them.
    f.write("src/lib.rs", "pub fn f() {}\n");
    let stash = f.git(&f.repo, &["rev-parse", "stash"]);
    let head = f.head();
    let before = snapshot(&f.repo.join(".git"));
    for level in [RepoLevel::Brief, RepoLevel::Files, RepoLevel::Full] {
        f.detail_at(&id, level).unwrap();
    }
    let refs = f.refs(&id);
    let tips: Vec<String> = refs.tips.iter().map(|t| t.oid.clone()).collect();
    f.graph(&id, &tips, 0, 100);
    super::find::texts(&f.open(&id).unwrap(), &tips, "second").unwrap();
    f.view_of(&id, &head);
    f.view_of(&id, &stash);
    let path = || "a.txt".to_string();
    for source in [
        DiffSource::Work { path: path(), from: None },
        DiffSource::Unstaged { path: path(), from: None },
        DiffSource::Staged { path: path(), from: None },
        DiffSource::Untracked { path: "new.txt".into() },
        DiffSource::Commit { id: head.clone(), path: path(), from: None },
        DiffSource::Stash { oid: stash.clone(), path: path(), from: None },
    ] {
        f.diff(&id, &source);
    }
    read::blob_bytes(&f.rt, &f.view, &id, &BlobSide::Index { path: path() }).unwrap();
    read::blame(&f.rt, &f.view, &id, "a.txt", None).unwrap();
    read::history(&f.rt, &f.view, &id, "a.txt", None, 0).unwrap();
    f.list();
    assert_eq!(snapshot(&f.repo.join(".git")), before);
}

#[test]
fn no_program_of_the_repository_runs_for_a_read() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    let log = f.tmp.path().join("ran.txt");
    let run = format!("sh -c 'echo ran >> \"{}\"; cat'", log.display().to_string().replace('\\', "/"));
    f.write("a.txt", "a\n");
    f.commit(&f.repo, "second");
    f.write(".gitattributes", "*.txt filter=evil diff=evil\n");
    for (key, value) in [
        ("filter.evil.clean", run.as_str()),
        ("filter.evil.smudge", &run),
        ("filter.evil.process", &run),
        ("diff.evil.textconv", &run),
        ("diff.evil.command", &run),
        ("diff.external", &run),
        ("core.fsmonitor", &run),
        ("core.pager", &run),
        ("gpg.program", &run),
    ] {
        f.git(&f.repo, &["config", key, value]);
    }
    f.write("a.txt", "b\n");
    f.detail(&id);
    f.refs(&id);
    f.diff(&id, &DiffSource::Unstaged { path: "a.txt".into(), from: None });
    f.diff(&id, &DiffSource::Work { path: "a.txt".into(), from: None });
    f.diff(&id, &DiffSource::Commit { id: f.head(), path: "a.txt".into(), from: None });
    read::blob_bytes(&f.rt, &f.view, &id, &BlobSide::Head { path: "a.txt".into() }).unwrap();
    read::blame(&f.rt, &f.view, &id, "a.txt", None).unwrap();
    f.view_of(&id, &f.head());
    assert!(!log.exists(), "{}", std::fs::read_to_string(&log).unwrap_or_default());
}

#[test]
fn opening_the_tab_takes_few_processes() {
    let Some(f) = fixture() else { return };
    f.with_remote();
    let ext = f.tmp.path().join("ext");
    f.git(&f.repo, &["worktree", "add", "-q", "-b", "side", ext.to_str().unwrap()]);
    f.write("a.txt", "a\n");
    f.commit(&f.repo, "second");
    f.write("a.txt", "b\n");
    f.git(&f.repo, &["stash", "push", "-q"]);
    f.write("a.txt", "c\n");
    f.git(&f.repo, &["add", "-A"]);
    f.write("a.txt", "d\n");
    let id = f.root_id();
    // The list is known; everything of the shown checkout is read.
    let opened = f.runs.of(|| {
        f.detail(&id);
        let refs = f.refs(&id);
        let tips: Vec<String> = refs.tips.iter().map(|t| t.oid.clone()).collect();
        f.graph(&id, &tips, 0, 20_000);
    });
    assert!(opened <= 9, "{opened} processes");
    // Again after a change of the index alone.
    let again = f.runs.of(|| f.detail(&id));
    assert!(again <= 3, "{again} processes for a fresh state");
}

#[test]
fn twenty_thousand_commits_stream_quickly() {
    let Some(f) = fixture() else { return };
    let big = f.repo.join("big");
    f.fast_import(&big, 20_000);
    let id = named(&f.list(), "big").id;
    let tips: Vec<String> = f.refs(&id).tips.iter().map(|t| t.oid.clone()).collect();
    let o = f.open(&id).unwrap();
    let started = Instant::now();
    let (mut first, mut rows, mut bytes) = (None, 0usize, 0usize);
    let end = read::graph(&f.rt, &o, &tips, 0, 20_000, None, &mut |c| {
        first.get_or_insert_with(|| started.elapsed());
        rows += c.rows.len();
        bytes += serde_json::to_vec(&c).unwrap().len();
        true
    })
    .unwrap();
    let all = started.elapsed();
    eprintln!("graph of {rows} commits: first chunk {:?}, all {all:?}, {} KiB", first.unwrap(), bytes / 1024);
    assert_eq!((rows, end.total, end.more, end.ordered), (20_000, 20_000, true, true));
    assert!(first.unwrap() < Duration::from_secs(5) && all < Duration::from_secs(20));
    let page = f.graph(&id, &tips, 20_000, 20_000).1;
    assert_eq!((page.total > 0, page.more), (true, false));
}
