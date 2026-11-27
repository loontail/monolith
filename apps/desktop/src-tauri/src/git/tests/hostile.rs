//! A repository made to attack whoever opens it: its settings name a program wherever git
//! could run one, every hook is there, its names and refs look like options and patterns, its
//! messages carry terminal sequences. Every read the views make runs none of it
//! (docs/design/redesign/git.md G6, G12, 6.5, 6.10).

use std::io::Write as _;

use monolith_core::RootId;
use monolith_core::workspace::RootKind;
use monolith_workspace::RootSpec;

use super::*;
use crate::git::views::{BlobSide, DiffSource, GraphChunk, RefsView};

/// Every hook name git knows.
const HOOKS: &[&str] = &[
    "applypatch-msg",
    "pre-applypatch",
    "post-applypatch",
    "pre-commit",
    "pre-merge-commit",
    "prepare-commit-msg",
    "commit-msg",
    "post-commit",
    "pre-rebase",
    "post-checkout",
    "post-merge",
    "pre-push",
    "pre-receive",
    "update",
    "proc-receive",
    "post-receive",
    "post-update",
    "reference-transaction",
    "push-to-checkout",
    "pre-auto-gc",
    "post-rewrite",
    "sendemail-validate",
    "fsmonitor-watchman",
    "post-index-change",
];

/// What a program the repository names leaves behind when it runs.
struct Trap {
    log: PathBuf,
}

impl Trap {
    fn new(f: &Fixture) -> Trap {
        Trap { log: f.tmp.path().join("ran.log") }
    }

    /// A shell line that notes `what` (git runs these through its `sh`).
    fn line(&self, what: &str) -> String {
        format!("echo {what} >> \"{}\"", self.log.display().to_string().replace('\\', "/"))
    }

    /// The same for a filter or a converter: what it is given comes out.
    fn pass(&self, what: &str) -> String {
        format!("{}; cat", self.line(what))
    }

    /// What ran so far.
    fn ran(&self) -> String {
        std::fs::read_to_string(&self.log).unwrap_or_default()
    }

    /// Settings of the repository at `dir` (its own config file) that name programs everywhere.
    fn arm(&self, f: &Fixture, dir: &Path, extra: &Path) {
        let set = |key: &str, value: &str| f.git(dir, &["config", key, value]);
        for (key, value) in [
            ("core.fsmonitor", self.line("core.fsmonitor")),
            ("core.pager", self.line("core.pager")),
            ("pager.log", self.line("pager.log")),
            ("pager.diff", self.line("pager.diff")),
            ("core.editor", self.line("core.editor")),
            ("sequence.editor", self.line("sequence.editor")),
            ("core.sshCommand", self.line("core.sshCommand")),
            ("core.gitProxy", self.line("core.gitProxy")),
            ("core.askPass", self.line("core.askPass")),
            ("credential.helper", format!("!{}", self.line("credential.helper"))),
            ("gpg.program", self.line("gpg.program")),
            ("gpg.ssh.program", self.line("gpg.ssh.program")),
            ("gpg.x509.program", self.line("gpg.x509.program")),
            ("log.showSignature", "true".into()),
            ("diff.external", self.line("diff.external")),
            ("diff.evil.command", self.line("diff.evil.command")),
            ("diff.evil.textconv", self.pass("diff.evil.textconv")),
            ("filter.evil.clean", self.pass("filter.evil.clean")),
            ("filter.evil.smudge", self.pass("filter.evil.smudge")),
            ("filter.evil.required", "true".into()),
            ("merge.evil.driver", self.line("merge.evil.driver")),
            ("uploadpack.packObjectsHook", self.line("uploadpack.packObjectsHook")),
            ("remote.origin.uploadpack", self.line("remote.origin.uploadpack")),
            ("remote.origin.url", "ext::sh -c touch% pwned".into()),
            ("protocol.allow", "always".into()),
            ("core.untrackedCache", "true".into()),
            ("status.showUntrackedFiles", "all".into()),
            ("gc.auto", "1".into()),
        ] {
            set(key, &value);
        }
        // A file it includes names a process filter and a converter of their own.
        let include = extra.display().to_string().replace('\\', "/");
        std::fs::write(
            extra,
            format!(
                "[filter \"more\"]\n\tprocess = \"{}\"\n\trequired = true\n[diff \"more\"]\n\ttextconv = \"{}\"\n",
                self.line("filter.more.process").replace('"', "\\\""),
                self.pass("diff.more.textconv").replace('"', "\\\""),
            ),
        )
        .unwrap();
        set("include.path", &include);
    }

    /// Every hook in a hooks folder.
    fn hooks(&self, folder: &Path) {
        std::fs::create_dir_all(folder).unwrap();
        for name in HOOKS {
            std::fs::write(folder.join(name), format!("#!/bin/sh\n{}\n", self.line(name))).unwrap();
        }
    }
}

/// Every read a view makes of a checkout, from the list to the blame of a commit.
fn read_everything(f: &Fixture, id: &str, root: &RootId) -> (RepoDetail, RefsView, Vec<GraphChunk>) {
    let o = f.open(id).unwrap();
    f.detail_at(id, RepoLevel::Brief).unwrap();
    let detail = f.detail(id);
    let refs = read::refs(&f.rt, &f.view, &o).unwrap();
    let tips: Vec<String> = refs.tips.iter().map(|t| t.oid.clone()).collect();
    let mut chunks = Vec::new();
    read::graph(&f.rt, &o, &tips, 0, 500, &mut |c| {
        chunks.push(c);
        true
    })
    .unwrap();
    read::find(&o, "subject").unwrap();
    let diff = |source: DiffSource| drop(read::file_diff(&f.rt, &f.view, id, &source, None));
    let blob = |side: BlobSide| drop(read::blob_bytes(&f.rt, &f.view, id, &side));
    for row in chunks.iter().flat_map(|c| &c.rows) {
        let view = read::commit_view(&o, &row.id).unwrap();
        for file in &view.files {
            diff(DiffSource::Commit { id: row.id.clone(), path: file.path.clone(), from: file.from.clone() });
            blob(BlobSide::Commit { id: row.id.clone(), path: file.path.clone() });
        }
        // Every driver's file is blamed in the work tree below; one per commit here.
        if let Some(file) = view.files.first() {
            drop(read::blame(&f.rt, &f.view, id, &file.path, Some(&row.id)));
            drop(read::history(&f.rt, &f.view, id, &file.path, Some(&row.id), 0));
        }
    }
    for file in &detail.files {
        let path = file.path.clone();
        let from = file.from.clone();
        if file.untracked {
            diff(DiffSource::Untracked { path: path.clone() });
        } else {
            diff(DiffSource::Work { path: path.clone(), from: from.clone() });
            diff(DiffSource::Unstaged { path: path.clone(), from: from.clone() });
            diff(DiffSource::Staged { path: path.clone(), from });
            blob(BlobSide::Index { path: path.clone() });
            blob(BlobSide::Head { path: path.clone() });
            drop(read::blame(&f.rt, &f.view, id, &path, None));
            drop(read::history(&f.rt, &f.view, id, &path, None, 0));
            drop(read::conflict(&f.rt, &f.view, id, &path));
        }
        drop(read::locate(&f.rt, &f.view, root, &path));
    }
    for stash in &refs.stashes {
        let view = read::commit_view(&o, &stash.oid).unwrap();
        for file in &view.files {
            diff(DiffSource::Stash { oid: stash.oid.clone(), path: file.path.clone(), from: None });
            blob(BlobSide::Stash { oid: stash.oid.clone(), path: file.path.clone() });
        }
    }
    (detail, refs, chunks)
}

#[test]
fn no_read_runs_what_a_hostile_repository_names() {
    let Some(f) = fixture() else { return };
    let trap = Trap::new(&f);
    // A submodule whose own settings and attributes name programs too.
    let lib = f.tmp.path().join("lib");
    f.init(&lib);
    std::fs::write(lib.join(".gitattributes"), "* filter=evil diff=evil\n").unwrap();
    f.commit(&lib, "attributes");
    let url = lib.display().to_string();
    f.git(&f.repo, &["-c", "protocol.file.allow=always", "submodule", "add", "-q", &url, "vendor/lib"]);
    // History: attributes on every file, a stash, a branch and a tag that look like options, a
    // commit whose tree holds names no Windows folder can, and a message with a terminal's colours.
    f.write(".gitattributes", "* filter=evil diff=evil merge=evil\n*.md filter=more diff=more\n");
    f.write("README.md", "# readme\n");
    f.write("[a].txt", "pattern\n");
    f.write("-p.txt", "option\n");
    let first = f.commit(&f.repo, "\u{1b}[31mred\u{1b}[0m subject \u{202e}txt.exe");
    f.write("src/lib.rs", "pub fn f() { 1 }\n");
    f.write("stashed.txt", "untracked\n");
    f.git(&f.repo, &["stash", "push", "-q", "--include-untracked"]);
    let blob = f.git(&f.repo, &["hash-object", "-w", "README.md"]);
    let names = ["*", ":(top)a", "con.txt", "a:b", "x?y", "-n"];
    let tree: String = names.iter().map(|n| format!("100644 blob {blob}\t{n}\n")).collect();
    let odd_tree = {
        let mut child = Command::new(&f.exe)
            .args(["mktree"])
            .current_dir(&f.repo)
            .env_clear()
            .envs(f.env.iter().map(|(k, v)| (k.as_str(), v.as_str())))
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        child.stdin.take().unwrap().write_all(tree.as_bytes()).unwrap();
        String::from_utf8(child.wait_with_output().unwrap().stdout).unwrap().trim().to_string()
    };
    let odd = f.git(&f.repo, &["commit-tree", &odd_tree, "-p", &first, "-m", "names no folder can hold"]);
    for name in ["refs/heads/--output=x", "refs/heads/-x", "refs/tags/-t", "refs/heads/odd"] {
        f.git(&f.repo, &["update-ref", name, &odd]);
    }
    // Now the traps.
    trap.arm(&f, &f.repo, &f.tmp.path().join("extra.inc"));
    trap.hooks(&f.repo.join(".git").join("hooks"));
    let lib_git = f.repo.join(".git").join("modules").join("vendor").join("lib");
    trap.arm(&f, &f.repo.join("vendor").join("lib"), &f.tmp.path().join("lib-extra.inc"));
    trap.hooks(&lib_git.join("hooks"));
    assert_eq!(trap.ran(), "", "the setup ran nothing");
    // Changes of the same size, so git has to compare their content, and an untracked file.
    f.write("README.md", "# README\n");
    f.write("src/lib.rs", "pub fn g() {}\n");
    f.write("new.txt", "new\n");
    std::fs::write(f.repo.join("vendor").join("lib").join("src").join("lib.rs"), "pub fn g() {}\n").unwrap();

    let list = f.list();
    let id = row(&list, RepoKind::Root).id;
    let sub = row(&list, RepoKind::Submodule).id;
    let spec = RootSpec { kind: RootKind::Project, path: f.repo.clone(), scope: "s".into(), read_only: false };
    let root = f.view.ws.add_root(spec).unwrap().id;
    let (detail, refs, chunks) = read_everything(&f, &id, &root);
    read_everything(&f, &sub, &root);
    assert_eq!(trap.ran(), "", "a read ran a program of the repository");

    // It reads what is there all the same.
    let paths: Vec<&str> = detail.files.iter().map(|c| c.path.as_str()).collect();
    for path in ["README.md", "src/lib.rs", "new.txt"] {
        assert!(paths.contains(&path), "{path} in {paths:?}");
    }
    let locals: Vec<&str> = refs.locals.iter().map(|l| l.name.as_str()).collect();
    for name in ["--output=x", "-x", "odd", "main"] {
        assert!(locals.contains(&name), "{name} in {locals:?}");
    }
    assert!(refs.tags.iter().any(|t| t.name == "-t"), "{:?}", refs.tags);
    assert_eq!(refs.stashes.len(), 1);
    let o = f.open(&id).unwrap();
    let files: Vec<String> = read::commit_view(&o, &odd).unwrap().files.into_iter().map(|c| c.path).collect();
    for name in names {
        assert!(files.iter().any(|p| p == name), "{name} in {files:?}");
    }
    // Messages are text as they were written: the views show what is hidden as tokens.
    let subjects: Vec<&str> = chunks.iter().flat_map(|c| &c.rows).map(|r| r.subject.as_str()).collect();
    assert!(subjects.contains(&"\u{1b}[31mred\u{1b}[0m subject \u{202e}txt.exe"), "{subjects:?}");

    // A trusted project accepts its hooks for writes; its reads still run nothing.
    f.trust();
    read_everything(&f, &id, &root);
    read_everything(&f, &sub, &root);
    assert_eq!(trap.ran(), "", "a read of a trusted project ran a program of the repository");
    assert!(!f.repo.join("pwned").exists());
}

#[test]
fn names_that_look_like_patterns_or_options_are_taken_by_their_own_name() {
    use crate::git::views::{ChangeGroup, DiscardFile, OpAnswer};
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    // `[a].txt` read as a pattern takes `a.txt`; `--all` read as an option, everything.
    let names = ["[a].txt", "-p.txt", "--all", "sub/-n"];
    for name in names.iter().chain(&["a.txt", "b.txt"]) {
        f.write(name, "one\n");
    }
    let group = |f: &Fixture, g: ChangeGroup| -> Vec<String> {
        let mut paths: Vec<String> = f.detail(&id).files.into_iter().filter(|c| c.group == g).map(|c| c.path).collect();
        paths.sort();
        paths
    };
    let done = |r: Result<OpResult, CommandError>| match r.unwrap() {
        OpResult::Done { .. } => {}
        other => panic!("{other:?}"),
    };
    for name in names {
        done(f.op(&id, GitOp::Stage { paths: vec![name.into()] }));
        let staged = DiffSource::Staged { path: name.into(), from: None };
        assert_eq!(read::file_diff(&f.rt, &f.view, &id, &staged, None).unwrap().hunks.len(), 1, "{name}");
    }
    assert_eq!(group(&f, ChangeGroup::Staged), ["--all", "-p.txt", "[a].txt", "sub/-n"]);
    for name in ["[a].txt", "--all"] {
        done(f.op(&id, GitOp::Unstage { paths: vec![name.into()] }));
    }
    assert_eq!(group(&f, ChangeGroup::Staged), ["-p.txt", "sub/-n"]);
    done(f.op(&id, GitOp::Commit { message: "odd names".into(), amend: false, skip_hooks: false }));
    assert_eq!(f.git(&f.repo, &["show", "--format=", "--name-only", "HEAD"]), "-p.txt\nsub/-n");
    // Read back from the commit, changed in the work tree and discarded again.
    assert_eq!(read::blame(&f.rt, &f.view, &id, "-p.txt", None).unwrap().lines.len(), 1);
    assert_eq!(read::history(&f.rt, &f.view, &id, "-p.txt", None, 0).unwrap().rows.len(), 1);
    let head = BlobSide::Head { path: "-p.txt".into() };
    assert_eq!(read::blob_bytes(&f.rt, &f.view, &id, &head).unwrap().0, b"one\n");
    f.write("-p.txt", "two\n");
    f.write("b.txt", "two\n");
    let file = DiscardFile { path: "-p.txt".into(), from: None, group: ChangeGroup::Unstaged, untracked: false };
    let op = GitOp::Discard { files: vec![file] };
    assert!(matches!(f.op(&id, op.clone()).unwrap(), OpResult::Need { .. }));
    done(f.answer(&id, op, OpAnswer::Yes));
    assert_eq!(std::fs::read_to_string(f.repo.join("-p.txt")).unwrap(), "one\n");
    assert_eq!(std::fs::read_to_string(f.repo.join("b.txt")).unwrap(), "two\n", "only the file named");
}

/// A repository made on a system that tells case apart tracks `README.md` and `readme.md`. A
/// folder here holds one file for both (git wrote the second over the first), so status shows one
/// of the names changed for good. Each name is read, staged, unstaged, discarded and taken back by
/// its own name, the other keeps its own entry, and the Files tree and a file tab show the one file
/// there is.
#[test]
fn names_that_differ_only_in_case_are_each_taken_by_their_own_name() {
    use crate::git::views::{ChangeGroup, DiscardFile, OpAnswer};
    let Some(f) = fixture() else { return };
    let id = f.root_id();
    let blob = |text: &str| {
        let file = f.tmp.path().join("blob.txt");
        std::fs::write(&file, text).unwrap();
        f.git(&f.repo, &["hash-object", "-w", &file.display().to_string()])
    };
    let sides = [("README.md", "upper\n"), ("readme.md", "lower\n")];
    for (name, text) in sides {
        let info = format!("100644,{},{name}", blob(text));
        f.git(&f.repo, &["update-index", "--add", "--cacheinfo", &info]);
    }
    f.git(&f.repo, &["commit", "-q", "-m", "names that clash"]);
    f.git(&f.repo, &["checkout", "--", "README.md", "readme.md"]);
    let disk = |name: &str| std::fs::read_to_string(f.repo.join(name)).unwrap();
    if disk("README.md") != disk("readme.md") {
        // This file system tells case apart: two files, nothing clashes.
        return;
    }
    let shown = disk("README.md");
    let (changed, clean) = if shown == "lower\n" { ("README.md", "readme.md") } else { ("readme.md", "README.md") };
    let unstaged = || -> Vec<String> {
        let files = f.detail(&id).files.into_iter();
        files.filter(|c| c.group == ChangeGroup::Unstaged).map(|c| c.path).collect()
    };
    let index = || f.git(&f.repo, &["ls-files", "--stage"]);
    let done = |r: Result<OpResult, CommandError>| match r.unwrap() {
        OpResult::Done { .. } => {}
        other => panic!("{other:?}"),
    };
    assert_eq!(unstaged(), [changed]);
    // Each name has its own sides, and the diff of the changed one is its own.
    for (name, text) in sides {
        for side in [BlobSide::Head { path: name.into() }, BlobSide::Index { path: name.into() }] {
            assert_eq!(read::blob_bytes(&f.rt, &f.view, &id, &side).unwrap().0, text.as_bytes(), "{name}");
        }
    }
    let diff = read::file_diff(&f.rt, &f.view, &id, &DiffSource::Unstaged { path: changed.into(), from: None }, None);
    assert_eq!(diff.unwrap().hunks.len(), 1);
    // Staged by its name: its entry takes what the file holds, the other keeps its own.
    let before = index();
    done(f.op(&id, GitOp::Stage { paths: vec![changed.into()] }));
    assert!(unstaged().is_empty());
    let entries = index();
    assert!(entries.lines().any(|l| l.ends_with(&format!("\t{clean}")) && before.contains(l)), "{entries}");
    done(f.op(&id, GitOp::Unstage { paths: vec![changed.into()] }));
    assert_eq!((index(), unstaged()), (before.clone(), vec![changed.to_string()]));
    // Discarded by its name: the one file takes that name's version, and the other name is the
    // changed one now. Undo puts back what the file held.
    let file = DiscardFile { path: changed.into(), from: None, group: ChangeGroup::Unstaged, untracked: false };
    let op = GitOp::Discard { files: vec![file] };
    assert!(matches!(f.op(&id, op.clone()).unwrap(), OpResult::Need { .. }));
    done(f.answer(&id, op, OpAnswer::Yes));
    assert_ne!(disk(changed), shown);
    assert_eq!((index(), unstaged()), (before.clone(), vec![clean.to_string()]));
    done(f.op(&id, GitOp::Undo));
    assert_eq!((disk(changed), index(), unstaged()), (shown.clone(), before, vec![changed.to_string()]));
    // The Files tree lists the one file there is; a tab of either name reads it.
    let spec = RootSpec { kind: RootKind::Project, path: f.repo.clone(), scope: "s".into(), read_only: false };
    let root = f.view.ws.add_root(spec).unwrap().id;
    let listed = f.view.ws.list(&root, "").unwrap().entries;
    assert_eq!(listed.iter().filter(|e| e.name.eq_ignore_ascii_case("readme.md")).count(), 1, "{listed:?}");
    for (name, _) in sides {
        assert_eq!(f.view.ws.read_text(&root, name, None).unwrap().text, shown, "{name}");
    }
}
