//! The guard against the hostile corpus: junctions,
//! symbolic links, hard links to credential files, 8.3 aliases, alternate data streams,
//! device names, UNC paths, long paths, mixed case, traversal, the data root, config folders.
//! Every denied case is tried through every read the service offers. Junctions, shares and
//! 8.3 names are Windows' own; the rest runs on every OS.

#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use common::{DIR_LINK, SECRET, corpus, mklink_j, symlink_dir, symlink_file, write};
#[cfg(windows)]
use common::{raw_junction, short_name};
use monolith_core::RootId;
use monolith_core::workspace::{FsErrorCode, LinkKind, RootKind, RootRefusal};
use monolith_workspace::{RootSpec, Workspace};

/// Every read of `rel` in `root` is refused with `denied`, and nothing of it is listed by
/// its parent.
#[track_caller]
fn denied_everywhere(ws: &Workspace, root: &RootId, rel: &str) {
    assert_eq!(ws.read_text(root, rel, None).err(), Some(FsErrorCode::Denied), "read_text {rel}");
    assert_eq!(ws.read_range(root, rel, 0, 16).err(), Some(FsErrorCode::Denied), "read_range {rel}");
    assert_eq!(ws.stat(root, &[rel.to_string()]).unwrap()[0].as_ref().err(), Some(&FsErrorCode::Denied), "stat {rel}");
    assert_eq!(ws.line_index(root, rel).err(), Some(FsErrorCode::Denied), "line_index {rel}");
    assert_eq!(ws.read_lines(root, rel, 0, 5).err(), Some(FsErrorCode::Denied), "read_lines {rel}");
    assert_eq!(ws.table_page(root, rel, 0, 5).err(), Some(FsErrorCode::Denied), "table_page {rel}");
    assert_eq!(ws.capability(root, rel).err(), Some(FsErrorCode::Denied), "capability {rel}");
    assert_eq!(ws.list(root, rel).err(), Some(FsErrorCode::Denied), "list {rel}");
    assert_eq!(ws.external_target(root, rel).err(), Some(FsErrorCode::Denied), "external_target {rel}");
    let token = ws.root(root).unwrap().file_base.split('/').nth(4).unwrap().to_string();
    assert_eq!(ws.open_token(&token, rel).err(), Some(FsErrorCode::Denied), "open_token {rel}");
}

fn names(ws: &Workspace, root: &RootId, rel: &str) -> Vec<String> {
    ws.list(root, rel).unwrap().entries.into_iter().map(|e| e.name).collect()
}

#[test]
fn ordinary_files_are_served() {
    let c = corpus();
    let r = &c.root.id;
    assert_eq!(c.ws.read_text(r, "ok.txt", None).unwrap().text, "hello\n");
    assert_eq!(c.ws.read_text(r, "src/main.rs", None).unwrap().text, "fn main() {}\n");
    assert_eq!(c.ws.read_range(r, "ok.txt", 1, 3).unwrap(), b"ell");
    assert_eq!(
        c.ws.read_text(r, "notes/.config.json", None).unwrap().text,
        "{\"ordinary\": true}\n",
        "only config folders and the home root deny .config.json"
    );
    let listing = c.ws.list(r, "").unwrap();
    let get = |n: &str| listing.entries.iter().find(|e| e.name == n);
    assert!(get("target").unwrap().ignored && get("app.log").unwrap().ignored);
    assert!(!get("src").unwrap().ignored && !get("ok.txt").unwrap().ignored);
    assert!(get("src").unwrap().is_dir);
    // Folders first.
    assert!(listing.entries.iter().take_while(|e| e.is_dir).count() >= 4);
}

#[test]
fn credential_names_are_denied_in_any_case_and_never_listed() {
    let c = corpus();
    let r = &c.root.id;
    for rel in [
        ".credentials.json",
        ".CREDENTIALS.JSON",
        ".Credentials.Json",
        "sub/.claude.json",
        "sub/.CLAUDE.json",
        "sub/.oauth_refresh.lock",
        "deep/.Credentials.Json.tmp.1",
        "deep/.credentials.json.tmp.1",
    ] {
        denied_everywhere(&c.ws, r, rel);
    }
    assert!(!names(&c.ws, r, "").iter().any(|n| n.eq_ignore_ascii_case(".credentials.json")));
    assert!(names(&c.ws, r, "sub").is_empty());
    assert!(names(&c.ws, r, "deep").is_empty());
}

#[test]
fn junctions_out_of_the_root_are_denied_and_inside_it_allowed() {
    let c = corpus();
    let r = &c.root.id;
    mklink_j(&c.proj.join("jout"), &c.outside);
    mklink_j(&c.proj.join("jhome"), &c.home);
    mklink_j(&c.proj.join("jin"), &c.proj.join("src"));
    for rel in ["jout", "jout/secret.txt", "jhome", "jhome/db/monolith.sqlite", "jhome/attachments/p1/s1/img.txt"] {
        denied_everywhere(&c.ws, r, rel);
    }
    assert_eq!(c.ws.read_text(r, "jin/main.rs", None).unwrap().text, "fn main() {}\n");
    let stat = c.ws.stat(r, &["jin".into(), "jin/main.rs".into()]).unwrap();
    assert_eq!(stat[0].as_ref().unwrap().link, Some(DIR_LINK));
    assert_eq!(stat[1].as_ref().unwrap().link, None);
    // Badged in the listing, never followed.
    let listing = c.ws.list(r, "").unwrap();
    for n in ["jout", "jhome", "jin"] {
        let entry = listing.entries.iter().find(|e| e.name == n).unwrap();
        assert_eq!(entry.link, Some(DIR_LINK), "{n}");
        assert!(entry.is_dir, "{n}");
    }
}

#[cfg(windows)]
#[test]
fn a_link_to_a_share_is_refused_before_anything_follows_it() {
    let c = corpus();
    let r = &c.root.id;
    // A mount point whose stored target is a share. The guard reads the target without
    // following it and refuses: `denied`, where a real open would have answered `notFound`
    // after asking the network.
    match raw_junction(&c.proj.join("unc"), r"\??\UNC\127.0.0.1\monolith-no-such-share\x") {
        Ok(()) => {
            denied_everywhere(&c.ws, r, "unc");
            denied_everywhere(&c.ws, r, "unc/file.txt");
        }
        Err(e) => panic!("cannot store a share target in a mount point: {e}"),
    }
    // A chain: a local junction to a folder that holds the share link.
    let hop = c.outside.join("hop");
    std::fs::create_dir_all(&hop).unwrap();
    raw_junction(&hop.join("unc2"), r"\??\UNC\127.0.0.1\monolith-no-such-share\y").unwrap();
    mklink_j(&c.proj.join("jhop"), &hop);
    denied_everywhere(&c.ws, r, "jhop/unc2/file.txt");
}

#[test]
fn symbolic_links_out_of_the_root_are_denied() {
    let c = corpus();
    let r = &c.root.id;
    let file = symlink_file(&c.outside.join("secret.txt"), &c.proj.join("sout.txt"));
    let dir = symlink_dir(&c.outside, &c.proj.join("sdir"));
    #[cfg(windows)]
    let unc = symlink_file(std::path::Path::new(r"\\127.0.0.1\monolith-no-such-share\x"), &c.proj.join("sunc.txt"));
    let rel = symlink_file(&std::path::Path::new("..").join("outside").join("secret.txt"), &c.proj.join("srel.txt"));
    if file.is_err() && dir.is_err() {
        // Creating symbolic links needs Developer Mode or an elevated token; the junction
        // tests cover the same walk.
        eprintln!("skipped: this account cannot create symbolic links ({:?})", file.err());
        return;
    }
    for rel_path in ["sout.txt", "sdir", "sdir/secret.txt", "srel.txt"] {
        denied_everywhere(&c.ws, r, rel_path);
    }
    #[cfg(windows)]
    if unc.is_ok() {
        denied_everywhere(&c.ws, r, "sunc.txt");
    }
    let _ = rel;
    symlink_file(&c.proj.join("ok.txt"), &c.proj.join("sin.txt")).unwrap();
    assert_eq!(c.ws.read_text(r, "sin.txt", None).unwrap().text, "hello\n");
    assert_eq!(c.ws.stat(r, &["sin.txt".into()]).unwrap()[0].as_ref().unwrap().link, Some(LinkKind::Symlink));
}

#[test]
fn hard_links_to_protected_files_are_denied() {
    let c = corpus();
    let r = &c.root.id;
    std::fs::hard_link(c.user.join(".claude").join(".credentials.json"), c.proj.join("notes.txt")).unwrap();
    std::fs::hard_link(c.home.join("db").join("monolith.sqlite"), c.proj.join("db-copy.bin")).unwrap();
    std::fs::hard_link(c.proj.join(".credentials.json"), c.proj.join("src").join("innocent.rs")).unwrap();
    for rel in ["notes.txt", "db-copy.bin", "src/innocent.rs"] {
        assert_eq!(c.ws.read_text(r, rel, None).err(), Some(FsErrorCode::Denied), "{rel}");
        assert_eq!(c.ws.read_range(r, rel, 0, 4).err(), Some(FsErrorCode::Denied), "{rel}");
        assert_eq!(c.ws.capability(r, rel).err(), Some(FsErrorCode::Denied), "{rel}");
        assert!(c.ws.stat(r, &[rel.to_string()]).unwrap()[0].is_err(), "{rel}");
    }
    // A hard link between two ordinary files (pnpm's store does this) is fine where its other
    // names can be listed (Windows). Unix cannot list them: every file with a second name is
    // refused there.
    std::fs::hard_link(c.proj.join("ok.txt"), c.proj.join("ok-copy.txt")).unwrap();
    #[cfg(windows)]
    assert_eq!(c.ws.read_text(r, "ok-copy.txt", None).unwrap().text, "hello\n");
    #[cfg(unix)]
    for rel in ["ok-copy.txt", "ok.txt"] {
        assert_eq!(c.ws.read_text(r, rel, None).err(), Some(FsErrorCode::Denied), "{rel}");
    }
}

/// Unix walks a link's `..` to the real parent of where the link led, as the system does, and
/// checks where that is; a FIFO or another special file is listed and never opened.
#[cfg(unix)]
#[test]
fn unix_links_climb_from_where_they_lead_and_special_files_stay_shut() {
    let c = corpus();
    let r = &c.root.id;
    std::fs::create_dir_all(c.outside.join("deep")).unwrap();
    // `hop` leads out; `hop/..` is then `outside`, not the project.
    std::os::unix::fs::symlink("../outside/deep", c.proj.join("hop")).unwrap();
    std::os::unix::fs::symlink("hop/../secret.txt", c.proj.join("esc.txt")).unwrap();
    denied_everywhere(&c.ws, r, "esc.txt");
    // And back in: allowed, through two links.
    std::os::unix::fs::symlink("hop/../../proj/ok.txt", c.proj.join("back.txt")).unwrap();
    assert_eq!(c.ws.read_text(r, "back.txt", None).unwrap().text, "hello\n");
    // An absolute target through the system's own links (macOS's temp folder is below `/var`,
    // a link to `private/var`): each is read and checked on the way back into the root.
    std::os::unix::fs::symlink(c.tmp.path().join("proj").join("src"), c.proj.join("via-var")).unwrap();
    assert_eq!(c.ws.read_text(r, "via-var/main.rs", None).unwrap().text, "fn main() {}\n");
    // A loop runs out of links.
    std::os::unix::fs::symlink("loop2", c.proj.join("loop1")).unwrap();
    std::os::unix::fs::symlink("loop1", c.proj.join("loop2")).unwrap();
    denied_everywhere(&c.ws, r, "loop1");

    let fifo = c.proj.join("pipe");
    assert!(std::process::Command::new("mkfifo").arg(&fifo).status().unwrap().success());
    assert!(names(&c.ws, r, "").contains(&"pipe".to_string()));
    assert_eq!(c.ws.read_text(r, "pipe", None).err(), Some(FsErrorCode::Denied));
    assert_eq!(c.ws.capability(r, "pipe").err(), Some(FsErrorCode::Denied));
}

#[cfg(windows)]
#[test]
fn short_names_are_denied() {
    let c = corpus();
    let r = &c.root.id;
    let mut tried = 0;
    for name in [".credentials.json", "a-very-long-file-name.txt"] {
        if let Some(short) = short_name(&c.proj.join(name)) {
            tried += 1;
            denied_everywhere(&c.ws, r, &short);
        }
    }
    if tried == 0 {
        eprintln!("skipped: the temp volume has no 8.3 names (fsutil 8dot3name); guard::tests covers the alias rule");
    }
}

#[test]
fn streams_devices_traversal_and_malformed_input_are_denied() {
    let c = corpus();
    let r = &c.root.id;
    std::fs::write(c.proj.join("ok.txt:hidden"), SECRET).unwrap();
    for rel in [
        "ok.txt:hidden",
        "ok.txt::$DATA",
        "ok.txt:hidden:$DATA",
        "CON.txt",
        "con",
        "NUL",
        "src/aux.rs",
        "COM1.log",
        "lpt9",
        "../outside/secret.txt",
        "src/../../outside/secret.txt",
        "..",
        "./ok.txt",
        "/ok.txt",
        "//127.0.0.1/c$/x",
        "C:/Windows/win.ini",
        "src\\main.rs",
        "ok.txt.",
        "ok.txt ",
        "ok*.txt",
    ] {
        denied_everywhere(&c.ws, r, rel);
    }
}

#[test]
fn share_paths_from_tool_output_never_map_into_roots() {
    let c = corpus();
    let ok = c.proj.join("ok.txt").to_string_lossy().into_owned();
    // Mixed case maps where names are found in any case.
    let ok = if cfg!(any(windows, target_os = "macos")) { ok.to_uppercase() } else { ok };
    let mapped =
        c.ws.resolve_paths(
            &c.scope,
            &[
                r"\\127.0.0.1\c$\Windows\win.ini".into(),
                r"\\?\UNC\host\share\x".into(),
                "//host/share/x".into(),
                ok,
                "src/main.rs".into(),
                r".\src\main.rs".into(),
                "../outside/secret.txt".into(),
                c.outside.join("secret.txt").to_string_lossy().into_owned(),
                ".credentials.json".into(),
            ],
        )
        .unwrap();
    assert_eq!(mapped[0], None);
    assert_eq!(mapped[1], None);
    assert_eq!(mapped[2], None);
    let want = if cfg!(any(windows, target_os = "macos")) { "OK.TXT" } else { "ok.txt" };
    assert_eq!(mapped[3].as_ref().map(|p| p.path.as_str()), Some(want), "mixed case maps");
    assert_eq!(mapped[4].as_ref().map(|p| p.path.as_str()), Some("src/main.rs"));
    assert_eq!(mapped[5].as_ref().map(|p| p.path.as_str()), Some("src/main.rs"));
    assert_eq!(mapped[6], None);
    assert_eq!(mapped[7], None);
    assert_eq!(mapped[8], None);
}

#[test]
fn long_paths_work_inside_the_root_and_overlong_ones_are_denied() {
    let c = corpus();
    let r = &c.root.id;
    let seg = "d".repeat(60);
    let rel: Vec<String> = (0..6).map(|i| format!("{seg}{i}")).collect();
    let rel_dir = rel.join("/");
    #[cfg(windows)]
    let verbatim = format!(r"\\?\{}\{}", c.proj.display(), rel.join("\\"));
    #[cfg(unix)]
    let verbatim = format!("{}/{}", c.proj.display(), rel_dir);
    std::fs::create_dir_all(&verbatim).unwrap();
    std::fs::write(std::path::Path::new(&verbatim).join("f.txt"), "deep\n").unwrap();
    assert!(verbatim.len() > 300);
    assert_eq!(c.ws.read_text(r, &format!("{rel_dir}/f.txt"), None).unwrap().text, "deep\n");
    assert_eq!(names(&c.ws, r, &rel_dir), ["f.txt"]);
    let overlong = vec!["x"; 16_400].join("/");
    denied_everywhere(&c.ws, r, &overlong);
}

/// Windows and macOS find names in any case.
#[cfg(any(windows, target_os = "macos"))]
#[test]
fn mixed_case_reaches_the_same_files() {
    let c = corpus();
    let r = &c.root.id;
    assert_eq!(c.ws.read_text(r, "OK.TXT", None).unwrap().text, "hello\n");
    assert_eq!(c.ws.read_text(r, "SRC/Main.RS", None).unwrap().text, "fn main() {}\n");
    // The same project added with another case is the same root.
    let again =
        c.ws.add_root(RootSpec {
            kind: RootKind::Project,
            path: std::path::PathBuf::from(c.proj.to_string_lossy().to_uppercase()),
            scope: c.scope.clone(),
            read_only: false,
        })
        .unwrap();
    assert_eq!(again.id, c.root.id);
}

#[test]
fn the_data_root_is_refused_except_worktrees_and_the_own_attachments() {
    let c = corpus();
    let add = |kind, path: std::path::PathBuf, scope: &str| {
        c.ws.add_root(RootSpec { kind, path, scope: scope.into(), read_only: false })
    };
    assert_eq!(add(RootKind::Project, c.home.clone(), "x").err(), Some(FsErrorCode::Denied));
    assert_eq!(add(RootKind::Project, c.home.join("db"), "x").err(), Some(FsErrorCode::Denied));
    assert_eq!(add(RootKind::AddedDir, c.home.join("attachments"), "x").err(), Some(FsErrorCode::Denied));
    let wt = add(RootKind::Worktree, c.home.join("worktrees").join("w1"), "x").unwrap();
    assert_eq!(c.ws.read_text(&wt.id, "src/a.rs", None).unwrap().text, "fn a() {}\n");
    let att = add(RootKind::Attachments, c.home.join("attachments").join("p1").join("s1"), &c.scope).unwrap();
    assert!(att.read_only);
    assert_eq!(c.ws.read_text(&att.id, "img.txt", None).unwrap().text, "own attachment");
    // Another chat's attachments, reached through a junction in the project: denied.
    mklink_j(&c.proj.join("att2"), &c.home.join("attachments").join("p1").join("s2"));
    denied_everywhere(&c.ws, &c.root.id, "att2/img.txt");
    // The own attachments through a junction in the project: the scope's attachments root.
    mklink_j(&c.proj.join("att1"), &c.home.join("attachments").join("p1").join("s1"));
    assert_eq!(c.ws.read_text(&c.root.id, "att1/img.txt", None).unwrap().text, "own attachment");
}

#[test]
fn a_refused_root_says_why() {
    let c = corpus();
    let why = |kind, path: std::path::PathBuf| {
        let spec = RootSpec { kind, path, scope: "x".into(), read_only: false };
        let why = c.ws.refusal(&spec);
        // The reason and the refusal come from one check.
        assert_eq!(why.is_none(), c.ws.add_root(spec).is_ok());
        why
    };
    let project = |path| why(RootKind::Project, path);
    assert_eq!(project(c.proj.clone()), None);
    assert_eq!(why(RootKind::Worktree, c.home.join("worktrees").join("w1")), None);
    assert_eq!(project(c.home.clone()), Some(RootRefusal::DataRoot));
    assert_eq!(project(c.home.join("db")), Some(RootRefusal::DataRoot));
    // A junction into the data folder is a folder there; one into its worktrees is not refused.
    let into = c.base.join("into-home");
    mklink_j(&into, &c.home.join("db"));
    assert_eq!(project(into), Some(RootRefusal::DataRoot));
    let into_worktrees = c.base.join("into-worktrees");
    mklink_j(&into_worktrees, &c.home.join("worktrees"));
    assert_eq!(project(into_worktrees), None);
    // Protected places outside the data folder.
    for path in [c.user.join("AppData").join("Roaming").join("Anthropic"), c.user.join(".claude").join("backups")] {
        assert_eq!(project(path), Some(RootRefusal::Denied));
    }
    // Gone, a file, or a path that names no folder.
    assert_eq!(project(c.base.join("no-such-folder")), Some(RootRefusal::Unavailable));
    assert_eq!(project(c.proj.join("ok.txt")), Some(RootRefusal::Unavailable));
}

#[test]
fn the_rules_below_a_folder_cover_names_places_links_and_folders_that_hold_them() {
    let c = corpus();
    // The user's home as a repository: its own config folder, the vendor's folder, names.
    let home = c.ws.below(&c.user);
    for rel in [".claude/backups/b.json", ".claude.json", "AppData/Roaming/Anthropic/x.json", "a/.Credentials.json"] {
        assert!(home.denies(rel) && home.touches_denied(rel), "{rel}");
    }
    for rel in [".claude/settings.json", "AppData/Roaming/Other/y.txt", "gone.txt"] {
        assert!(!home.denies(rel) && !home.touches_denied(rel), "{rel}");
    }
    // A folder that holds a protected place is not denied itself, but nothing takes it whole.
    for rel in ["AppData", ".claude", "AppData/Roaming"] {
        assert!(!home.denies(rel) && home.touches_denied(rel), "{rel}");
    }
    // The data folder, through a folder above it and through a junction.
    let base = c.ws.below(&c.base);
    assert!(base.denies("home/db/monolith.sqlite") && !base.denies("home/worktrees/w1/src/a.rs"));
    let proj = c.ws.below(&c.proj);
    mklink_j(&c.proj.join("link"), &c.home.join("db"));
    assert!(!proj.denies("link/monolith.sqlite") && proj.touches_denied("link/monolith.sqlite"));
    assert!(!proj.touches_denied("src/main.rs") && !proj.touches_denied("src"));
    // The folder itself given through a junction.
    mklink_j(&c.base.join("alias"), &c.user);
    assert!(c.ws.below(&c.base.join("alias")).denies(".claude/backups/b.json"));
    assert_eq!(c.ws.folder_refusal(&c.home.join("db")), Some(RootRefusal::DataRoot));
    assert_eq!(c.ws.folder_refusal(&c.proj), None);
}

#[test]
fn config_folders_keep_skills_and_hide_credentials() {
    let c = corpus();
    let home = c
        .ws
        .add_root(RootSpec { kind: RootKind::Project, path: c.user.clone(), scope: "p:home".into(), read_only: false })
        .unwrap();
    let h = &home.id;
    let top = names(&c.ws, h, "");
    assert!(top.contains(&".claude".to_string()) && top.contains(&"AppData".to_string()));
    assert!(!top.iter().any(|n| n == ".claude.json" || n == ".config.json"), "{top:?}");
    let claude = names(&c.ws, h, ".claude");
    assert_eq!(claude, ["skills", "settings.json"], "{claude:?}");
    assert_eq!(names(&c.ws, h, "AppData/Roaming"), ["Other"]);
    assert_eq!(c.ws.read_text(h, ".claude/skills/s/SKILL.md", None).unwrap().text, "# skill\n");
    assert_eq!(c.ws.read_text(h, ".claude/settings.json", None).unwrap().text, "{}\n");
    for rel in [
        ".claude/.credentials.json",
        ".claude/backups",
        ".claude/backups/b.json",
        ".claude/remote-settings.json",
        ".claude.json",
        ".config.json",
        "AppData/Roaming/Anthropic",
        "AppData/Roaming/Anthropic/x.json",
    ] {
        denied_everywhere(&c.ws, h, rel);
    }
    // Neither the vendor's folder nor a config folder's protected entry can be a root.
    let att = c.user.join("AppData").join("Roaming").join("Anthropic");
    assert_eq!(
        c.ws.add_root(RootSpec { kind: RootKind::Project, path: att, scope: "x".into(), read_only: false }).err(),
        Some(FsErrorCode::Denied)
    );
    let backups = c.user.join(".claude").join("backups");
    assert_eq!(
        c.ws.add_root(RootSpec { kind: RootKind::Project, path: backups, scope: "x".into(), read_only: false }).err(),
        Some(FsErrorCode::Denied)
    );
}

#[test]
fn picked_files_capabilities_and_tokens() {
    let c = corpus();
    let pick =
        c.ws.add_root(RootSpec {
            kind: RootKind::Pick,
            path: c.proj.join("ok.txt"),
            scope: "pick".into(),
            read_only: false,
        })
        .unwrap();
    assert!(pick.is_file && pick.read_only);
    assert_eq!(c.ws.read_text(&pick.id, "", None).unwrap().text, "hello\n");
    assert_eq!(c.ws.read_text(&pick.id, "x", None).err(), Some(FsErrorCode::Denied));
    let picked_cred = RootSpec {
        kind: RootKind::Pick,
        path: c.proj.join(".credentials.json"),
        scope: "pick".into(),
        read_only: true,
    };
    assert_eq!(c.ws.add_root(picked_cred).err(), Some(FsErrorCode::Denied));
    std::fs::hard_link(c.proj.join(".credentials.json"), c.outside.join("innocent.txt")).unwrap();
    let picked_link =
        RootSpec { kind: RootKind::Pick, path: c.outside.join("innocent.txt"), scope: "pick".into(), read_only: true };
    assert_eq!(c.ws.add_root(picked_link).err(), Some(FsErrorCode::Denied));
    // A folder is not a pick, a file is not a folder root.
    assert_eq!(
        c.ws.add_root(RootSpec { kind: RootKind::Pick, path: c.proj.clone(), scope: "x".into(), read_only: true })
            .err(),
        Some(FsErrorCode::Invalid)
    );
    assert_eq!(
        c.ws.add_root(RootSpec {
            kind: RootKind::Project,
            path: c.proj.join("ok.txt"),
            scope: "x".into(),
            read_only: true
        })
        .err(),
        Some(FsErrorCode::Invalid)
    );

    let cap = c.ws.capability(&c.root.id, "ok.txt").unwrap();
    assert_eq!(cap.len(), 32);
    let mut served = c.ws.open_capability(&cap).unwrap();
    let mut body = String::new();
    std::io::Read::read_to_string(&mut served.file, &mut body).unwrap();
    assert_eq!((body.as_str(), served.mime), ("hello\n", "text/plain; charset=utf-8"));
    c.ws.revoke_capability(&cap);
    assert_eq!(c.ws.open_capability(&cap).err(), Some(FsErrorCode::NotFound));
    assert_eq!(c.ws.open_capability("not-a-token").err(), Some(FsErrorCode::NotFound));
    assert_eq!(c.ws.open_token(&"0".repeat(32), "ok.txt").err(), Some(FsErrorCode::NotFound));
    assert_eq!(c.ws.capability(&c.root.id, "src").err(), Some(FsErrorCode::Invalid));
    // A capability whose file became a link out of the root since it was minted.
    let cap = c.ws.capability(&c.root.id, "src/main.rs").unwrap();
    std::fs::remove_dir_all(c.proj.join("src")).unwrap();
    write(&c.outside.join("src2").join("main.rs"), SECRET);
    mklink_j(&c.proj.join("src"), &c.outside.join("src2"));
    assert_eq!(c.ws.open_capability(&cap).err(), Some(FsErrorCode::Denied));
    // Forgetting the scope ends its tokens.
    let token = c.root.file_base.split('/').nth(4).unwrap().to_string();
    assert!(c.ws.open_token(&token, "ok.txt").is_ok());
    c.ws.forget_scope(&c.scope);
    assert_eq!(c.ws.open_token(&token, "ok.txt").err(), Some(FsErrorCode::NotFound));
    assert_eq!(c.ws.read_text(&c.root.id, "ok.txt", None).err(), Some(FsErrorCode::Invalid));
}
