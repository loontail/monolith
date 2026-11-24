//! Test helpers: the machine's git with an isolated configuration, and temporary
//! repositories. Tests commit only inside these temporary repositories.

#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::path::{Path, PathBuf};
use std::sync::OnceLock;

use crate::run::{Git, Kind};

/// The machine's git with no global or system configuration (so a user's
/// `core.hooksPath` or signing setup never leaks in), or `None` when there is no git.
pub fn git() -> Option<Git> {
    static CONFIG: OnceLock<PathBuf> = OnceLock::new();
    let config = CONFIG.get_or_init(|| {
        let dir = std::env::temp_dir().join(format!("dardanus-git-tests-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("gitconfig");
        std::fs::write(&file, "[user]\n\tname = Test\n\temail = test@example.invalid\n[commit]\n\tgpgsign = false\n")
            .unwrap();
        file
    });
    let mut env: Vec<(String, String)> =
        std::env::vars().filter(|(k, _)| !k.to_ascii_uppercase().starts_with("GIT_")).collect();
    env.push(("GIT_CONFIG_GLOBAL".into(), config.display().to_string()));
    env.push(("GIT_CONFIG_NOSYSTEM".into(), "1".into()));
    match Git::discover(env) {
        Ok(g) => Some(g),
        Err(e) => {
            eprintln!("no usable git ({e}); skipped");
            None
        }
    }
}

/// Runs a git command that must succeed (test setup only).
pub fn git_ok(git: &Git, dir: &Path, args: &[&str]) -> String {
    let out = git.run(dir, args, Kind::Write).unwrap();
    assert!(out.success, "git {args:?} failed: {}", out.stderr);
    String::from_utf8_lossy(&out.stdout).trim().to_string()
}

/// A repository on `main` with one commit (`src/lib.rs`, `README.md`, `.gitignore`).
pub fn init_repo(git: &Git, dir: &Path) -> PathBuf {
    std::fs::create_dir_all(dir.join("src")).unwrap();
    git_ok(git, dir, &["init", "-q", "-b", "main"]);
    std::fs::write(dir.join("src").join("lib.rs"), "pub fn f() {}\n").unwrap();
    std::fs::write(dir.join("README.md"), "# test\n").unwrap();
    std::fs::write(dir.join(".gitignore"), ".env\ntarget/\n*.local\n").unwrap();
    commit_all(git, dir, "init");
    dir.to_path_buf()
}

pub fn commit_all(git: &Git, dir: &Path, message: &str) {
    git_ok(git, dir, &["add", "-A"]);
    git_ok(git, dir, &["commit", "-q", "-m", message]);
}

/// A directory junction (`mklink /J`), which needs no privilege.
#[cfg(windows)]
pub fn junction(link: &Path, target: &Path) {
    let status = std::process::Command::new("cmd")
        .args(["/C", "mklink", "/J"])
        .arg(link)
        .arg(target)
        .stdout(std::process::Stdio::null())
        .status()
        .unwrap();
    assert!(status.success(), "mklink /J failed");
}
