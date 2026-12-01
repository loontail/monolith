//! The files behind a chat's Context panel: what
//! they say about its hooks, skills, servers and plugins (`session_context_files`, reads only), and
//! opening one that Claude Code reported as loaded (`context_open_file`).

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use monolith_adapter_claude::context_files::{self, LoadedPlugin, Place};
use monolith_core::workspace::{FsErrorCode, RootInfo, RootKind};
use monolith_core::{ContextFiles, Event, EventKind, Project, Session, SessionId, Worktree};
use monolith_workspace::{RootSpec, Workspace};
use serde::Serialize;
use serde_json::Value;
use tauri::State;

use crate::ipc::AppState;
use crate::profiles::get_profile;
use crate::runtime::{CommandError, Runtime};
use crate::workspace::{WsScope, blocking, build_roots, fs_error};

/// The files are read within this, or not at all.
const FILES_LIMIT: Duration = Duration::from_secs(2);

/// The latest stored event of a kind.
fn latest(rt: &Runtime, id: &SessionId, kind: &EventKind) -> Result<Option<Event>, CommandError> {
    let db = rt.db()?;
    let Some((seq, _)) = db.latest_of_kind(id, kind)? else { return Ok(None) };
    Ok(db.events_after(id, seq.saturating_sub(1), 1)?.pop())
}

/// A chat with its project and its folder.
fn place(rt: &Runtime, id: &SessionId) -> Result<(Session, PathBuf), CommandError> {
    let db = rt.db()?;
    let session = db.get_session(id)?.ok_or_else(|| CommandError::not_found(format!("no chat {id}")))?;
    let project: Project =
        db.get_project(&session.project_id)?.ok_or_else(|| CommandError::not_found("the chat's project is gone"))?;
    let worktree = session.worktree_id.as_ref().map(|w| db.get_worktree(w)).transpose()?.flatten();
    let folder = worktree.as_ref().map_or(project.path, Worktree::chat_dir);
    Ok((session, folder))
}

/// What the files say about the chat: the account's settings, its folder's, the organization's, and
/// the loaded plugins' (the latest init says which). No process starts; a chat that does not run
/// reads the same. Refused: `notFound`, `slowFiles` (the folder did not answer in time).
#[tauri::command]
#[specta::specta]
pub async fn session_context_files(
    rt: State<'_, Arc<Runtime>>,
    session_id: SessionId,
) -> Result<ContextFiles, CommandError> {
    let rt = Arc::clone(&rt);
    let read = blocking(move || {
        let (session, folder) = place(&rt, &session_id)?;
        let profile = get_profile(&rt, &session.profile_id)?;
        let init = latest(&rt, &session_id, &EventKind::VendorSessionStarted)?;
        let plugins = init.map(|e| LoadedPlugin::of(&e.payload["loadedPlugins"])).unwrap_or_default();
        let config_dir = rt.adapter.account_config_dir(&profile);
        Ok(context_files::read(Place {
            config_dir: config_dir.as_deref(),
            folder: &folder,
            managed: &rt.adapter.config().policy,
            plugins: &plugins,
        }))
    });
    tokio::time::timeout(FILES_LIMIT, read)
        .await
        .map_err(|_| CommandError::refused("slowFiles", "the chat's folder did not answer in time"))?
}

/// The files the chat's latest context report names: instructions, skills, agents.
fn reported(rt: &Runtime, id: &SessionId) -> Result<Vec<String>, CommandError> {
    let Some(report) = latest(rt, id, &EventKind::ContextUsageReported)? else { return Ok(Vec::new()) };
    let p = &report.payload;
    let lists = [&p["memoryFiles"], &p["skills"]["items"], &p["agents"]];
    let rows = lists.into_iter().filter_map(Value::as_array).flatten();
    Ok(rows.filter_map(|row| row["path"].as_str()).map(str::to_string).collect())
}

/// Where a file that a chat loaded opens.
#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ContextFile {
    pub root: RootInfo,
    /// Its place in the root; empty for a file that is a root of its own.
    pub path: String,
}

/// Opens a file the chat's latest context report names: where it lies in the chat's folders, else
/// as a file of its own, read-only. A share outside the chat's folders is not opened, nor a link.
fn open_reported(
    rt: &Runtime,
    ws: &Workspace,
    paths: &monolith_core::Paths,
    id: &SessionId,
    path: &str,
) -> Result<ContextFile, CommandError> {
    if !reported(rt, id)?.iter().any(|known| known == path) {
        return Err(CommandError::refused("notReported", "this chat's Claude Code named no such file"));
    }
    let scope = WsScope::Chat(id.clone());
    let roots = build_roots(rt, ws, paths, &scope)?;
    let here = ws.resolve_paths(&scope.key(), &[path.to_string()]).map_err(fs_error)?.pop().flatten();
    if let Some(found) = here.filter(|found| !found.is_dir)
        && let Some(root) = roots.into_iter().find(|r| r.id == found.root)
    {
        return Ok(ContextFile { root, path: found.path });
    }
    let file = Path::new(path);
    let share = path.starts_with(r"\\") || path.starts_with("//");
    match std::fs::symlink_metadata(file) {
        _ if share || !file.is_absolute() => return Err(fs_error(FsErrorCode::Denied)),
        Ok(meta) if meta.file_type().is_symlink() => return Err(fs_error(FsErrorCode::Denied)),
        Ok(_) => {}
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Err(fs_error(FsErrorCode::NotFound)),
        Err(_) => return Err(fs_error(FsErrorCode::Unavailable)),
    }
    let spec = RootSpec { kind: RootKind::Pick, path: file.to_path_buf(), scope: "pick".into(), read_only: true };
    Ok(ContextFile { root: ws.add_root(spec).map_err(fs_error)?, path: String::new() })
}

/// Where the editor opens a file that the chat's latest context report names. Refused:
/// `notReported`, `notFound`, `denied`.
#[tauri::command]
#[specta::specta]
pub async fn context_open_file(
    rt: State<'_, Arc<Runtime>>,
    ws: State<'_, Arc<Workspace>>,
    state: State<'_, AppState>,
    session_id: SessionId,
    path: String,
) -> Result<ContextFile, CommandError> {
    let (rt, ws, paths) = (Arc::clone(&rt), Arc::clone(&ws), state.paths.clone());
    blocking(move || open_reported(&rt, &ws, &paths, &session_id, &path)).await
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;
    use monolith_core::{EventSource, Paths, Profile, ProfileId, ProjectId, ProviderId, SessionStatus, Timestamp};
    use serde_json::json;

    struct Fixture {
        tmp: tempfile::TempDir,
        rt: Arc<Runtime>,
        paths: Paths,
        chat: SessionId,
    }

    impl Fixture {
        fn new() -> Fixture {
            // By its real path, as a project's folder is kept and the CLI reports its files.
            let tmp = crate::git::tests::tempdir();
            let paths = Paths { root: tmp.path().join("home") };
            let rt = Runtime::for_tests(&paths, Arc::new(crate::store::StoreHandle::sqlite_in_memory().unwrap()));
            let profile = Profile {
                id: ProfileId::new("ab12cd34"),
                provider_id: ProviderId::new("claude"),
                label: "Work".into(),
                color: "#5b8def".into(),
                home_dir: Some(paths.profile_config_dir(&ProfileId::new("ab12cd34"))),
                identity_pin: None,
                created_at: Timestamp(1),
            };
            let project =
                Project { id: ProjectId::new("p1"), name: "atlas".into(), path: tmp.path().join("atlas"), repo: None };
            let chat = SessionId::new("s1");
            let session = Session {
                id: chat.clone(),
                provider_id: ProviderId::new("claude"),
                profile_id: profile.id.clone(),
                project_id: project.id.clone(),
                worktree_id: None,
                vendor_sessions: vec![],
                title: String::new(),
                status: SessionStatus::Exited,
                parent_session_id: None,
                created_at: Timestamp(1),
                archived: false,
                started_identity: None,
                fork: None,
                moves: Vec::new(),
            };
            std::fs::create_dir_all(&project.path).unwrap();
            std::fs::create_dir_all(profile.home_dir.as_ref().unwrap()).unwrap();
            let db = rt.db().unwrap();
            db.upsert_profile(&profile).unwrap();
            db.upsert_project(&project).unwrap();
            db.upsert_session(&session).unwrap();
            Fixture { tmp, rt, paths, chat }
        }

        fn report(&self, payload: Value) {
            let mut e =
                Event::new(self.chat.clone(), Timestamp(5), EventKind::ContextUsageReported, EventSource::App, payload);
            self.rt.db().unwrap().append_event(&mut e).unwrap();
        }

        /// `rel`, written with `\`, in the test's folder: one component per part.
        fn at(&self, rel: &str) -> PathBuf {
            self.tmp.path().join(rel.split('\\').collect::<PathBuf>())
        }

        fn file(&self, rel: &str) -> PathBuf {
            let path = self.at(rel);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(&path, "text").unwrap();
            path
        }

        fn open(&self, path: &Path) -> Result<ContextFile, String> {
            let profiles = self.rt.db().unwrap().list_profiles().unwrap();
            let ws = crate::workspace::create(&self.paths, &profiles);
            open_reported(&self.rt, &ws, &self.paths, &self.chat, &path.display().to_string())
                .map_err(|e| e.code.unwrap_or_default())
        }
    }

    #[test]
    fn only_a_reported_file_opens() {
        let f = Fixture::new();
        let project = f.file(r"atlas\CLAUDE.md");
        assert_eq!(f.open(&project).unwrap_err(), "notReported");
        let parent = f.file("CLAUDE.md");
        let skill = f.file(r"atlas\.claude\skills\notes\SKILL.md");
        let gone = f.at(r"atlas\rules\gone.md");
        let gone_outside = f.at("gone.md");
        let shown = |p: &Path| p.display().to_string();
        f.report(json!({
            "memoryFiles": [{ "path": shown(&project) }, { "path": shown(&parent) }, { "path": shown(&gone) },
                { "path": shown(&gone_outside) }, { "path": r"\\server\share\CLAUDE.md" }, { "path": "relative.md" }],
            "skills": { "items": [{ "name": "notes", "path": shown(&skill) }, { "name": "x" }] }
        }));
        // In the chat's folder: there.
        assert_eq!(f.open(&project).unwrap().path, "CLAUDE.md");
        assert_eq!(f.open(&skill).unwrap().path, ".claude/skills/notes/SKILL.md");
        // Elsewhere: a file of its own.
        let own = f.open(&parent).unwrap();
        assert!(own.path.is_empty() && own.root.is_file && own.root.read_only);
        for (path, code) in [
            (gone.as_path(), "notFound"),
            (gone_outside.as_path(), "notFound"),
            (Path::new(r"\\server\share\CLAUDE.md"), "denied"),
            (Path::new("relative.md"), "denied"),
            (f.file("other.md").as_path(), "notReported"),
        ] {
            assert_eq!(f.open(path).unwrap_err(), code, "{}", path.display());
        }
        // Only the latest report counts.
        f.report(json!({ "memoryFiles": [{ "path": shown(&parent) }] }));
        assert_eq!(f.open(&project).unwrap_err(), "notReported");
    }

    /// The account's own instructions and skills open; what else lies in Monolith's data does not,
    /// whatever a report names.
    #[test]
    fn the_accounts_instructions_open_and_its_data_does_not() {
        let f = Fixture::new();
        let account = r"home\profiles\ab12cd34\claude";
        let allowed: Vec<PathBuf> =
            [r"CLAUDE.md", r"rules\a.md", r"skills\x\SKILL.md", r"agents\a.md", r"commands\c.md"]
                .iter()
                .map(|rel| f.file(&format!(r"{account}\{rel}")))
                .collect();
        let denied: Vec<PathBuf> = [
            format!(r"{account}\settings.json"),
            format!(r"{account}\.credentials.json"),
            format!(r"{account}\skills\.credentials.json"),
            format!(r"{account}\projects\x.jsonl"),
            r"home\db\monolith.sqlite".to_string(),
        ]
        .iter()
        .map(|rel| f.file(rel))
        .collect();
        let rows: Vec<Value> =
            allowed.iter().chain(&denied).map(|p| json!({ "path": p.display().to_string() })).collect();
        f.report(json!({ "memoryFiles": rows }));
        for path in &allowed {
            assert!(f.open(path).is_ok(), "{}", path.display());
        }
        for path in &denied {
            assert_eq!(f.open(path).unwrap_err(), "denied", "{}", path.display());
        }
    }

    /// A folder of the account's that became a link opens nothing outside it.
    #[cfg(windows)]
    #[test]
    fn a_linked_folder_of_the_account_opens_nothing() {
        let f = Fixture::new();
        let secret = f.file(r"home\db\monolith.sqlite");
        let skills = f.at(r"home\profiles\ab12cd34\claude\skills");
        let made = std::process::Command::new("cmd")
            .args(["/d", "/c", "mklink", "/J"])
            .arg(&skills)
            .arg(secret.parent().unwrap())
            .output()
            .unwrap();
        assert!(made.status.success(), "{made:?}");
        let through = skills.join("monolith.sqlite");
        f.report(json!({ "memoryFiles": [{ "path": through.display().to_string() }] }));
        assert_eq!(f.open(&through).unwrap_err(), "denied");
    }
}
