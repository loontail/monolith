//! Profile folders, the retention pin, the login flow and the credential skip list
//! (brief §5.1-§5.2, §3.2, §9.4; B2 ENV-08, SET-64, CLM-18, CLN-31, POL-19, BG-49).
//!
//! Dardanus creates `profiles\<id>\claude\` (the profile's `CLAUDE_CONFIG_DIR`) and
//! `profiles\<id>\tmp\` (its `CLAUDE_CODE_TMPDIR`) under a `profiles\` folder with the
//! protected DACL, and writes only the profile's `settings.json`, only when it is
//! absent. It never creates, opens or seeds `.claude.json` or `.credentials.json`: the
//! user signs in with the CLI's own flow in an embedded terminal, and Dardanus offers no
//! login method picker of its own (B2 POL-19).

use std::io::Write;
use std::path::{Path, PathBuf};

use dardanus_core::{CommandSpec, LoginFlow, Paths, Profile, ProfileId};

use crate::env::{self, ChildEnvSpec};

/// The profile settings Dardanus writes once (brief 5.2 step 2): keep transcripts, since
/// the CLI's own startup sweep would delete older ones (brief 5.6).
pub const PROFILE_SETTINGS_JSON: &str = "{\n  \"cleanupPeriodDays\": 3650\n}\n";
/// The per-profile folder the login terminal runs in (under the protected profile root).
pub const LOGIN_FOLDER: &str = "login";

/// Entries every Dardanus file operation on a profile directory skips (sweeps, watchers,
/// indexers, Files pane, backup/export, delete), matched as prefixes of the path relative
/// to the config folder, case-insensitively, with `/` separators. The only exception is
/// deleting a whole profile after `claude auth logout` (brief §3.2, §5.4).
pub const SKIP_PREFIXES: &[&str] = &[
    ".credentials.json",
    ".claude.json",
    ".config.json",
    "backups/",
    "remote-settings",
    "policy-limits",
    ".oauth_refresh.lock",
];

/// Account and credential file names skipped wherever they appear in a tree.
const SKIP_NAMES_ANYWHERE: &[&str] = &[".credentials.json", ".claude.json", ".config.json", ".oauth_refresh.lock"];

/// The names the workspace guard denies in any folder, not only in config folders (ide
/// §5.2 step 6): `.config.json` is left out, so ordinary project files keep the name
/// (roadmap L9); it stays denied inside config folders and at the home root.
pub const CREDENTIAL_NAMES: &[&str] = &[".credentials.json", ".claude.json", ".oauth_refresh.lock"];

/// CLI-owned state that sweeps, cleanups and deletes leave alone (B2 BG-49): background
/// jobs, the supervisor and its lock and log.
pub const CLI_STATE_PREFIXES: &[&str] = &["jobs/", "daemon/", "daemon.lock", "daemon.log"];

fn normalize_relative(relative: &Path) -> String {
    let mut s = relative.to_string_lossy().replace('\\', "/").to_lowercase();
    while let Some(rest) = s.strip_prefix("./") {
        s = rest.to_string();
    }
    s.trim_start_matches('/').to_string()
}

fn prefix_match(path: &str, prefix: &str) -> bool {
    if let Some(dir) = prefix.strip_suffix('/') {
        path == dir || path.starts_with(prefix)
    } else {
        path.starts_with(prefix)
    }
}

/// True when a Dardanus file operation must skip `relative` (a path relative to a
/// profile's config folder, or to the user's home for the default login's `.claude.json`).
pub fn is_protected_entry(relative: &Path) -> bool {
    let path = normalize_relative(relative);
    if path.is_empty() {
        return false;
    }
    if SKIP_PREFIXES.iter().any(|p| prefix_match(&path, p)) {
        return true;
    }
    // ide/<port>.lock holds an IDE auth token (B2 ENV-08).
    if let Some(rest) = path.strip_prefix("ide/")
        && rest.ends_with(".lock")
    {
        return true;
    }
    path.split('/').any(|component| SKIP_NAMES_ANYWHERE.iter().any(|n| component.starts_with(n)))
}

/// [`is_protected_entry`] for an absolute path below `config_root`; paths outside the
/// root are not covered by this predicate (false).
pub fn is_protected_path(config_root: &Path, path: &Path) -> bool {
    let root = config_root.to_string_lossy().replace('/', "\\").trim_end_matches('\\').to_lowercase();
    let lower = path.to_string_lossy().replace('/', "\\").to_lowercase();
    match lower.strip_prefix(&format!("{root}\\")) {
        Some(rest) => is_protected_entry(Path::new(rest)),
        None => false,
    }
}

/// True for CLI-owned background state that cleanups leave alone (B2 BG-49).
pub fn is_cli_state_entry(relative: &Path) -> bool {
    let path = normalize_relative(relative);
    CLI_STATE_PREFIXES.iter().any(|p| prefix_match(&path, p))
}

#[derive(Debug, thiserror::Error)]
pub enum ProfileError {
    #[error("invalid profile id {0:?}")]
    InvalidId(String),
    #[error("the default profile has no Dardanus-managed folders")]
    DefaultProfile,
    #[error("the claude executable path must be absolute: {0}")]
    RelativeExe(PathBuf),
    #[error("io: {0}")]
    Io(#[from] std::io::Error),
    #[error(transparent)]
    Env(#[from] env::EnvError),
}

/// The folders of one Dardanus profile.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ProfileDirs {
    pub root: PathBuf,
    /// `CLAUDE_CONFIG_DIR`.
    pub config_dir: PathBuf,
    /// `CLAUDE_CODE_TMPDIR`.
    pub tmp_dir: PathBuf,
}

fn check_id(id: &ProfileId) -> Result<(), ProfileError> {
    if !id.is_valid() {
        return Err(ProfileError::InvalidId(id.to_string()));
    }
    Ok(())
}

/// The folders of `id` (no IO). The default profile has none.
pub fn profile_dirs(paths: &Paths, id: &ProfileId) -> Result<ProfileDirs, ProfileError> {
    check_id(id)?;
    if id.is_default() {
        return Err(ProfileError::DefaultProfile);
    }
    Ok(ProfileDirs {
        root: paths.profile_root(id),
        config_dir: paths.profile_config_dir(id),
        tmp_dir: paths.profile_tmp_dir(id),
    })
}

/// Brief 5.2 steps 1-2: creates the profile's folders under a protected `profiles\`
/// folder and writes `settings.json` with the retention pin when it is absent. When a
/// managed `cleanupPeriodDays` applies (`managed_cleanup_days`), no pin is written and the
/// managed value is shown instead.
pub fn create_profile(
    paths: &Paths,
    id: &ProfileId,
    managed_cleanup_days: Option<u32>,
) -> Result<ProfileDirs, ProfileError> {
    let dirs = profile_dirs(paths, id)?;
    crate::platform::protect_directory(&paths.profiles())?;
    for d in [&dirs.root, &dirs.config_dir, &dirs.tmp_dir] {
        std::fs::create_dir_all(d)?;
    }
    if managed_cleanup_days.is_none() {
        write_settings_if_absent(&dirs.config_dir)?;
    }
    Ok(dirs)
}

/// Writes `<config_dir>\settings.json` = [`PROFILE_SETTINGS_JSON`] only when no such file
/// exists (create-new; an existing file is never read or changed). Returns whether it
/// was written.
pub fn write_settings_if_absent(config_dir: &Path) -> std::io::Result<bool> {
    let path = config_dir.join("settings.json");
    match std::fs::OpenOptions::new().write(true).create_new(true).open(&path) {
        Ok(mut f) => {
            f.write_all(PROFILE_SETTINGS_JSON.as_bytes())?;
            Ok(true)
        }
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => Ok(false),
        Err(e) => Err(e),
    }
}

/// The login terminal of `profile` (brief 5.2 step 3): the user's real `claude` with the
/// profile's exact environment (Appendix B; no bridge, no OTEL) in the per-profile
/// `login\` folder under the protected profile root. The CLI shows its own sign-in
/// chooser on first run (and `/login` later); the terminal is never recorded or parsed.
pub fn login_flow(
    paths: &Paths,
    profile: &Profile,
    exe: &Path,
    base_env: &[(String, String)],
    term_program_version: &str,
) -> Result<LoginFlow, ProfileError> {
    check_id(&profile.id)?;
    if !exe.is_absolute() {
        return Err(ProfileError::RelativeExe(exe.to_path_buf()));
    }
    let child = env::build(base_env, &ChildEnvSpec::for_profile(paths, profile, term_program_version))?;
    crate::platform::protect_directory(&paths.profiles())?;
    let cwd = paths.profile_root(&profile.id).join(LOGIN_FOLDER);
    std::fs::create_dir_all(&cwd)?;
    if let Some(config_dir) = &profile.home_dir {
        std::fs::create_dir_all(config_dir)?;
    }
    std::fs::create_dir_all(paths.profile_tmp_dir(&profile.id))?;
    Ok(LoginFlow::Terminal(CommandSpec {
        program: exe.to_path_buf(),
        args: Vec::new(),
        cwd: Some(cwd),
        env: child.into_pairs(),
    }))
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;
    use dardanus_core::{PolicyFlags, ProviderId, Timestamp};

    #[test]
    fn the_skip_list_matches_by_prefix() {
        for p in [
            ".credentials.json",
            ".credentials.json.tmp.123",
            ".claude.json",
            ".claude.json.backup",
            ".CONFIG.JSON",
            "backups",
            "backups/.claude.json.backup.1",
            r"backups\x",
            "remote-settings.json",
            "remote-settings.json.sig",
            "policy-limits.json",
            "policy-limits.json.stamp.json",
            ".oauth_refresh.lock",
            ".oauth_refresh.lock.owner.tmp.42",
            "ide/51234.lock",
            r"ide\51234.lock",
            "./.claude.json",
            "/.credentials.json",
            "projects/x/.claude.json",
        ] {
            assert!(is_protected_entry(Path::new(p)), "{p} must be skipped");
        }
        for p in
            ["settings.json", "projects/x/abc.jsonl", "backupsfolder/x", "ide/readme.txt", "CLAUDE.md", "skills/a", ""]
        {
            assert!(!is_protected_entry(Path::new(p)), "{p} must not be skipped");
        }
        assert!(is_cli_state_entry(Path::new("jobs/1/state.json")));
        assert!(is_cli_state_entry(Path::new("daemon.lock")));
        assert!(!is_cli_state_entry(Path::new("projects/jobs")));
    }

    #[test]
    fn protected_paths_are_relative_to_the_root() {
        let root = Path::new(r"D:\dh\profiles\ab12cd34\claude");
        assert!(is_protected_path(root, Path::new(r"D:\DH\profiles\ab12cd34\claude\.credentials.json")));
        assert!(is_protected_path(root, Path::new("D:/dh/profiles/ab12cd34/claude/backups/b1")));
        assert!(!is_protected_path(root, Path::new(r"D:\dh\profiles\ab12cd34\claude\settings.json")));
        assert!(!is_protected_path(root, Path::new(r"D:\dh\profiles\ab12cd34\claude")));
        assert!(!is_protected_path(root, Path::new(r"D:\elsewhere\.credentials.json")));
    }

    fn paths(tmp: &Path) -> Paths {
        Paths::resolve(Some(tmp), tmp, true)
    }

    #[test]
    fn create_profile_makes_folders_and_pins_retention_once() {
        let tmp = tempfile::tempdir().unwrap();
        let p = paths(tmp.path());
        let id = ProfileId::new("ab12cd34");
        let dirs = create_profile(&p, &id, None).unwrap();
        assert!(dirs.config_dir.is_dir() && dirs.tmp_dir.is_dir());
        let settings = dirs.config_dir.join("settings.json");
        assert_eq!(std::fs::read_to_string(&settings).unwrap(), PROFILE_SETTINGS_JSON);
        let v: serde_json::Value = serde_json::from_str(PROFILE_SETTINGS_JSON).unwrap();
        assert_eq!(v["cleanupPeriodDays"], 3650);
        // An existing file is never changed.
        std::fs::write(&settings, "{\"theme\":\"dark\"}").unwrap();
        create_profile(&p, &id, None).unwrap();
        assert_eq!(std::fs::read_to_string(&settings).unwrap(), "{\"theme\":\"dark\"}");
        // Never seeds account or credential files.
        assert!(!dirs.config_dir.join(".claude.json").exists());
        assert!(!dirs.config_dir.join(".credentials.json").exists());
        #[cfg(windows)]
        assert!(crate::platform::is_protected_directory(&p.profiles()).unwrap());

        let other = create_profile(&p, &ProfileId::new("zz99yy88"), Some(30)).unwrap();
        assert!(!other.config_dir.join("settings.json").exists());
        assert!(matches!(create_profile(&p, &ProfileId::new("default"), None), Err(ProfileError::DefaultProfile)));
        assert!(matches!(create_profile(&p, &ProfileId::new("../x"), None), Err(ProfileError::InvalidId(_))));
    }

    fn profile(p: &Paths, id: &str, default: bool) -> Profile {
        let id = ProfileId::new(id);
        Profile {
            home_dir: if default { None } else { Some(p.profile_config_dir(&id)) },
            id,
            provider_id: ProviderId::new("claude"),
            label: "Work".into(),
            color: "#4f9fd5".into(),
            env_allowlist: vec![("CLAUDE_CODE_NO_FLICKER".into(), "1".into())],
            identity_pin: None,
            policy_flags: PolicyFlags::default(),
            created_at: Timestamp(0),
        }
    }

    #[test]
    fn login_flow_is_the_plain_cli_in_the_profile_login_folder() {
        let tmp = tempfile::tempdir().unwrap();
        let p = paths(tmp.path());
        let prof = profile(&p, "ab12cd34", false);
        let exe = Path::new(r"C:\Users\u\.local\bin\claude.exe");
        let base =
            vec![("Path".to_string(), r"C:\Windows".to_string()), ("ANTHROPIC_API_KEY".into(), "sk-ant-x".into())];
        let LoginFlow::Terminal(spec) = login_flow(&p, &prof, exe, &base, "0.1.0").unwrap() else {
            panic!("expected a terminal login");
        };
        assert_eq!(spec.program, exe);
        assert!(spec.args.is_empty(), "no login method is chosen for the user");
        let cwd = spec.cwd.unwrap();
        assert_eq!(cwd, p.profile_root(&prof.id).join(LOGIN_FOLDER));
        assert!(cwd.is_dir());
        let get = |n: &str| spec.env.iter().find(|(k, _)| k == n).map(|(_, v)| v.clone());
        assert_eq!(get("CLAUDE_CONFIG_DIR"), Some(p.profile_config_dir(&prof.id).display().to_string()));
        assert_eq!(get("CLAUDE_CODE_TMPDIR"), Some(p.profile_tmp_dir(&prof.id).display().to_string()));
        assert_eq!(get("TERM_PROGRAM").as_deref(), Some("Dardanus"));
        assert_eq!(get("CLAUDE_CODE_NO_FLICKER").as_deref(), Some("1"));
        assert_eq!(get("ANTHROPIC_API_KEY"), None);
        assert_eq!(get("DARDANUS_BRIDGE_TOKEN"), None);
        assert!(!spec.env.iter().any(|(k, _)| k.starts_with("OTEL_")));

        let default = profile(&p, "default", true);
        let LoginFlow::Terminal(d) = login_flow(&p, &default, exe, &base, "0.1.0").unwrap() else {
            panic!("expected a terminal login");
        };
        assert!(!d.env.iter().any(|(k, _)| k == "CLAUDE_CONFIG_DIR"));
        assert!(login_flow(&p, &prof, Path::new("claude.exe"), &base, "0.1.0").is_err());
    }
}
