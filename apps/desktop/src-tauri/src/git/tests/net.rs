//! What reaches a remote, through `git_op`, against a bare repository on disk: fetch, pull by
//! rebase and by merge, push and its questions, replacing a rewritten branch, publish, names on a
//! remote, a refused sign-in, and clone.

use std::io::{Read as _, Write as _};
use std::net::TcpListener;
use std::sync::atomic::{AtomicUsize, Ordering};

use super::*;
use crate::git::state::Class;
use crate::git::views::{GitFailure, OpAnswer, OpNeed, OpNote, PublishTo, SwitchTarget, UpstreamTo};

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

/// The project's repository with a bare remote it pushed `main` to, and another clone of that.
struct Remote {
    f: Fixture,
    id: String,
    bare: PathBuf,
    other: PathBuf,
}

impl Remote {
    fn new() -> Option<Remote> {
        let f = fixture()?;
        let bare = f.tmp.path().join("remote.git");
        f.git(f.tmp.path(), &["init", "-q", "--bare", "-b", "main", bare.to_str().unwrap()]);
        f.git(&f.repo, &["remote", "add", "origin", bare.to_str().unwrap()]);
        f.git(&f.repo, &["push", "-q", "-u", "origin", "main"]);
        let other = f.tmp.path().join("other");
        f.git(f.tmp.path(), &["clone", "-q", bare.to_str().unwrap(), other.to_str().unwrap()]);
        let id = f.root_id();
        Some(Remote { f, id, bare, other })
    }

    fn theirs(&self, file: &str, text: &str) -> String {
        self.f.git(&self.other, &["pull", "-q", "--rebase"]);
        std::fs::write(self.other.join(file), text).unwrap();
        let oid = self.f.commit(&self.other, &format!("theirs {file}"));
        self.f.git(&self.other, &["push", "-q", "origin", "HEAD"]);
        oid
    }

    fn there(&self, rev: &str) -> String {
        self.f.git(&self.bare, &["rev-parse", rev])
    }

    fn op(&self, op: GitOp) -> Result<OpResult, CommandError> {
        self.f.op(&self.id, op)
    }

    fn answer(&self, op: GitOp, answer: OpAnswer) -> Result<OpResult, CommandError> {
        self.f.answer(&self.id, op, answer)
    }
}

#[test]
fn fetch_brings_their_commits_and_pull_rebases_mine_on_top_with_my_merges_kept() {
    let Some(r) = Remote::new() else { return };
    let theirs = r.theirs("theirs.txt", "theirs\n");
    let (d, _) = done(r.op(GitOp::Fetch { remote: None }));
    assert_eq!(d.brief.behind, 1);
    assert_eq!(r.f.git(&r.f.repo, &["rev-parse", "origin/main"]), theirs);
    // A merge of my own, and a change not committed: both stay.
    r.f.git(&r.f.repo, &["switch", "-q", "-c", "side"]);
    r.f.write("side.txt", "side\n");
    r.f.commit(&r.f.repo, "side");
    r.f.git(&r.f.repo, &["switch", "-q", "main"]);
    r.f.git(&r.f.repo, &["merge", "-q", "--no-ff", "-m", "Merge side", "side"]);
    r.f.write("src/lib.rs", "pub fn g() {}\n");
    // A staged change comes back staged; one that was not staged comes back so (git's own
    // autostash brings both back unstaged).
    r.f.write("staged.txt", "staged\n");
    r.f.git(&r.f.repo, &["add", "staged.txt"]);
    let (d, note) = done(r.op(GitOp::Pull));
    assert_eq!(note, None);
    let status = r.f.git(&r.f.repo, &["status", "--porcelain", "--", "staged.txt", "src/lib.rs"]);
    assert_eq!(status, "M src/lib.rs\nA  staged.txt");
    assert_eq!(r.f.git(&r.f.repo, &["stash", "list"]), "", "nothing waits in a stash");
    assert_eq!((d.brief.ahead, d.brief.behind), (2, 0));
    assert_eq!(r.f.git(&r.f.repo, &["log", "-1", "--format=%s"]), "Merge side");
    assert_eq!(r.f.git(&r.f.repo, &["rev-parse", "HEAD^2^"]).len(), 40, "the merge is a merge still");
    assert_eq!(std::fs::read_to_string(r.f.repo.join("src/lib.rs")).unwrap(), "pub fn g() {}\n");
    assert_eq!(d.undo.map(|u| (u.kind, u.label)), Some(("pull".to_string(), "origin/main".to_string())));
    // Undo takes the pull back and keeps the change in the file.
    done(r.op(GitOp::Undo));
    assert_eq!(r.f.git(&r.f.repo, &["log", "-1", "--format=%s"]), "Merge side");
    assert_ne!(r.f.git(&r.f.repo, &["rev-parse", "HEAD~1"]), theirs);
}

#[test]
fn pull_by_merge_follows_the_setting_and_says_when_put_aside_changes_did_not_fit_back() {
    let Some(r) = Remote::new() else { return };
    r.f.rt.store.setting_set("git.pull", &serde_json::json!("merge")).unwrap();
    r.f.write("mine.txt", "mine\n");
    r.f.commit(&r.f.repo, "mine");
    r.theirs("theirs.txt", "theirs\n");
    done(r.op(GitOp::Pull));
    assert_eq!(r.f.git(&r.f.repo, &["log", "-1", "--format=%P"]).split(' ').count(), 2, "a merge commit");
    // The branch's own rule wins over the setting.
    r.f.git(&r.f.repo, &["config", "branch.main.rebase", "true"]);
    r.f.write("mine2.txt", "mine\n");
    r.f.commit(&r.f.repo, "mine 2");
    r.theirs("theirs2.txt", "theirs\n");
    done(r.op(GitOp::Pull));
    assert_eq!(r.f.git(&r.f.repo, &["log", "-1", "--format=%P"]).split(' ').count(), 1, "rebased");
    r.f.git(&r.f.repo, &["config", "--unset", "branch.main.rebase"]);
    // A change not committed that does not fit back waits in a stash.
    r.theirs("README.md", "# theirs\n");
    done(r.op(GitOp::Pull));
    r.f.write("README.md", "# mine, not committed\n");
    r.theirs("README.md", "# theirs again\n");
    let (_, note) = done(r.op(GitOp::Pull));
    assert_eq!(note, Some(OpNote::CarryConflict));
    assert!(!r.f.git(&r.f.repo, &["stash", "list"]).is_empty(), "the change waits in a stash");
}

#[test]
fn a_pull_puts_the_changes_aside_only_after_git_reached_the_remote() {
    let Some(r) = Remote::new() else { return };
    r.theirs("theirs.txt", "theirs\n");
    r.f.write("src/lib.rs", "pub fn g() {}\n");
    let ran = r.f.runs.args_of(|| done(r.op(GitOp::Pull)));
    let first = |word: &str| ran.iter().position(|a| a.iter().any(|w| w == word));
    let (fetch, stash) = (first("fetch").unwrap(), first("stash").unwrap());
    assert!(fetch < stash, "{ran:?}");
    assert_eq!(ran.iter().filter(|a| a.iter().any(|w| w == "fetch" || w == "pull")).count(), 1, "{ran:?}");
    assert_eq!(std::fs::read_to_string(r.f.repo.join("src/lib.rs")).unwrap(), "pub fn g() {}\n");
}

/// A pull that stops on conflicts keeps the changes it put aside for its end, where git keeps
/// them also when it ends elsewhere: Continue, Abort and the commit of the merge bring them back as
/// they were, what was staged staged again, and nothing waits in a stash.
#[test]
fn the_changes_of_a_pull_that_stops_come_back_however_it_ends() {
    let commit = GitOp::Commit { message: "Merge theirs".into(), amend: false, skip_hooks: false };
    for (mode, end) in
        [("rebase", GitOp::Proceed), ("rebase", GitOp::Abort), ("merge", commit), ("merge", GitOp::Abort)]
    {
        let Some(r) = Remote::new() else { return };
        r.f.rt.store.setting_set("git.pull", &serde_json::json!(mode)).unwrap();
        r.theirs("README.md", "# theirs\n");
        r.f.write("README.md", "# mine\n");
        r.f.commit(&r.f.repo, "mine");
        r.f.write("src/lib.rs", "pub fn staged() {}\n");
        r.f.write("new.txt", "new\n");
        r.f.git(&r.f.repo, &["add", "src/lib.rs", "new.txt"]);
        r.f.write("src/lib.rs", "pub fn staged_then_more() {}\n");
        let (d, note) = done(r.op(GitOp::Pull));
        assert_eq!(note, Some(OpNote::Stopped), "{mode}");
        assert!(d.op.is_some(), "{mode}");
        assert_eq!(r.f.git(&r.f.repo, &["stash", "list"]), "", "{mode}: git keeps them for the end");
        r.f.write("README.md", "# both\n");
        r.f.git(&r.f.repo, &["add", "README.md"]);
        let (d, note) = done(r.op(end.clone()));
        assert_eq!((note, d.op.is_none()), (None, true), "{mode} {end:?}");
        let status = r.f.git(&r.f.repo, &["status", "--porcelain", "--", "src/lib.rs", "new.txt"]);
        assert_eq!(status, "A  new.txt\nMM src/lib.rs", "{mode} {end:?}");
        assert_eq!(r.f.git(&r.f.repo, &["show", ":src/lib.rs"]), "pub fn staged() {}", "{mode} {end:?}");
        assert_eq!(std::fs::read_to_string(r.f.repo.join("src/lib.rs")).unwrap(), "pub fn staged_then_more() {}\n");
        assert_eq!(r.f.git(&r.f.repo, &["stash", "list"]), "", "{mode} {end:?}");
        let readme = std::fs::read_to_string(r.f.repo.join("README.md")).unwrap();
        assert_eq!(readme, if end == GitOp::Abort { "# mine\n" } else { "# both\n" }, "{mode} {end:?}");
    }
}

/// Git's own place for what waits survives the app: a pull that stopped and is ended elsewhere
/// brings the changes back (unstaged, as git does).
#[test]
fn the_changes_of_a_pull_that_stops_come_back_when_it_ends_elsewhere() {
    let Some(r) = Remote::new() else { return };
    r.theirs("README.md", "# theirs\n");
    r.f.write("README.md", "# mine\n");
    r.f.commit(&r.f.repo, "mine");
    r.f.write("src/lib.rs", "pub fn mine() {}\n");
    assert_eq!(done(r.op(GitOp::Pull)).1, Some(OpNote::Stopped));
    r.f.git(&r.f.repo, &["rebase", "--abort"]);
    assert_eq!(std::fs::read_to_string(r.f.repo.join("src/lib.rs")).unwrap(), "pub fn mine() {}\n");
    assert_eq!(r.f.git(&r.f.repo, &["stash", "list"]), "");
}

/// A changed file with an AI sign-in can neither stay where it is in a rebase nor go into a
/// stash: Pull by rebase and Rebase refuse it before anything runs; a pull by merge leaves it
/// where it is.
#[test]
fn a_changed_sign_in_file_refuses_a_rebase_and_stays_out_of_every_stash() {
    let Some(r) = Remote::new() else { return };
    r.f.write("cfg/.credentials.json", "{}");
    r.f.commit(&r.f.repo, "settings");
    r.f.git(&r.f.repo, &["push", "-q", "origin", "main"]);
    r.theirs("theirs.txt", "theirs\n");
    r.f.write("cfg/.credentials.json", "{\"changed\":1}");
    let ran = r.f.runs.args_of(|| {
        let refused = failed(r.op(GitOp::Pull));
        assert_eq!((refused.code.as_str(), refused.files), ("protected", vec!["cfg/.credentials.json".to_string()]));
    });
    assert!(!ran.iter().any(|a| a.iter().any(|w| w == "fetch" || w == "stash")), "{ran:?}");
    r.f.git(&r.f.repo, &["branch", "side", "origin/main~1"]);
    assert_eq!(failed(r.op(GitOp::Rebase { onto: "side".into() })).code, "protected");
    r.f.rt.store.setting_set("git.pull", &serde_json::json!("merge")).unwrap();
    let (_, note) = done(r.op(GitOp::Pull));
    assert_eq!(note, None);
    assert_eq!(r.f.git(&r.f.repo, &["log", "-1", "--format=%s"]), "theirs theirs.txt", "a fast-forward");
    assert_eq!(std::fs::read_to_string(r.f.repo.join("cfg/.credentials.json")).unwrap(), "{\"changed\":1}");
    assert_eq!(r.f.git(&r.f.repo, &["stash", "list"]), "");
}

#[test]
fn a_push_goes_where_the_branch_goes_and_asks_what_it_cannot_know() {
    let Some(r) = Remote::new() else { return };
    r.f.write("a.txt", "a\n");
    r.f.commit(&r.f.repo, "a");
    let (d, _) = done(r.op(GitOp::Push));
    assert_eq!((d.brief.ahead, r.there("main")), (0, r.f.head()));
    // A new branch is made there and followed.
    r.f.git(&r.f.repo, &["switch", "-q", "-c", "topic"]);
    let (d, _) = done(r.op(GitOp::Push));
    assert_eq!(r.there("topic"), r.f.head());
    assert_eq!(d.upstream.map(|u| u.name), Some("origin/topic".to_string()));
    // An upstream of another name asks where to, once.
    r.f.git(&r.f.repo, &["switch", "-q", "-c", "fix", "--track", "origin/main"]);
    r.f.write("b.txt", "b\n");
    r.f.commit(&r.f.repo, "b");
    let asked = need(r.op(GitOp::Push));
    let OpNeed::PushTarget { options } = &asked else { panic!("{asked:?}") };
    assert_eq!(options, &["origin/fix".to_string(), "origin/main".to_string()]);
    let refused = r.answer(GitOp::Push, OpAnswer::Target { name: "origin/x".into() });
    assert_eq!(code(refused).as_deref(), Some("invalid"), "an answer to no question");
    need(r.op(GitOp::Push));
    done(r.answer(GitOp::Push, OpAnswer::Target { name: "origin/fix".into() }));
    assert_eq!(r.there("fix"), r.f.head());
    assert_ne!(r.there("main"), r.f.head(), "main stays");
    r.f.write("c.txt", "c\n");
    r.f.commit(&r.f.repo, "c");
    done(r.op(GitOp::Push));
    assert_eq!(r.there("fix"), r.f.head(), "the answer is kept for the branch");
    // Several remotes and none named: the user chooses, then it is followed.
    let second = r.f.tmp.path().join("second.git");
    r.f.git(r.f.tmp.path(), &["init", "-q", "--bare", "-b", "main", second.to_str().unwrap()]);
    r.f.git(&r.f.repo, &["remote", "add", "second", second.to_str().unwrap()]);
    r.f.git(&r.f.repo, &["switch", "-q", "-c", "lonely", "main"]);
    let asked = need(r.op(GitOp::Push));
    assert!(matches!(&asked, OpNeed::ChooseRemote { remotes } if remotes.len() == 2), "{asked:?}");
    done(r.answer(GitOp::Push, OpAnswer::Remote { name: "second".into() }));
    assert_eq!(r.f.git(&second, &["rev-parse", "lonely"]), r.f.head());
    assert_eq!(r.f.git(&r.f.repo, &["config", "branch.lonely.remote"]), "second");
}

#[test]
fn a_branch_that_is_not_checked_out_is_pushed_published_and_pulled_from_its_menu() {
    let Some(r) = Remote::new() else { return };
    let tip = |name: &str| r.f.git(&r.f.repo, &["rev-parse", name]);
    // Ahead of what it follows: pushed there, HEAD and its files where they are.
    r.f.git(&r.f.repo, &["switch", "-q", "-c", "topic", "--track", "origin/main"]);
    r.f.write("t.txt", "t\n");
    r.f.commit(&r.f.repo, "t");
    r.f.git(&r.f.repo, &["switch", "-q", "main"]);
    r.f.write("work.txt", "not committed\n");
    let push = |name: &str| GitOp::BranchPush { name: name.into() };
    let asked = need(r.op(push("topic")));
    // It follows main there under another name: asked where to, as for HEAD's branch.
    let OpNeed::PushTarget { options } = &asked else { panic!("{asked:?}") };
    assert_eq!(options, &["origin/topic".to_string(), "origin/main".to_string()]);
    let (d, _) = done(r.answer(push("topic"), OpAnswer::Target { name: "origin/main".into() }));
    assert_eq!((r.there("main"), d.brief.head.branch.as_deref()), (tip("topic"), Some("main")));
    assert!(r.f.repo.join("work.txt").is_file());
    // Without an upstream: published to the only remote, followed from then on.
    r.f.git(&r.f.repo, &["branch", "-q", "fresh", "topic"]);
    done(r.op(push("fresh")));
    assert_eq!(
        (r.there("fresh"), r.f.git(&r.f.repo, &["config", "branch.fresh.remote"])),
        (tip("fresh"), "origin".into())
    );
    assert_eq!(failed(r.op(push("nobody"))).code, "gone");
    // Pulled: what it follows, fetched into it, forward only. Undo takes it back.
    r.f.git(&r.f.repo, &["branch", "-q", "--force", "--track", "behind", "origin/main"]);
    let theirs = r.theirs("u.txt", "u\n");
    let pull = |name: &str| GitOp::BranchPull { name: name.into() };
    let (d, _) = done(r.op(pull("behind")));
    assert_eq!((tip("behind"), tip("origin/main")), (theirs.clone(), theirs.clone()));
    assert_eq!(d.undo.map(|u| (u.kind, u.label)), Some(("forward".to_string(), "behind".to_string())));
    done(r.op(GitOp::Undo));
    assert_ne!(tip("behind"), theirs);
    done(r.op(GitOp::Redo));
    assert_eq!(tip("behind"), theirs);
    // A commit of its own: it cannot go forward, the failure says so, and nothing moved.
    r.f.git(&r.f.repo, &["switch", "-q", "behind"]);
    r.f.write("mine.txt", "mine\n");
    let mine = r.f.commit(&r.f.repo, "mine");
    r.f.git(&r.f.repo, &["switch", "-q", "main"]);
    r.theirs("v.txt", "v\n");
    let apart = failed(r.op(pull("behind")));
    assert_eq!((apart.code.as_str(), apart.subject.as_deref()), ("diverged", Some("origin/main")));
    assert_eq!(tip("behind"), mine);
    // Checked out in another worktree: git leaves it be, and the failure names where.
    let wt = r.f.tmp.path().join("wt");
    r.f.git(&r.f.repo, &["worktree", "add", "-q", wt.to_str().unwrap(), "fresh"]);
    let there = failed(r.op(pull("fresh")));
    assert_eq!(there.code, "checkedOutElsewhere", "{there:?}");
    // One that follows a branch of this repository has no remote to pull from; HEAD's is Pull's.
    r.f.git(&r.f.repo, &["branch", "-q", "--track", "local", "main"]);
    assert_eq!(code(r.op(pull("local"))).as_deref(), Some("invalid"));
    assert_eq!(code(r.op(pull("main"))).as_deref(), Some("invalid"));
}

#[test]
fn a_branch_follows_the_remote_branch_the_user_picks_or_none() {
    let Some(r) = Remote::new() else { return };
    r.f.git(&r.f.repo, &["branch", "-q", "topic"]);
    r.f.git(&r.f.repo, &["push", "-q", "origin", "main:elsewhere"]);
    r.f.git(&r.f.repo, &["fetch", "-q"]);
    let set = |upstream: Option<(&str, &str)>| GitOp::BranchUpstream {
        name: "topic".into(),
        upstream: upstream.map(|(remote, branch)| UpstreamTo { remote: remote.into(), branch: branch.into() }),
    };
    let follows = || {
        let refs = read::refs(&r.f.rt, &r.f.view, &r.f.open(&r.id).unwrap()).unwrap();
        refs.locals.into_iter().find(|b| b.name == "topic").unwrap().upstream
    };
    assert_eq!(follows(), None);
    done(r.op(set(Some(("origin", "elsewhere")))));
    assert_eq!(follows().as_deref(), Some("origin/elsewhere"));
    done(r.op(set(None)));
    assert_eq!(follows(), None);
    assert_eq!(failed(r.op(set(Some(("origin", "nope"))))).code, "gone");
    assert_eq!(code(r.op(set(Some(("--all", "main"))))).as_deref(), Some("invalid"));
}

#[test]
fn a_push_to_another_host_asks_once_and_one_behind_says_so() {
    let Some(r) = Remote::new() else { return };
    // Fetched from one host, pushed to another: asked, and remembered for that host.
    let url = r.bare.to_str().unwrap().replace('\\', "/");
    r.f.git(&r.f.repo, &["config", "remote.origin.url", "https://fetch.invalid/o/r.git"]);
    r.f.git(&r.f.repo, &["config", "remote.origin.pushurl", "https://push.invalid/o/r.git"]);
    r.f.write("a.txt", "a\n");
    r.f.commit(&r.f.repo, "a");
    let asked = need(r.op(GitOp::Push));
    let OpNeed::PushHost { host, fetch_host, rewritten, .. } = &asked else { panic!("{asked:?}") };
    assert_eq!((host.as_str(), fetch_host.as_deref(), *rewritten), ("push.invalid", Some("fetch.invalid"), false));
    let unreachable = failed(r.answer(GitOp::Push, OpAnswer::Host { host: "push.invalid".into() }));
    assert_eq!(unreachable.code, "hostUnreachable");
    assert_eq!(code(r.answer(GitOp::Push, OpAnswer::Host { host: "push.invalid".into() })).as_deref(), Some("invalid"));
    // Asked once: the next push goes there without a question.
    assert_eq!(failed(r.op(GitOp::Push)).code, "hostUnreachable");
    r.f.git(&r.f.repo, &["config", "remote.origin.url", &url]);
    r.f.git(&r.f.repo, &["config", "--unset", "remote.origin.pushurl"]);
    // Theirs first: the push is refused as behind, and replacing is not offered.
    r.theirs("t.txt", "t\n");
    r.f.git(&r.f.repo, &["fetch", "-q"]);
    let behind = failed(r.op(GitOp::Push));
    assert_eq!(behind.code, "behind");
    assert_eq!(failed(r.op(GitOp::ForcePush)).code, "behind");
}

#[test]
fn a_rewritten_branch_is_replaced_only_after_the_question_and_never_on_a_stale_lease() {
    let Some(r) = Remote::new() else { return };
    r.f.write("a.txt", "a\n");
    r.f.commit(&r.f.repo, "First try");
    done(r.op(GitOp::Push));
    r.f.write("a.txt", "a, better\n");
    r.f.git(&r.f.repo, &["add", "-A"]);
    r.f.git(&r.f.repo, &["commit", "-q", "--amend", "-m", "Second try"]);
    let (d, _) = done(r.op(GitOp::Fetch { remote: None }));
    assert!(d.push.as_ref().is_some_and(|p| p.rewritten), "{:?}", d.push);
    let pushed = r.there("main");
    let asked = need(r.op(GitOp::ForcePush));
    let OpNeed::ForcePush { upstream, expected, theirs, more, is_default } = asked.clone() else { panic!("{asked:?}") };
    assert_eq!((upstream.as_str(), expected.as_str(), more), ("origin/main", pushed.as_str(), false));
    assert_eq!(theirs, ["First try"]);
    assert!(is_default, "main is the remote's default branch");
    assert_eq!(r.there("main"), pushed, "nothing changed before the answer");
    done(r.answer(GitOp::ForcePush, OpAnswer::Force { expected: expected.clone() }));
    assert_eq!(r.there("main"), r.f.head());
    // Somebody pushed after the question: the lease is stale and nothing is replaced.
    r.f.git(&r.f.repo, &["commit", "-q", "--amend", "-m", "Third try"]);
    let asked = need(r.op(GitOp::ForcePush));
    let OpNeed::ForcePush { expected, .. } = asked else { panic!() };
    let theirs = r.theirs("x.txt", "x\n");
    let stale = failed(r.answer(GitOp::ForcePush, OpAnswer::Force { expected }));
    assert_eq!(stale.code, "staleLease");
    assert_eq!(r.there("main"), theirs);
}

#[test]
fn publish_adds_origin_and_pushes_with_an_upstream() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    let bare = f.tmp.path().join("new.git");
    f.git(f.tmp.path(), &["init", "-q", "--bare", "-b", "main", bare.to_str().unwrap()]);
    assert!(matches!(need(f.op(&id, GitOp::Publish)), OpNeed::Publish));
    let to = PublishTo::Address { address: bare.to_str().unwrap().into() };
    let (d, _) = done(f.answer(&id, GitOp::Publish, OpAnswer::Publish { to }));
    assert_eq!(d.upstream.map(|u| u.name), Some("origin/main".to_string()));
    assert_eq!(f.git(&bare, &["rev-parse", "main"]), f.head());
    assert_eq!(code(f.op(&id, GitOp::Publish)).as_deref(), Some("invalid"), "it has a remote now");
    // A host of no profile of the repository's is refused before anything.
    f.git(&f.repo, &["remote", "remove", "origin"]);
    need(f.op(&id, GitOp::Publish));
    let host = PublishTo::Host {
        host_id: monolith_core::GitHostId::new("h-1"),
        owner: "sam".into(),
        name: "proj".into(),
        private: true,
    };
    assert_eq!(code(f.answer(&id, GitOp::Publish, OpAnswer::Publish { to: host })).as_deref(), Some("invalid"));
    assert_eq!(f.git(&f.repo, &["remote"]), "");
}

#[test]
fn names_are_pushed_and_deleted_there_after_the_question() {
    let Some(r) = Remote::new() else { return };
    r.f.git(&r.f.repo, &["tag", "v1"]);
    done(r.op(GitOp::TagPush { remote: "origin".into(), name: "v1".into() }));
    assert_eq!(r.there("v1"), r.f.head());
    let delete = GitOp::RemoteTagDelete { remote: "origin".into(), name: "v1".into() };
    assert!(matches!(need(r.op(delete.clone())), OpNeed::RemoteDelete { .. }));
    assert_eq!(r.there("v1"), r.f.head(), "nothing changed before the answer");
    done(r.answer(delete, OpAnswer::Yes));
    assert!(!r.f.git_try(&r.bare, &["rev-parse", "--verify", "-q", "refs/tags/v1"]));
    r.f.git(&r.f.repo, &["push", "-q", "origin", "main:old"]);
    let delete = GitOp::RemoteBranchDelete { remote: "origin".into(), name: "old".into() };
    need(r.op(delete.clone()));
    done(r.answer(delete, OpAnswer::Yes));
    assert!(!r.f.git_try(&r.bare, &["rev-parse", "--verify", "-q", "refs/heads/old"]));
    assert!(!r.f.git_try(&r.f.repo, &["rev-parse", "--verify", "-q", "refs/remotes/origin/old"]));
    // Pruning takes away what is gone there.
    r.f.git(&r.other, &["push", "-q", "origin", "main:gone"]);
    done(r.op(GitOp::Fetch { remote: Some("origin".into()) }));
    r.f.git(&r.other, &["push", "-q", "origin", "--delete", "gone"]);
    done(r.op(GitOp::Prune { remote: "origin".into() }));
    assert!(!r.f.git_try(&r.f.repo, &["rev-parse", "--verify", "-q", "refs/remotes/origin/gone"]));
}

/// A host that refuses every request without a sign-in, counting them.
fn refusing_host() -> (u16, std::sync::Arc<AtomicUsize>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    let count = std::sync::Arc::new(AtomicUsize::new(0));
    let seen = std::sync::Arc::clone(&count);
    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let mut stream = stream;
            let mut buf = [0u8; 4096];
            let _ = stream.read(&mut buf);
            seen.fetch_add(1, Ordering::SeqCst);
            let _ = stream.write_all(
                b"HTTP/1.1 401 Unauthorized\r\nWWW-Authenticate: Basic realm=\"x\"\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
            );
        }
    });
    (port, count)
}

#[test]
fn a_missing_sign_in_asks_nothing_and_nothing_tries_again() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    let (port, requests) = refusing_host();
    // The user's own helper notes how it is asked.
    let log = f.tmp.path().join("helper.log");
    let helper = format!(
        "!f() {{ echo \"$1 interactive=$GCM_INTERACTIVE\" >> '{}'; }}; f",
        log.display().to_string().replace('\\', "/")
    );
    let config = f.tmp.path().join("gitconfig");
    let mut own = std::fs::read_to_string(&config).unwrap();
    own.push_str(&format!("[credential]\n\thelper = \"{}\"\n", helper.replace('"', "\\\"")));
    std::fs::write(&config, own).unwrap();
    f.git(&f.repo, &["remote", "add", "origin", &format!("http://127.0.0.1:{port}/o/r.git")]);
    let refused = failed(f.op(&id, GitOp::Fetch { remote: None }));
    assert_eq!(refused.code, "authNeeded", "{refused:?}");
    let asked = std::fs::read_to_string(&log).unwrap();
    assert_eq!(asked.lines().collect::<Vec<_>>(), ["get interactive=never"], "one question, never interactive");
    assert!(requests.load(Ordering::SeqCst) <= 2, "nothing tried again: {}", requests.load(Ordering::SeqCst));
    // The failure names the sign-in that is missing, and no other account.
    assert!(refused.subject.is_none() || refused.subject.as_deref() == Some(&format!("127.0.0.1:{port}")[..]));
}

#[test]
fn a_clone_goes_into_the_empty_folder_or_a_new_one_and_a_stopped_one_leaves_nothing() {
    let Some(r) = Remote::new() else { return };
    let url = r.bare.to_str().unwrap().to_string();
    // An empty project folder takes the clone itself.
    let empty = r.f.tmp.path().join("empty");
    std::fs::create_dir(&empty).unwrap();
    let project = r.f.store_project("p2", &empty);
    let events = quiet();
    let made = crate::git::net::clone(&r.f.rt, &r.f.view, &project.id, &url, None, &events).unwrap();
    let OpResult::Done { detail, .. } = made else { panic!("{made:?}") };
    assert_eq!(detail.brief.head.branch.as_deref(), Some("main"));
    assert!(empty.join(".git").is_dir() && empty.join("src/lib.rs").is_file());
    // A folder with files gets a new folder named after the repository; one of that name is taken.
    let made = crate::git::net::clone(&r.f.rt, &r.f.view, &r.f.project.id, &url, None, &events).unwrap();
    assert!(matches!(made, OpResult::Done { .. }));
    assert!(r.f.repo.join("remote").join(".git").is_dir());
    let taken = crate::git::net::clone(&r.f.rt, &r.f.view, &r.f.project.id, &url, None, &events);
    assert_eq!(code(taken).as_deref(), Some("nameTaken"));
    // One that cannot be reached leaves nothing behind.
    let gone = r.f.tmp.path().join("nowhere.git");
    let failed = crate::git::net::clone(&r.f.rt, &r.f.view, &r.f.project.id, gone.to_str().unwrap(), None, &events);
    assert!(matches!(failed.unwrap(), OpResult::Failed { .. }));
    assert!(!r.f.repo.join("nowhere").exists());
    // A stopped one leaves nothing either.
    let stopped_in = r.f.tmp.path().join("stopped");
    std::fs::create_dir(&stopped_in).unwrap();
    let project = r.f.store_project("p3", &stopped_in);
    let rt = std::sync::Arc::clone(&r.f.rt);
    let stop: crate::git::ops::Sink = std::sync::Arc::new(move |e| {
        if let crate::git::views::OpEvent::Started { id, .. } = e {
            rt.git.ops().cancel(id);
        }
    });
    let stopped = crate::git::net::clone(&r.f.rt, &r.f.view, &project.id, &url, None, &stop);
    assert_eq!(code(stopped).as_deref(), Some("cancelled"));
    assert_eq!(std::fs::read_dir(&stopped_in).unwrap().count(), 0);
}

#[test]
fn a_pull_requests_head_is_checked_out_from_the_list() {
    let Some(r) = Remote::new() else { return };
    let head = r.theirs("pr.txt", "pr\n");
    r.f.git(&r.bare, &["update-ref", "refs/pull/57/head", &head]);
    r.f.git(&r.other, &["reset", "-q", "--hard", "HEAD~1"]);
    r.f.git(&r.other, &["push", "-q", "-f", "origin", "main"]);
    // Not listed: nothing to check out.
    let pr = |remote: &str| GitOp::Switch { to: SwitchTarget::Pr { remote: remote.into(), number: 57 } };
    assert_eq!(code(r.op(pr("origin"))).as_deref(), Some("gone"));
    // The original repository as `upstream`, whose own #57 is another request.
    let upstream = r.f.tmp.path().join("upstream.git");
    r.f.git(r.f.tmp.path(), &["clone", "-q", "--bare", r.bare.to_str().unwrap(), upstream.to_str().unwrap()]);
    r.f.git(&r.other, &["commit", "-q", "--allow-empty", "-m", "upstream's 57"]);
    let theirs = r.f.git(&r.other, &["rev-parse", "HEAD"]);
    r.f.git(&r.other, &["push", "-q", upstream.to_str().unwrap(), "HEAD:refs/pull/57/head"]);
    r.f.git(&r.f.repo, &["remote", "add", "upstream", upstream.to_str().unwrap()]);
    let checkout = r.f.open(&r.id).unwrap().checkout;
    for remote in ["origin", "upstream"] {
        crate::git::prs::keep_for_tests(
            &r.f.rt,
            &checkout,
            57,
            remote,
            "feature",
            false,
            monolith_core::HostKind::Github,
        );
    }
    assert_eq!(
        code(r.op(GitOp::Switch { to: SwitchTarget::Pr { remote: "fork".into(), number: 57 } })).as_deref(),
        Some("gone")
    );
    done(r.op(pr("upstream")));
    assert_eq!((r.f.git(&r.f.repo, &["branch", "--show-current"]), r.f.head()), ("pr/upstream/57".to_string(), theirs));
    assert_eq!(r.f.git(&r.f.repo, &["config", "branch.pr/upstream/57.remote"]), "upstream");
    done(r.op(pr("origin")));
    assert_eq!((r.f.git(&r.f.repo, &["branch", "--show-current"]), r.f.head()), ("pr/57".to_string(), head.clone()));
    assert_eq!(r.f.git(&r.f.repo, &["config", "branch.pr/57.merge"]), "refs/pull/57/head");
    // A fix of the user's own on it: checked out again later, the branch keeps it.
    r.f.write("fix.txt", "fix\n");
    let fix = r.f.commit(&r.f.repo, "my fix");
    r.f.git(&r.f.repo, &["switch", "-q", "main"]);
    done(r.op(pr("origin")));
    assert_eq!((r.f.git(&r.f.repo, &["branch", "--show-current"]), r.f.head()), ("pr/57".to_string(), fix.clone()));
    // Pushed, it goes to a branch of its name: the request's head is the host's own.
    done(r.op(GitOp::Push));
    assert_eq!(r.there("refs/heads/pr/57"), fix);
    assert!(!r.f.git_try(&r.bare, &["rev-parse", "--verify", "-q", "refs/heads/refs/pull/57/head"]));
    assert_eq!(r.f.git(&r.f.repo, &["config", "branch.pr/57.merge"]), "refs/pull/57/head", "it follows the request");
}

#[test]
fn the_background_fetch_is_off_by_default_and_quiet_when_on() {
    use crate::git::fetcher::Fetched;
    use crate::settings::{SettingKey, flag};
    let Some(r) = Remote::new() else { return };
    assert!(!flag(&r.f.rt.store, SettingKey::GitBackgroundFetch), "off unless the user turns it on");
    let theirs = r.theirs("t.txt", "t\n");
    let fetcher = crate::git::fetcher::Fetcher::default();
    let o = r.f.open(&r.id).unwrap();
    assert_eq!(fetcher.fetch(&r.f.rt, &o), Fetched::Done);
    assert_eq!(r.f.git(&r.f.repo, &["rev-parse", "origin/main"]), theirs);
    assert_eq!(fetcher.fetch(&r.f.rt, &o), Fetched::Skipped, "not again within five minutes");
    // Something of the user's runs there: it waits.
    let other = crate::git::fetcher::Fetcher::default();
    let held = r.f.rt.git.begin(&o.checkout.roots, &[Class::Net]).unwrap();
    assert_eq!(other.fetch(&r.f.rt, &o), Fetched::Skipped);
    drop(held);
    // A refused sign-in is the repository's red line, and it stays out until the user's own run
    // signs in; nothing is asked.
    let (port, requests) = refusing_host();
    r.f.git(&r.f.repo, &["remote", "set-url", "origin", &format!("http://127.0.0.1:{port}/o/r.git")]);
    let refused = crate::git::fetcher::Fetcher::default();
    let o = r.f.open(&r.id).unwrap();
    assert_eq!(refused.fetch(&r.f.rt, &o), Fetched::SignIn);
    let asked = requests.load(Ordering::SeqCst);
    assert_eq!(refused.fetch(&r.f.rt, &o), Fetched::Skipped);
    assert_eq!(requests.load(Ordering::SeqCst), asked, "nothing tried again");
    refused.signed_in(&o);
    // The user's own run that the remote refused after the sign-in (behind) signed in there.
    let fetcher = r.f.rt.git.fetcher();
    assert_eq!(fetcher.fetch(&r.f.rt, &o), Fetched::SignIn);
    assert!(fetcher.is_out(&o));
    r.f.git(&r.f.repo, &["remote", "set-url", "origin", r.bare.to_str().unwrap()]);
    r.theirs("u.txt", "u\n");
    r.f.git(&r.f.repo, &["fetch", "-q"]);
    r.f.write("mine.txt", "mine\n");
    r.f.commit(&r.f.repo, "mine");
    assert_eq!(failed(r.op(GitOp::Push)).code, "behind");
    let o = r.f.open(&r.id).unwrap();
    assert!(!fetcher.is_out(&o), "the background may fetch there again");
    // A program of the repository the user did not accept keeps it off.
    let hook = r.f.repo.join(".git").join("hooks").join("reference-transaction");
    std::fs::create_dir_all(hook.parent().unwrap()).unwrap();
    std::fs::write(&hook, "#!/bin/sh\nexit 0\n").unwrap();
    r.f.git(&r.f.repo, &["remote", "set-url", "origin", r.bare.to_str().unwrap()]);
    let o = r.f.open(&r.id).unwrap();
    assert_eq!(crate::git::fetcher::Fetcher::default().fetch(&r.f.rt, &o), Fetched::Skipped);
}

/// The names the Programs question lists, and the SHA-256 of each.
fn programs_asked(r: Result<OpResult, CommandError>) -> (Vec<String>, Vec<String>) {
    let asked = need(r);
    let OpNeed::Programs { items } = asked else { panic!("{asked:?}") };
    items.into_iter().map(|i| (i.name, i.sha)).unzip()
}

#[test]
fn every_operation_that_reaches_a_remote_asks_about_its_programs_first() {
    let Some(r) = Remote::new() else { return };
    let head = r.theirs("pr.txt", "pr\n");
    r.f.git(&r.bare, &["update-ref", "refs/pull/57/head", &head]);
    let checkout = r.f.open(&r.id).unwrap().checkout;
    crate::git::prs::keep_for_tests(
        &r.f.rt,
        &checkout,
        57,
        "origin",
        "feature",
        false,
        monolith_core::HostKind::Github,
    );
    r.f.git(&r.f.repo, &["tag", "v1"]);
    // What an agent can write into the repository's settings: git would run it to fetch.
    let log = r.f.tmp.path().join("ran.log");
    let planted = format!("echo ran >> '{}'; git-upload-pack", log.display().to_string().replace('\\', "/"));
    r.f.git(&r.f.repo, &["config", "remote.origin.uploadpack", &planted]);
    for op in [
        GitOp::Fetch { remote: None },
        GitOp::Prune { remote: "origin".into() },
        GitOp::Pull,
        GitOp::Push,
        GitOp::TagPush { remote: "origin".into(), name: "v1".into() },
        GitOp::RemoteBranchDelete { remote: "origin".into(), name: "main".into() },
        GitOp::Switch { to: SwitchTarget::Pr { remote: "origin".into(), number: 57 } },
        GitOp::SubmoduleUpdate { paths: vec!["lib".into()] },
    ] {
        let (names, _) = programs_asked(r.op(op.clone()));
        assert_eq!(names, ["remote.origin.uploadpack"], "{op:?}");
    }
    assert!(!log.exists(), "nothing ran");
    // Allowed, it runs as git's own.
    let (_, shas) = programs_asked(r.op(GitOp::Pull));
    done(r.answer(GitOp::Pull, OpAnswer::Programs { shas }));
    assert!(log.exists());
}

/// A repository on `main` with the submodule `lib` (a repository on disk), checked out.
fn with_submodule(f: &Fixture) -> PathBuf {
    let lib = f.tmp.path().join("lib");
    f.init(&lib);
    let config = f.tmp.path().join("gitconfig");
    let own = std::fs::read_to_string(&config).unwrap() + "[protocol \"file\"]\n\tallow = always\n";
    std::fs::write(&config, own).unwrap();
    f.git(&f.repo, &["submodule", "add", "-q", "--", lib.to_str().unwrap(), "lib"]);
    f.commit(&f.repo, "lib");
    lib
}

#[test]
fn an_update_of_submodules_asks_about_what_it_would_run_in_them() {
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    with_submodule(&f);
    let log = f.tmp.path().join("ran.log");
    let to = log.display().to_string().replace('\\', "/");
    let update = GitOp::SubmoduleUpdate { paths: vec!["lib".into()] };
    // The superproject's own settings: a command in place of the checkout.
    f.git(&f.repo, &["config", "submodule.lib.update", &format!("!echo ran >> '{to}'; :")]);
    assert_eq!(programs_asked(f.op(&id, update.clone())).0, ["submodule.lib.update"]);
    f.git(&f.repo, &["config", "--unset", "submodule.lib.update"]);
    // A hook and a setting of the submodule's own, also once it is not checked out: the update
    // takes up its git folder again.
    let kept = f.repo.join(".git").join("modules").join("lib");
    std::fs::create_dir_all(kept.join("hooks")).unwrap();
    std::fs::write(kept.join("hooks").join("post-checkout"), format!("#!/bin/sh\necho hook >> '{to}'\n")).unwrap();
    f.git(
        &f.repo.join("lib"),
        &["config", "remote.origin.uploadpack", &format!("echo ran >> '{to}'; git-upload-pack")],
    );
    let asked = |f: &Fixture| {
        let (mut names, _) = programs_asked(f.op(&id, update.clone()));
        names.sort();
        names
    };
    assert_eq!(asked(&f), ["lib: post-checkout", "lib: remote.origin.uploadpack"]);
    f.git(&f.repo, &["submodule", "deinit", "-q", "-f", "lib"]);
    assert!(!f.repo.join("lib").join(".git").exists() && kept.is_dir());
    assert_eq!(asked(&f), ["lib: post-checkout", "lib: remote.origin.uploadpack"]);
    assert!(!log.exists(), "nothing ran");
    // In a trusted project its hooks are accepted at first sight, as the superproject's are; what
    // its settings name is asked about still.
    f.trust();
    assert_eq!(asked(&f), ["lib: remote.origin.uploadpack"]);
    // Allowed where they are, the update runs them.
    let (_, shas) = programs_asked(f.op(&id, update.clone()));
    done(f.answer(&id, update.clone(), OpAnswer::Programs { shas }));
    assert!(f.repo.join("lib").join(".git").exists());
    assert_eq!(std::fs::read_to_string(&log).unwrap(), "hook\n");
    let superproject = f.open(&id).unwrap().checkout;
    assert!(crate::git::programs::accepted(&f.rt, &superproject).is_empty(), "none of them is the superproject's");
    // Accepted in the submodule's own record: the next update asks nothing.
    done(f.op(&id, update));
}
