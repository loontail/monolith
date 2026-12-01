#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant};

use monolith_core::{
    BlockKind, EventKind, EventSource, IdentityPin, InteractionKind, InteractionOption, ItemId, OptionKind, ProviderId,
    RepoInfo, RequestId, TurnId, VendorSessionRef,
};
use serde_json::json;

use super::*;

type TestResult = std::result::Result<(), Box<dyn std::error::Error>>;

fn sid(id: &str) -> SessionId {
    SessionId::new(id)
}

fn profile(id: &str, label: &str, created: i64) -> Profile {
    Profile {
        id: ProfileId::new(id),
        provider_id: ProviderId::new("claude"),
        label: label.to_string(),
        color: "#4f9fd5".to_string(),
        home_dir: Some(PathBuf::from(format!(r"D:\monolith-test\profiles\{id}\claude"))),
        identity_pin: None,
        created_at: Timestamp(created),
    }
}

fn project(id: &str, path: &str) -> Project {
    let name = Path::new(path).file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    Project { id: ProjectId::new(id), name, path: PathBuf::from(path), repo: None }
}

fn session(id: &str, profile: &str, project: &str, created: i64) -> Session {
    Session {
        id: sid(id),
        provider_id: ProviderId::new("claude"),
        profile_id: ProfileId::new(profile),
        project_id: ProjectId::new(project),
        worktree_id: None,
        vendor_sessions: vec![VendorSessionRef {
            vendor_session_id: format!("vendor-{id}"),
            transcript_path: Some(PathBuf::from(format!(r"D:\monolith-test\{id}.jsonl"))),
            started_at: Timestamp(created),
            profile_id: None,
        }],
        title: format!("Session {id}"),
        status: SessionStatus::Idle,
        parent_session_id: None,
        created_at: Timestamp(created),
        archived: false,
        started_identity: None,
        fork: None,
        moves: Vec::new(),
    }
}

fn event(session: &str, ts: i64, kind: EventKind) -> Event {
    Event::new(sid(session), Timestamp(ts), kind, EventSource::Hook, json!({ "ts": ts }))
}

fn request(id: &str, session: &str) -> InteractionRequest {
    InteractionRequest {
        id: RequestId::new(id),
        session_id: sid(session),
        item_id: None,
        kind: InteractionKind::Permission,
        title: format!("Allow {id}?"),
        payload: json!({ "tool_name": "Write", "tool_input": { "file_path": "src/main.rs" } }),
        options: vec![InteractionOption {
            id: "allow".to_string(),
            label: "Allow once".to_string(),
            kind: OptionKind::AllowOnce,
            scope: None,
            detail: None,
            scopes: vec![],
        }],
        form: None,
        expires_at: None,
    }
}

/// Profiles alpha ("Work") and beta ("Home"); projects p1 `C:\work\repo` and p2
/// `D:\src\tool`; sessions s1 (alpha, p1), s2 (alpha, p2), s3 (beta, p1).
fn seed(store: &Store) -> Result<()> {
    store.upsert_profile(&profile("alpha", "Work", 10))?;
    store.upsert_profile(&Profile { color: "#d58f4f".to_string(), ..profile("beta", "Home", 20) })?;
    store.upsert_project(&project("p1", r"C:\work\repo"))?;
    store.upsert_project(&project("p2", r"D:\src\tool"))?;
    store.upsert_session(&session("s1", "alpha", "p1", 1000))?;
    store.upsert_session(&session("s2", "alpha", "p2", 2000))?;
    store.upsert_session(&session("s3", "beta", "p1", 3000))?;
    Ok(())
}

fn seeded() -> Result<Store> {
    let store = Store::open_in_memory()?;
    seed(&store)?;
    Ok(store)
}

fn count(store: &Store, sql: &str) -> i64 {
    store.lock().query_row(sql, [], |row| row.get(0)).unwrap()
}

/// Appends a prompt event and indexes `text` for it.
fn index(store: &Store, session: &str, ts: i64, text: &str) -> Result<u64> {
    let mut ev = event(session, ts, EventKind::UserPrompt);
    let seq = store.append_event(&mut ev)?;
    store.index_text(&ev.session_id, seq, text)?;
    Ok(seq)
}

/// FTS5's own check of the index against its external content table.
fn assert_fts_consistent(store: &Store) -> TestResult {
    store.lock().execute("INSERT INTO search_fts (search_fts, rank) VALUES ('integrity-check', 1)", [])?;
    Ok(())
}

fn session_ids(rows: &[SessionRow]) -> Vec<&str> {
    rows.iter().map(|row| row.session.id.as_str()).collect()
}

// The tables and opening

#[test]
fn the_tables_are_created_once() -> TestResult {
    let dir = tempfile::tempdir()?;
    let path = dir.path().join("monolith.sqlite");
    let layout = migrations::layout(migrations::TABLES);
    {
        let store = Store::open(&path)?;
        let conn = store.lock();
        assert_eq!(migrations::user_version(&conn)?, layout);
        let mode: String = conn.pragma_query_value(None, "journal_mode", |row| row.get(0))?;
        assert_eq!(mode, "wal");
        let foreign_keys: i64 = conn.pragma_query_value(None, "foreign_keys", |row| row.get(0))?;
        assert_eq!(foreign_keys, 1);
        let synchronous: i64 = conn.pragma_query_value(None, "synchronous", |row| row.get(0))?;
        assert_eq!(synchronous, 1, "NORMAL");
        let app_id: i64 = conn.pragma_query_value(None, "application_id", |row| row.get(0))?;
        assert_eq!(app_id, migrations::APPLICATION_ID);
    }
    let store = Store::open(&path)?;
    migrations::create(&mut store.lock())?;
    assert_eq!(migrations::user_version(&store.lock())?, layout);
    for table in [
        "settings",
        "profiles",
        "projects",
        "sessions",
        "events",
        "interactions",
        "search_docs",
        "search_fts",
        "attachments",
        "git_folders",
        "git_journal",
        "git_project_repos",
        "worktrees",
        "git_profiles",
        "git_hosts",
        "git_repos",
        "browser_profiles",
    ] {
        let found =
            count(&store, &format!("SELECT count(*) FROM sqlite_schema WHERE type = 'table' AND name = '{table}'"));
        assert_eq!(found, 1, "{table}");
    }
    assert_eq!(migrations::user_version(&Store::open_in_memory()?.lock())?, layout);
    Ok(())
}

#[test]
fn a_failed_creation_leaves_the_database_empty() -> TestResult {
    let mut conn = Connection::open_in_memory()?;
    let broken = [migrations::TABLES[0], "CREATE TABLE half_done (a INTEGER); SELECT no_such_function();"];
    assert!(migrations::create_with(&mut conn, &broken).is_err());
    assert_eq!(migrations::user_version(&conn)?, 0);
    let objects: i64 = conn.query_row("SELECT count(*) FROM sqlite_schema", [], |r| r.get(0))?;
    assert_eq!(objects, 0);
    let fixed = [migrations::TABLES[0], "CREATE TABLE half_done (a INTEGER);"];
    migrations::create_with(&mut conn, &fixed)?;
    assert_eq!(migrations::user_version(&conn)?, migrations::layout(&fixed));
    // Tables of another layout are never added to these.
    assert!(matches!(migrations::create_with(&mut conn, &broken), Err(StoreError::OtherLayout { .. })));
    Ok(())
}

/// The stamp follows the tables by itself: whoever edits the SQL has nothing to remember.
#[test]
fn every_change_of_the_tables_is_another_layout() {
    let of = |sql: &str| migrations::layout(&[sql]);
    let base = of("CREATE TABLE a (\n    id TEXT\n);");
    for other in [
        "CREATE TABLE a (\n    id TEXT NOT NULL\n);",
        "CREATE TABLE a (\n    id TEXT,\n    n INTEGER\n);",
        "CREATE TABLE a (\n    id TEXT\n);\nCREATE INDEX i ON a (id);",
        "",
    ] {
        assert_ne!(of(other), base, "{other}");
    }
    assert_ne!(migrations::layout(&["CREATE TABLE a (id);", "CREATE TABLE b (id);"]), of("CREATE TABLE a (id);"));
    // A word about a table, or another indent or line end, is not.
    for same in
        ["-- what a is\nCREATE TABLE a (\n    id TEXT -- the id\n);\n\n", "CREATE TABLE a (\r\n  id TEXT\r\n);\r\n"]
    {
        assert_eq!(of(same), base, "{same}");
    }
    // A positive `user_version`, and never that of an empty file.
    for layout in [base, migrations::layout(&[]), migrations::layout(migrations::TABLES)] {
        assert!(layout > 0 && i32::try_from(layout).is_ok(), "{layout:08x}");
    }
}

/// The folder of a data root that another build ran on: its database is neither read nor
/// changed, and this build's chats are stored.
#[test]
fn a_database_of_another_layout_stays_where_it_is_and_chats_are_stored() -> TestResult {
    let dir = tempfile::tempdir()?;
    // A file of another layout: a column without a default that this build does not know.
    let sessions = "CREATE TABLE sessions (\n";
    assert!(migrations::TABLES[0].contains(sessions));
    let other = migrations::TABLES[0].replace(sessions, &format!("{sessions}    transport TEXT NOT NULL,\n"));
    let name = |files: &[&str]| format!("monolith-{:08x}.sqlite", migrations::layout(files));
    assert_ne!(name(&[&other]), migrations::file_name());
    assert_eq!(name(migrations::TABLES), migrations::file_name());
    // One named without a stamp, at a version an earlier build counted up.
    let plain = dir.path().join("monolith.sqlite");
    let stamped = dir.path().join(name(&[&other]));
    for (path, version) in [(&plain, Some(4)), (&stamped, None)] {
        let mut conn = Connection::open(path)?;
        migrations::create_with(&mut conn, &[&other])?;
        if let Some(version) = version {
            conn.pragma_update(None, "user_version", version)?;
        }
        conn.execute("INSERT INTO settings (key, value) VALUES ('ui.theme', '\"dark\"')", [])?;
    }
    let before = (std::fs::read(&plain)?, std::fs::read(&stamped)?);
    {
        let store = Store::open_in(dir.path())?;
        assert_eq!(store.setting_get("ui.theme")?, None, "nothing is read from the others");
        seed(&store)?;
        assert!(store.get_session(&sid("s1"))?.is_some());
    }
    assert_eq!((std::fs::read(&plain)?, std::fs::read(&stamped)?), before);
    let again = Store::open_in(dir.path())?;
    assert!(again.get_session(&sid("s1"))?.is_some(), "the same file on the next start");

    // Opened by its path, such a file is refused and stays as it is.
    for (path, version) in [(&plain, 4), (&stamped, migrations::layout(&[&other]))] {
        assert!(matches!(Store::open(path), Err(StoreError::OtherLayout { found, expected })
            if found == version && expected == migrations::layout(migrations::TABLES)));
    }
    assert_eq!((std::fs::read(&plain)?, std::fs::read(&stamped)?), before);
    Ok(())
}

#[test]
fn refuses_a_database_of_another_application() -> TestResult {
    let dir = tempfile::tempdir()?;
    let tables = dir.path().join("tables.sqlite");
    Connection::open(&tables)?.execute_batch("CREATE TABLE notes (body TEXT);")?;
    assert!(matches!(Store::open(&tables), Err(StoreError::Invalid(_))));

    let other_app = dir.path().join("other.sqlite");
    Connection::open(&other_app)?.pragma_update(None, "application_id", 42)?;
    assert!(matches!(Store::open(&other_app), Err(StoreError::Invalid(_))));
    Ok(())
}

#[test]
fn a_poisoned_mutex_is_recovered_and_the_open_transaction_rolled_back() -> TestResult {
    let store = Arc::new(seeded()?);
    let worker = Arc::clone(&store);
    let joined = std::thread::spawn(move || {
        let mut conn = worker.lock();
        let tx = conn.transaction().unwrap();
        tx.execute("INSERT INTO settings (key, value) VALUES ('half', '1')", []).unwrap();
        panic!("poisoning the store mutex on purpose");
    })
    .join();
    assert!(joined.is_err());
    assert!(store.conn.is_poisoned());
    assert_eq!(store.setting_get("half")?, None);
    store.setting_set("after", &json!(true))?;
    assert_eq!(store.setting_get("after")?, Some(json!(true)));
    Ok(())
}

// Settings

#[test]
fn settings_round_trip() -> TestResult {
    let store = Store::open_in_memory()?;
    assert_eq!(store.setting_get("ui.theme")?, None);
    store.setting_set("ui.theme", &json!("dark"))?;
    assert_eq!(store.setting_get("ui.theme")?, Some(json!("dark")));
    let nested = json!({ "mode": "light", "contrast": [1, 2.5, null], "label": "Тема" });
    store.setting_set("ui.theme", &nested)?;
    assert_eq!(store.setting_get("ui.theme")?, Some(nested));
    store.setting_set("ui.language", &serde_json::Value::Null)?;
    assert_eq!(store.setting_get("ui.language")?, Some(serde_json::Value::Null));
    assert!(matches!(store.setting_set("", &json!(1)), Err(StoreError::Invalid(_))));
    // A delete is idempotent and leaves the other keys.
    store.setting_delete("ui.theme")?;
    store.setting_delete("ui.theme")?;
    assert_eq!(store.setting_get("ui.theme")?, None);
    assert_eq!(store.setting_get("ui.language")?, Some(serde_json::Value::Null));
    Ok(())
}

// Profiles

#[test]
fn profile_crud() -> TestResult {
    let store = Store::open_in_memory()?;
    let mut work = profile("work1234", "Work", 200);
    let home = profile("default", "Home", 100);
    store.upsert_profile(&work)?;
    store.upsert_profile(&home)?;
    assert_eq!(store.get_profile(&work.id)?, Some(work.clone()));
    assert_eq!(store.list_profiles()?, vec![home.clone(), work.clone()]);

    work.label = "Job".to_string();
    work.color = "#ff0000".to_string();
    work.identity_pin = Some(IdentityPin {
        auth_method: "claude.ai".to_string(),
        config_directory: PathBuf::from(r"D:\monolith-test\profiles\work1234\claude"),
        organization_id: Some("org-placeholder".to_string()),
        email_hash: None,
        pinned_at: Timestamp(300),
    });
    store.upsert_profile(&work)?;
    assert_eq!(store.get_profile(&work.id)?, Some(work.clone()));
    assert_eq!(store.list_profiles()?.len(), 2);
    assert_eq!(store.get_profile(&ProfileId::new("nobody"))?, None);
    assert!(matches!(store.upsert_profile(&profile("Bad_Id", "Bad", 1)), Err(StoreError::Invalid(_))));
    Ok(())
}

#[test]
fn deleting_a_profile_needs_its_sessions_gone() -> TestResult {
    let store = seeded()?;
    let alpha = ProfileId::new("alpha");
    assert!(matches!(store.delete_profile(&alpha), Err(StoreError::Invalid(_))));
    assert!(store.get_profile(&alpha)?.is_some());

    store.delete_session(&sid("s1"))?;
    store.delete_session(&sid("s2"))?;
    store.delete_profile(&alpha)?;
    assert_eq!(store.get_profile(&alpha)?, None);
    store.delete_profile(&alpha)?;
    assert_eq!(store.list_profiles()?.len(), 1);
    Ok(())
}

// Projects

#[test]
fn project_crud_and_path_lookup() -> TestResult {
    let store = Store::open_in_memory()?;
    let repo = Project {
        id: ProjectId::new("p1"),
        name: "Repo".to_string(),
        path: PathBuf::from(r"C:\Work\Repo"),
        repo: Some(RepoInfo {
            root: PathBuf::from(r"C:\Work\Repo"),
            branch: Some("main".to_string()),
            head: Some("0123abcd".to_string()),
        }),
    };
    store.upsert_project(&repo)?;
    assert_eq!(store.get_project(&repo.id)?, Some(repo.clone()));
    assert_eq!(store.find_project_by_path(Path::new(r"C:\Work\Repo"))?, Some(repo.clone()));
    assert_eq!(store.find_project_by_path(Path::new(r"C:\Work\Other"))?, None);
    assert_eq!(store.get_project(&ProjectId::new("nope"))?, None);

    let moved = Project { path: PathBuf::from(r"D:\src\repo"), ..repo.clone() };
    store.upsert_project(&moved)?;
    assert_eq!(store.find_project_by_path(Path::new(r"C:\Work\Repo"))?, None);
    assert_eq!(store.find_project_by_path(Path::new(r"D:\src\repo"))?, Some(moved.clone()));

    let first = project("p0", r"C:\a");
    store.upsert_project(&first)?;
    assert_eq!(store.list_projects()?, vec![first, moved.clone()]);

    let renamed = Project { name: "The repo".to_string(), ..moved };
    store.upsert_project(&renamed)?;
    assert_eq!(store.get_project(&renamed.id)?.map(|p| p.name), Some("The repo".to_string()));
    Ok(())
}

#[test]
fn deleting_a_project_needs_its_sessions_gone_and_keeps_the_folder() -> TestResult {
    let tmp = tempfile::tempdir()?;
    let folder = tmp.path().join("repo");
    std::fs::create_dir(&folder)?;
    let store = seeded()?;
    store.upsert_project(&project("p3", &folder.to_string_lossy()))?;
    store.delete_project(&ProjectId::new("p3"))?;
    assert_eq!(store.get_project(&ProjectId::new("p3"))?, None);
    assert!(folder.is_dir(), "only the record goes, never the folder");
    store.delete_project(&ProjectId::new("p3"))?;
    store.delete_project(&ProjectId::new("never-existed"))?;

    // p1 has s1 and s3; an archived session counts too.
    let p1 = ProjectId::new("p1");
    store.set_session_archived(&sid("s3"), true)?;
    match store.delete_project(&p1) {
        Err(StoreError::InUse { what, sessions }) => {
            assert_eq!(sessions, 2);
            assert!(what.contains("p1"), "{what}");
        }
        other => panic!("expected InUse, got {other:?}"),
    }
    assert!(store.get_project(&p1)?.is_some());
    store.delete_session(&sid("s1"))?;
    assert!(matches!(store.delete_project(&p1), Err(StoreError::InUse { sessions: 1, .. })));
    store.delete_session(&sid("s3"))?;
    store.delete_project(&p1)?;
    assert_eq!(store.get_project(&p1)?, None);
    assert!(store.find_project_by_path(Path::new(r"C:\work\repo"))?.is_none());
    assert_eq!(store.list_projects()?.len(), 1);
    Ok(())
}

#[cfg(windows)]
#[test]
fn project_paths_compare_case_insensitively_on_windows() -> TestResult {
    let store = Store::open_in_memory()?;
    let repo = project("p1", r"C:\Work\Repo");
    store.upsert_project(&repo)?;
    for probe in [r"c:\work\repo", r"C:\WORK\REPO\", "C:/Work/Repo", r"\\?\C:\Work\Repo"] {
        assert_eq!(store.find_project_by_path(Path::new(probe))?, Some(repo.clone()), "{probe}");
    }
    assert!(matches!(store.upsert_project(&project("p2", r"c:\work\REPO")), Err(StoreError::Invalid(_))));
    let cyrillic = project("p3", r"D:\Проекты\Код");
    store.upsert_project(&cyrillic)?;
    assert_eq!(store.find_project_by_path(Path::new(r"d:\проекты\КОД"))?, Some(cyrillic));
    Ok(())
}

/// Off Windows a folder is its exact path: a trailing separator is dropped, the case is kept.
#[cfg(not(windows))]
#[test]
fn project_paths_compare_exactly_elsewhere() -> TestResult {
    let store = Store::open_in_memory()?;
    let repo = project("p1", "/Users/u/Work/Repo");
    store.upsert_project(&repo)?;
    for probe in ["/Users/u/Work/Repo", "/Users/u/Work/Repo/", "/Users/u/Work/Repo//"] {
        assert_eq!(store.find_project_by_path(Path::new(probe))?, Some(repo.clone()), "{probe}");
    }
    assert!(matches!(store.upsert_project(&project("p2", "/Users/u/Work/Repo/")), Err(StoreError::Invalid(_))));
    assert_eq!(store.find_project_by_path(Path::new("/users/u/work/repo"))?, None);
    Ok(())
}

// Sessions

#[test]
fn session_crud_and_updates() -> TestResult {
    let store = seeded()?;
    assert_eq!(store.get_session(&sid("s1"))?, Some(session("s1", "alpha", "p1", 1000)));
    assert_eq!(store.get_session(&sid("nope"))?, None);

    store.set_session_title(&sid("s1"), "Renamed")?;
    store.set_session_status(&sid("s1"), SessionStatus::Blocked(BlockKind::Question))?;
    store.set_session_archived(&sid("s2"), true)?;
    let s1 = store.get_session(&sid("s1"))?.unwrap();
    assert_eq!(s1.title, "Renamed");
    assert_eq!(s1.status, SessionStatus::Blocked(BlockKind::Question));
    assert!(store.get_session(&sid("s2"))?.unwrap().archived);
    assert_eq!(count(&store, "SELECT count(*) FROM sessions WHERE status = 'blocked' AND title = 'Renamed'"), 1);
    assert_eq!(count(&store, "SELECT count(*) FROM sessions WHERE archived = 1"), 1);

    // A title only over the one it may replace.
    assert!(!store.set_session_title_if(&sid("s1"), "Picked", |t| t.is_empty())?);
    assert_eq!(store.get_session(&sid("s1"))?.unwrap().title, "Renamed");
    assert!(store.set_session_title_if(&sid("s1"), "Picked", |t| t == "Renamed")?);
    assert_eq!(store.get_session(&sid("s1"))?.unwrap().title, "Picked");
    store.set_session_title(&sid("s1"), "Renamed")?;
    assert!(matches!(store.set_session_title_if(&sid("nope"), "x", |_| true), Err(StoreError::NotFound(_))));

    for missing in [
        store.set_session_title(&sid("nope"), "x"),
        store.set_session_status(&sid("nope"), SessionStatus::Idle),
        store.set_session_archived(&sid("nope"), true),
    ] {
        assert!(matches!(missing, Err(StoreError::NotFound(_))));
    }

    let mut s1 = s1;
    s1.vendor_sessions.push(VendorSessionRef {
        vendor_session_id: "vendor-s1-b".to_string(),
        transcript_path: None,
        started_at: Timestamp(1500),
        profile_id: None,
    });
    s1.worktree_id = Some("wt-1".into());
    s1.started_identity = Some("0a1b2c3d4e5f60718293a4b5".into());
    store.upsert_session(&s1)?;
    let back = store.get_session(&sid("s1"))?.unwrap();
    assert_eq!(back, s1);
    let column: String =
        store.lock().query_row("SELECT started_identity FROM sessions WHERE id = 's1'", [], |r| r.get(0))?;
    assert_eq!(column, "0a1b2c3d4e5f60718293a4b5", "the column copies the JSON");
    assert_eq!(back.current_vendor_session().map(|v| v.vendor_session_id.as_str()), Some("vendor-s1-b"));
    Ok(())
}

#[test]
fn session_references_are_checked_and_the_profile_is_fixed() -> TestResult {
    let store = seeded()?;
    assert!(matches!(store.upsert_session(&session("s9", "ghost", "p1", 1)), Err(StoreError::NotFound(_))));
    assert!(matches!(store.upsert_session(&session("s9", "alpha", "ghost", 1)), Err(StoreError::NotFound(_))));
    assert!(matches!(store.upsert_session(&session("s1", "beta", "p1", 1000)), Err(StoreError::Invalid(_))));
    assert_eq!(store.get_session(&sid("s1"))?.unwrap().profile_id.as_str(), "alpha");
    Ok(())
}

/// Only `move_session` changes a chat's account, in one transaction
/// with its event, and only from the account the caller expects.
#[test]
fn a_move_writes_the_account_and_its_event_together() -> TestResult {
    let store = seeded()?;
    let mut s1 = store.get_session(&sid("s1"))?.unwrap();
    let moved = |to: &str| monolith_core::Moving {
        to: ProfileId::new(to),
        from_name: "Alpha".into(),
        to_name: "Beta".into(),
        source: Some("vendor-s1".into()),
        vendor_session: "vendor-s1-in-beta".into(),
        identity: None,
        at: Timestamp(2000),
    };
    s1.move_account(moved("beta"));
    let mut e =
        Event::new(sid("s1"), Timestamp(2000), EventKind::Other("accountMoved".into()), EventSource::App, json!({}));
    let seq = store.move_session(&mut s1, &ProfileId::new("alpha"), &mut e)?;
    assert_eq!(e.seq, seq);
    let back = store.get_session(&sid("s1"))?.unwrap();
    assert_eq!(back.profile_id.as_str(), "beta");
    assert_eq!(back.moves[0].seq, seq, "the move knows its event");
    assert_eq!(store.events_after(&sid("s1"), seq - 1, 10)?.len(), 1);
    assert_eq!(count(&store, "SELECT count(*) FROM sessions WHERE id = 's1' AND profile_id = 'beta'"), 1);
    // `upsert_session` still keeps the account.
    let mut other = back.clone();
    other.profile_id = ProfileId::new("alpha");
    assert!(matches!(store.upsert_session(&other), Err(StoreError::Invalid(_))));

    // The wrong account expected, a gone target, another session's event: nothing is written.
    let last = store.last_seq(&sid("s1"))?;
    let mut again = back.clone();
    again.undo_move();
    let mut e2 = Event::new(
        sid("s1"),
        Timestamp(2100),
        EventKind::Other("accountMoveUndone".into()),
        EventSource::App,
        json!({}),
    );
    assert!(matches!(store.move_session(&mut again, &ProfileId::new("alpha"), &mut e2), Err(StoreError::Invalid(_))));
    let mut ghost = back.clone();
    ghost.profile_id = ProfileId::new("ghost");
    assert!(matches!(store.move_session(&mut ghost, &ProfileId::new("beta"), &mut e2), Err(StoreError::NotFound(_))));
    let mut foreign = Event::new(sid("s2"), Timestamp(2100), EventKind::Other("x".into()), EventSource::App, json!({}));
    assert!(store.move_session(&mut again, &ProfileId::new("beta"), &mut foreign).is_err());
    assert_eq!(store.last_seq(&sid("s1"))?, last);
    assert_eq!(store.get_session(&sid("s1"))?.unwrap().profile_id.as_str(), "beta");
    // Undo: back to the account it came from, with its own event.
    let seq2 = store.move_session(&mut again, &ProfileId::new("beta"), &mut e2)?;
    assert!(seq2 > seq);
    let back = store.get_session(&sid("s1"))?.unwrap();
    assert_eq!(back.profile_id.as_str(), "alpha");
    assert!(back.moves.is_empty());
    Ok(())
}

#[test]
fn list_sessions_filters() -> TestResult {
    let store = seeded()?;
    store.set_session_archived(&sid("s2"), true)?;
    let list = |profile: Option<&str>, project: Option<&str>, include_archived: bool| -> Result<Vec<String>> {
        let filter = SessionFilter {
            profile_id: profile.map(ProfileId::new),
            project_id: project.map(ProjectId::new),
            include_archived,
        };
        let mut ids: Vec<String> = store.list_sessions(&filter)?.into_iter().map(|row| row.session.id.0).collect();
        ids.sort();
        Ok(ids)
    };
    assert_eq!(list(None, None, false)?, ["s1", "s3"]);
    assert_eq!(list(None, None, true)?, ["s1", "s2", "s3"]);
    assert_eq!(list(Some("alpha"), None, false)?, ["s1"]);
    assert_eq!(list(Some("alpha"), None, true)?, ["s1", "s2"]);
    assert_eq!(list(None, Some("p1"), false)?, ["s1", "s3"]);
    assert_eq!(list(Some("beta"), Some("p1"), false)?, ["s3"]);
    assert!(list(Some("beta"), Some("p2"), true)?.is_empty());
    assert!(list(Some("ghost"), None, true)?.is_empty());
    Ok(())
}

#[test]
fn list_sessions_projection_joins_counts_and_orders_by_activity() -> TestResult {
    let store = seeded()?;
    store.append_event(&mut event("s1", 5000, EventKind::UserPrompt))?;
    store.append_event(&mut event("s1", 4000, EventKind::AgentText))?; // late, out of order
    store.append_event(&mut event("s3", 7000, EventKind::UserPrompt))?;
    store.upsert_interaction(&request("r1", "s1"), InteractionState::Open)?;
    store.upsert_interaction(&request("r2", "s1"), InteractionState::Open)?;
    store.upsert_interaction(&request("r3", "s1"), InteractionState::Answered)?;
    store.upsert_interaction(&request("r4", "s3"), InteractionState::Expired)?;

    let rows = store.list_sessions(&SessionFilter { include_archived: true, ..SessionFilter::default() })?;
    assert_eq!(session_ids(&rows), ["s3", "s1", "s2"]);
    let s1 = &rows[1];
    assert_eq!(s1.project_path, PathBuf::from(r"C:\work\repo"));
    assert_eq!((s1.profile_label.as_str(), s1.profile_color.as_str()), ("Work", "#4f9fd5"));
    assert_eq!(s1.last_event_at, Some(Timestamp(5000)));
    assert_eq!(s1.open_interactions, 2);
    assert_eq!(s1.running_subagents, 0);
    let s3 = &rows[0];
    assert_eq!((s3.profile_label.as_str(), s3.profile_color.as_str()), ("Home", "#d58f4f"));
    assert_eq!(s3.open_interactions, 0);
    let s2 = &rows[2];
    assert_eq!(s2.last_event_at, None);
    assert_eq!(s2.project_path, PathBuf::from(r"D:\src\tool"));
    assert!(rows.iter().all(|row| !row.interrupted));
    Ok(())
}

#[test]
fn list_sessions_says_when_an_app_exit_cut_a_turn() -> TestResult {
    let store = seeded()?;
    let status = |session: &str, ts: i64, payload: serde_json::Value| -> Result<u64> {
        let mut e = Event::new(sid(session), Timestamp(ts), EventKind::StatusChanged, EventSource::App, payload);
        store.append_event(&mut e)
    };
    let interrupted = |store: &Store| -> Result<Vec<(String, bool)>> {
        let rows = store.list_sessions(&SessionFilter::default())?;
        let mut out: Vec<(String, bool)> = rows.into_iter().map(|r| (r.session.id.0, r.interrupted)).collect();
        out.sort();
        Ok(out)
    };
    // s1: the startup pass ended a turn; s2: it ended a chat idle at its prompt; s3: the
    // user's Stop, after an earlier app exit that cut a turn.
    status("s1", 10, json!({ "state": "working", "status": { "state": "working" } }))?;
    status("s1", 11, json!({ "state": "exited", "reason": "appExit", "interrupted": true }))?;
    store.append_event(&mut event("s1", 12, EventKind::ProcessExited))?;
    status("s2", 10, json!({ "state": "exited", "reason": "appExit", "interrupted": false }))?;
    status("s3", 10, json!({ "state": "exited", "reason": "appExit", "interrupted": true }))?;
    status("s3", 20, json!({ "state": "exited", "reason": null }))?;
    for id in ["s1", "s2", "s3"] {
        store.set_session_status(&sid(id), SessionStatus::Exited)?;
    }
    assert_eq!(interrupted(&store)?, [("s1".into(), true), ("s2".into(), false), ("s3".into(), false)]);
    // A chat that runs again is no longer interrupted, whatever its log says.
    store.set_session_status(&sid("s1"), SessionStatus::Working)?;
    assert!(interrupted(&store)?.iter().all(|(_, flag)| !flag));
    Ok(())
}

/// A turn refused at a limit stops the chat until something is sent again or another turn ends;
/// its `limit` is what the row tells.
#[test]
fn list_sessions_says_when_a_limit_stopped_the_latest_turn() -> TestResult {
    let store = seeded()?;
    for id in ["s4", "s5", "s6"] {
        store.upsert_session(&session(id, "alpha", "p1", 4000))?;
    }
    let add = |session: &str, ts: i64, kind: EventKind, payload: serde_json::Value| -> Result<u64> {
        store.append_event(&mut Event::new(sid(session), Timestamp(ts), kind, EventSource::Stream, payload))
    };
    let refused = json!({ "subtype": "success", "cause": "limit",
        "limit": { "resetsAt": 1_800_000_000_000_i64, "window": "five_hour" }, "message": "", "interrupted": false });
    let status = json!({ "state": "idle", "status": { "state": "idle" } });
    // s1: refused, then only its status; s2: refused, then the user sent again; s3: refused, then
    // a turn of the CLI's own completed; s4: another failure; s5: a limit the CLI did not time;
    // s6: refused while the plan's included usage is used up.
    for id in ["s1", "s2", "s3", "s4", "s5", "s6"] {
        add(id, 10, EventKind::UserPrompt, json!({ "text": "go" }))?;
    }
    add("s1", 20, EventKind::TurnFailed, refused.clone())?;
    add("s1", 21, EventKind::StatusChanged, status.clone())?;
    add("s1", 22, EventKind::RateLimitUpdated, json!({ "status": "rejected" }))?;
    add("s2", 20, EventKind::TurnFailed, refused.clone())?;
    add("s2", 30, EventKind::UserPrompt, json!({ "text": "again", "queued": false }))?;
    add("s3", 20, EventKind::TurnFailed, refused)?;
    add("s3", 30, EventKind::TurnCompleted, json!({ "subtype": "success" }))?;
    add("s4", 20, EventKind::TurnFailed, json!({ "cause": "overloaded", "limit": null }))?;
    add("s5", 20, EventKind::TurnFailed, json!({ "cause": "limit", "limit": null }))?;
    add(
        "s6",
        20,
        EventKind::TurnFailed,
        json!({ "cause": "limit", "limit": { "resetsAt": null, "window": "credits" } }),
    )?;
    add("s6", 21, EventKind::StatusChanged, status)?;
    let rows = store.list_sessions(&SessionFilter { include_archived: true, ..SessionFilter::default() })?;
    let mut stops: Vec<(String, Option<LimitStop>)> =
        rows.into_iter().map(|r| (r.session.id.0, r.limit_stop)).collect();
    stops.sort_by(|a, b| a.0.cmp(&b.0));
    let stop = |at: Option<i64>, window: Option<&str>| {
        Some(LimitStop { resets_at: at.map(Timestamp), window: window.map(str::to_owned) })
    };
    assert_eq!(
        stops,
        [
            ("s1".into(), stop(Some(1_800_000_000_000), Some("five_hour"))),
            ("s2".into(), None),
            ("s3".into(), None),
            ("s4".into(), None),
            ("s5".into(), stop(None, None)),
            ("s6".into(), stop(None, Some("credits"))),
        ]
    );
    Ok(())
}

#[test]
fn delete_session_cascades_to_events_interactions_and_search() -> TestResult {
    let store = seeded()?;
    for ts in 1..=3 {
        index(&store, "s1", ts, &format!("shared words number {ts}"))?;
    }
    index(&store, "s3", 9, "shared words elsewhere")?;
    store.upsert_interaction(&request("r1", "s1"), InteractionState::Open)?;
    store.upsert_interaction(&request("r3", "s3"), InteractionState::Open)?;
    let mut child = session("s1-child", "alpha", "p1", 5000);
    child.parent_session_id = Some(sid("s1"));
    store.upsert_session(&child)?;

    store.delete_session(&sid("s1"))?;
    assert_eq!(store.get_session(&sid("s1"))?, None);
    assert!(store.events_after(&sid("s1"), 0, 100)?.is_empty());
    assert_eq!(count(&store, "SELECT count(*) FROM events WHERE session_id = 's1'"), 0);
    assert_eq!(count(&store, "SELECT count(*) FROM interactions WHERE session_id = 's1'"), 0);
    assert_eq!(count(&store, "SELECT count(*) FROM search_docs WHERE session_id = 's1'"), 0);
    let hits = store.search_chats("shared", 10)?;
    assert_eq!(hits.iter().map(|h| h.session_id.as_str()).collect::<Vec<_>>(), ["s3"]);
    assert_eq!(store.open_interactions(None)?.len(), 1);
    assert_eq!(store.get_session(&sid("s1-child"))?.unwrap().parent_session_id, Some(sid("s1")));
    assert_fts_consistent(&store)?;
    store.delete_session(&sid("s1"))?;
    Ok(())
}

// Event log

#[test]
fn events_round_trip_and_page_in_order() -> TestResult {
    let store = seeded()?;
    let mut first = Event {
        seq: 99,
        ts: Timestamp(10),
        session_id: sid("s1"),
        turn_id: Some(TurnId::new("turn-1")),
        item_id: Some(ItemId::new("item-1")),
        kind: EventKind::Other("vendor.custom".to_string()),
        payload: json!({ "text": "hello", "nested": [1, { "a": null }], "ru": "привет" }),
        source: EventSource::Stream,
        raw: Some(json!({ "vendor": "shape" })),
    };
    assert_eq!(store.append_event(&mut first)?, 1);
    assert_eq!(first.seq, 1);
    for ts in 2..=25 {
        let mut ev = event("s1", 10 + ts, EventKind::UserPrompt);
        assert_eq!(store.append_event(&mut ev)?, ts as u64);
    }

    let page = store.events_after(&sid("s1"), 0, 10)?;
    assert_eq!(page.iter().map(|e| e.seq).collect::<Vec<_>>(), (1..=10).collect::<Vec<u64>>());
    assert_eq!(page[0], first);
    assert_eq!(page[1].kind, EventKind::UserPrompt);
    assert_eq!(page[1].raw, None);
    let page = store.events_after(&sid("s1"), 10, 10)?;
    assert_eq!(page.iter().map(|e| e.seq).collect::<Vec<_>>(), (11..=20).collect::<Vec<u64>>());
    let page = store.events_after(&sid("s1"), 20, 10)?;
    assert_eq!(page.iter().map(|e| e.seq).collect::<Vec<_>>(), (21..=25).collect::<Vec<u64>>());
    assert!(store.events_after(&sid("s1"), 25, 10)?.is_empty());
    assert!(store.events_after(&sid("s1"), u64::MAX, 10)?.is_empty());
    assert!(store.events_after(&sid("s1"), 0, 0)?.is_empty());
    assert!(store.events_after(&sid("s3"), 0, 10)?.is_empty());

    let mut orphan = event("nope", 1, EventKind::Warning);
    assert!(matches!(store.append_event(&mut orphan), Err(StoreError::NotFound(_))));
    assert_eq!(orphan.seq, 0);
    Ok(())
}

/// A branch reads its parent's history up to the fork point, names the parent's last
/// seq as that point, and finds the parent's latest user message.
#[test]
fn a_branch_reads_its_parents_events_up_to_the_fork_point() -> TestResult {
    let store = seeded()?;
    assert_eq!(store.last_seq(&sid("s1"))?, Some(0), "no event yet");
    assert_eq!(store.last_seq(&sid("nope"))?, None);
    for ts in 1..=6 {
        let kind = if ts % 3 == 1 { EventKind::UserPrompt } else { EventKind::AgentText };
        let mut ev = event("s1", ts, kind);
        ev.item_id = Some(ItemId::new(format!("u-{ts}")));
        store.append_event(&mut ev)?;
    }
    assert_eq!(store.last_seq(&sid("s1"))?, Some(6));
    let seqs = |after, up_to, limit| -> Result<Vec<u64>> {
        Ok(store.events_between(&sid("s1"), after, up_to, limit)?.iter().map(|e| e.seq).collect())
    };
    assert_eq!(seqs(0, 4, 100)?, vec![1, 2, 3, 4]);
    assert_eq!(seqs(2, 4, 100)?, vec![3, 4]);
    assert_eq!(seqs(0, 4, 2)?, vec![1, 2]);
    assert!(seqs(4, 4, 100)?.is_empty());
    assert!(seqs(0, 0, 100)?.is_empty());
    assert_eq!(seqs(0, u64::MAX, 100)?.len(), 6);
    assert_eq!(store.latest_of_kind(&sid("s1"), &EventKind::UserPrompt)?, Some((4, Some("u-4".to_string()))));
    assert_eq!(store.latest_of_kind(&sid("s1"), &EventKind::Other("nothing".into()))?, None);
    let mut other = event("s1", 7, EventKind::Other("titleChanged".into()));
    store.append_event(&mut other)?;
    assert_eq!(store.latest_of_kind(&sid("s1"), &EventKind::Other("titleChanged".into()))?.map(|x| x.0), Some(7));
    assert_eq!(store.last_seq(&sid("s1"))?, Some(7));
    // An answer by its item id, of its kind only: the latest such event, payload and all.
    let text = store.event_of_item(&sid("s1"), &EventKind::AgentText, "u-5")?.unwrap();
    assert_eq!((text.seq, text.kind, text.payload), (5, EventKind::AgentText, json!({ "ts": 5 })));
    assert_eq!(text.item_id.as_ref().map(|i| i.as_str()), Some("u-5"));
    assert!(store.event_of_item(&sid("s1"), &EventKind::AgentText, "u-4")?.is_none(), "a user message");
    assert!(store.event_of_item(&sid("s1"), &EventKind::AgentText, "u-9")?.is_none());
    assert!(store.event_of_item(&sid("s2"), &EventKind::AgentText, "u-5")?.is_none(), "another chat's");
    let mut again = event("s1", 8, EventKind::AgentText);
    again.item_id = Some(ItemId::new("u-5"));
    store.append_event(&mut again)?;
    assert_eq!(store.event_of_item(&sid("s1"), &EventKind::AgentText, "u-5")?.map(|e| e.seq), Some(8));
    // One kind after a seq, in order and bounded.
    let of_kind = |kind: &EventKind, after, limit| -> Result<Vec<u64>> {
        Ok(store.events_of_kind(&sid("s1"), kind, after, limit)?.iter().map(|e| e.seq).collect())
    };
    assert_eq!(of_kind(&EventKind::AgentText, 0, 100)?, vec![2, 3, 5, 6, 8]);
    assert_eq!(of_kind(&EventKind::AgentText, 3, 2)?, vec![5, 6]);
    assert_eq!(of_kind(&EventKind::Other("titleChanged".into()), 0, 100)?, vec![7]);
    assert!(of_kind(&EventKind::UserPrompt, 4, 100)?.is_empty());
    Ok(())
}

/// The fork origin rides in the session's JSON (no column of its own); the parent
/// column names the same parent and outlives the parent's delete.
#[test]
fn a_fork_origin_round_trips_and_outlives_its_parent() -> TestResult {
    let store = seeded()?;
    let mut branch = session("s1-branch", "alpha", "p1", 6000);
    branch.parent_session_id = Some(sid("s1"));
    branch.fork = Some(monolith_core::ForkOrigin {
        parent: sid("s1"),
        parent_profile: ProfileId::new("alpha"),
        parent_vendor_session: "0b3f6d2e-6a4b-4f2c-9c1e-2d7a8b9c0d1e".into(),
        fork_point_seq: 3,
        resume_at: None,
        parent_title: "The parent".into(),
        kind: monolith_core::ForkKind::Branch,
        at: Timestamp(6000),
        failed: false,
    });
    store.upsert_session(&branch)?;
    assert_eq!(store.get_session(&sid("s1-branch"))?, Some(branch.clone()));
    store.delete_session(&sid("s1"))?;
    let kept = store.get_session(&sid("s1-branch"))?.unwrap();
    assert_eq!(kept.fork.map(|f| f.parent_title), Some("The parent".into()));
    assert_eq!(count(&store, "SELECT count(*) FROM sessions WHERE parent_session_id = 's1'"), 1);
    Ok(())
}

#[test]
fn concurrent_appends_get_unique_contiguous_seqs() -> TestResult {
    const THREADS: u64 = 8;
    const PER_THREAD: u64 = 50;
    let store = Arc::new(seeded()?);
    let workers: Vec<_> = (0..THREADS)
        .map(|t| {
            let store = Arc::clone(&store);
            std::thread::spawn(move || -> Result<Vec<u64>> {
                let mut s1_seqs = Vec::new();
                for i in 0..PER_THREAD {
                    let session = if i % 2 == 0 { "s1" } else { "s3" };
                    let mut ev = event(session, (t * 1000 + i) as i64, EventKind::AgentText);
                    let seq = store.append_event(&mut ev)?;
                    assert_eq!(ev.seq, seq);
                    if session == "s1" {
                        s1_seqs.push(seq);
                    }
                }
                Ok(s1_seqs)
            })
        })
        .collect();
    let mut seqs = Vec::new();
    for worker in workers {
        seqs.extend(worker.join().expect("worker thread")?);
    }
    seqs.sort_unstable();
    let expected: Vec<u64> = (1..=THREADS * PER_THREAD / 2).collect();
    assert_eq!(seqs, expected);
    let stored = store.events_after(&sid("s1"), 0, 1000)?;
    assert_eq!(stored.iter().map(|e| e.seq).collect::<Vec<_>>(), expected);
    assert_eq!(store.events_after(&sid("s3"), 0, 1000)?.len() as u64, THREADS * PER_THREAD / 2);
    Ok(())
}

#[test]
fn concurrent_appends_across_connections_to_one_file() -> TestResult {
    const PER_THREAD: u64 = 25;
    let dir = tempfile::tempdir()?;
    let path = dir.path().join("monolith.sqlite");
    seed(&Store::open(&path)?)?;
    let stores = [Arc::new(Store::open(&path)?), Arc::new(Store::open(&path)?)];
    let workers: Vec<_> = (0..4)
        .map(|t| {
            let store = Arc::clone(&stores[t % 2]);
            std::thread::spawn(move || -> Result<Vec<u64>> {
                (0..PER_THREAD).map(|i| store.append_event(&mut event("s1", i as i64, EventKind::AgentText))).collect()
            })
        })
        .collect();
    let mut seqs = Vec::new();
    for worker in workers {
        seqs.extend(worker.join().expect("worker thread")?);
    }
    seqs.sort_unstable();
    assert_eq!(seqs, (1..=4 * PER_THREAD).collect::<Vec<u64>>());
    Ok(())
}

// Interactions

#[test]
fn interactions_projection() -> TestResult {
    let store = seeded()?;
    let mut full = request("r-a", "s1");
    full.kind = InteractionKind::Other("vendor.elicit".to_string());
    full.item_id = Some(ItemId::new("item-7"));
    full.form = Some(json!({ "type": "object", "properties": { "name": { "type": "string" } } }));
    full.expires_at = Some(Timestamp(9_999));
    full.options.push(InteractionOption {
        id: "always".to_string(),
        label: "Allow for this project".to_string(),
        kind: OptionKind::AllowAlways,
        scope: Some("localSettings".to_string()),
        detail: Some("Write(src/**)".to_string()),
        scopes: vec![],
    });
    let b = request("r-b", "s1");
    let c = request("r-c", "s3");
    store.upsert_interaction(&full, InteractionState::Open)?;
    store.upsert_interaction(&b, InteractionState::Open)?;
    store.upsert_interaction(&c, InteractionState::Open)?;
    assert_eq!(store.open_interactions(None)?, vec![full.clone(), b.clone(), c.clone()]);
    assert_eq!(store.open_interactions(Some(&sid("s1")))?, vec![full.clone(), b.clone()]);
    assert!(store.open_interactions(Some(&sid("s2")))?.is_empty());

    store.upsert_interaction(&full, InteractionState::Answered)?;
    let b2 = InteractionRequest { title: "Allow r-b (updated)?".to_string(), ..b.clone() };
    store.upsert_interaction(&b2, InteractionState::Open)?;
    assert_eq!(store.open_interactions(Some(&sid("s1")))?, vec![b2.clone()]);

    store.upsert_interaction(&b2, InteractionState::Expired)?;
    store.upsert_interaction(&c, InteractionState::Answered)?;
    assert!(store.open_interactions(None)?.is_empty());
    assert_eq!(count(&store, "SELECT count(*) FROM interactions"), 3);
    assert_eq!(count(&store, "SELECT count(*) FROM interactions WHERE state = 'answered' AND kind = 'permission'"), 1);

    let moved = InteractionRequest { session_id: sid("s3"), ..b2 };
    assert!(matches!(store.upsert_interaction(&moved, InteractionState::Open), Err(StoreError::Invalid(_))));
    assert!(matches!(
        store.upsert_interaction(&request("r-x", "nope"), InteractionState::Open),
        Err(StoreError::NotFound(_))
    ));
    Ok(())
}

// Search

#[test]
fn search_finds_ranks_and_highlights() -> TestResult {
    let store = seeded()?;
    let best = index(&store, "s1", 1, "Refactor the login form and fix the login button")?;
    index(&store, "s3", 2, "Add a test for the login flow")?;
    for (ts, text) in [(3, "Unrelated text about windows"), (4, "Build the release"), (5, "Update the docs")] {
        index(&store, "s2", ts, text)?;
    }

    let hits = store.search_chats("login", 10)?;
    assert_eq!(hits.iter().map(|h| h.session_id.as_str()).collect::<Vec<_>>(), ["s1", "s3"]);
    assert_eq!((hits[0].event_seq, hits[0].ts.0), (best, 1));
    assert_eq!((&hits[0].kind, &hits[0].item_id), (&EventKind::UserPrompt, &None));
    assert!(hits[0].snippet.contains(&format!("{SNIPPET_MATCH_START}login{SNIPPET_MATCH_END}")), "{hits:?}");
    assert_eq!(store.search_chats("LOGIN", 10)?.len(), 2);
    assert_eq!(store.search_chats("refac", 10)?.len(), 1, "terms match as prefixes");
    let both = store.search_chats("login test", 10)?;
    assert_eq!(both.iter().map(|h| h.session_id.as_str()).collect::<Vec<_>>(), ["s3"]);
    assert_eq!(store.search_chats("login", 1)?.len(), 1);
    assert!(store.search_chats("login", 0)?.is_empty());
    assert!(store.search_chats("nothing-like-this", 10)?.is_empty());
    Ok(())
}

#[test]
fn search_lists_a_chat_once_with_its_best_text() -> TestResult {
    let store = seeded()?;
    index(&store, "s1", 1, "The terminal is mentioned in passing in this longer answer about the build")?;
    let mut answer = event("s1", 2, EventKind::TurnCompleted);
    answer.item_id = Some(ItemId::new("msg-7"));
    let best = store.append_event(&mut answer)?;
    store.index_text(&sid("s1"), best, "Resize the terminal; the terminal keeps its size")?;
    let mut archived = session("s2", "alpha", "p2", 2000);
    archived.archived = true;
    store.upsert_session(&archived)?;
    let old = index(&store, "s2", 3, "terminal terminal")?;
    // Of two equal texts the newer.
    index(&store, "s3", 4, "one terminal")?;
    let newer = index(&store, "s3", 5, "two terminal")?;

    let hits = store.search_chats("term", 10)?;
    let mut found: Vec<_> = hits.iter().map(|h| (h.session_id.as_str(), h.event_seq)).collect();
    found.sort_unstable();
    assert_eq!(found, [("s1", best), ("s2", old), ("s3", newer)], "archived chats too");
    let hit = hits.iter().find(|h| h.session_id == sid("s1")).unwrap();
    assert_eq!((&hit.kind, hit.ts.0), (&EventKind::TurnCompleted, 2));
    assert_eq!(hit.item_id, Some(ItemId::new("msg-7")));
    assert_eq!(hit.snippet.matches(SNIPPET_MATCH_START).count(), 2, "{hit:?}");
    assert!(hits.iter().all(|h| h.snippet.contains(SNIPPET_MATCH_START)), "{hits:?}");
    assert_eq!(store.search_chats("term", 2)?, hits[..2], "the best chats");
    Ok(())
}

/// A word that every text has: the newest ones are ranked, each with its snippet, and the
/// words beside it still find an old one.
#[test]
fn search_ranks_the_newest_of_very_many() -> TestResult {
    let store = seeded()?;
    let first = index(&store, "s2", 0, "every needle")?;
    {
        let mut conn = store.lock();
        let tx = conn.transaction()?;
        for n in 0..RANKED_TEXTS {
            let id = if n % 2 == 0 { "s1" } else { "s3" };
            let seq = insert_event(&tx, &event(id, n, EventKind::UserPrompt))?;
            upsert_search_text(&tx, &sid(id), codec::to_i64(seq, "seq")?, "every text")?;
        }
        tx.commit()?;
    }
    let mut hits = store.search_chats("every", 10)?;
    hits.sort_by(|a, b| a.session_id.as_str().cmp(b.session_id.as_str()));
    assert_eq!(hits.iter().map(|h| h.session_id.as_str()).collect::<Vec<_>>(), ["s1", "s3"]);
    assert!(
        hits.iter().all(|h| h.snippet == format!("{SNIPPET_MATCH_START}every{SNIPPET_MATCH_END} text")),
        "{hits:?}"
    );
    let old = store.search_chats("every needle", 10)?;
    assert_eq!(old.iter().map(|h| (h.session_id.as_str(), h.event_seq)).collect::<Vec<_>>(), [("s2", first)]);
    Ok(())
}

#[test]
fn search_survives_hostile_queries() -> TestResult {
    let store = seeded()?;
    index(&store, "s1", 1, r#"Run "cargo test" (all) with NEAR-real data: foo*bar and AND/OR/NOT ^caret"#)?;
    index(&store, "s3", 2, "Привет, мир! Ошибка сборки в модуле")?;
    let long = "x ".repeat(5_000);
    let hostile = [
        "\"",
        "\"\"",
        "\"cargo",
        "cargo\"",
        "\"cargo test\"",
        "NEAR(cargo test)",
        "NEAR(cargo test, 2)",
        "NEAR",
        "*",
        "**",
        "cargo*",
        "*cargo",
        "c*a*r",
        "(",
        ")",
        "(cargo",
        "cargo)",
        "((()))",
        "cargo OR",
        "OR",
        "AND",
        "NOT",
        "NOT cargo",
        "cargo AND NOT test",
        "text:cargo",
        "session_id:s1",
        "search_fts:cargo",
        "{text session_id}: cargo",
        "^cargo",
        "-cargo",
        "+",
        ":",
        "'",
        "\\",
        "\0",
        "cargo\0test",
        "\u{2}cargo\u{3}",
        "Привет\"",
        "\"мир",
        "ПРИВЕТ*",
        "(Ошибка OR",
        "😀",
        "\u{301}",
        "e\u{301}",
        "\u{E000}",
        long.as_str(),
        "",
        "   ",
        "\t\n",
    ];
    for query in hostile {
        store.search_chats(query, 10).map_err(|e| format!("{query:?}: {e}"))?;
    }
    // Operators and syntax are plain text.
    assert_eq!(store.search_chats("NEAR", 10)?.len(), 1);
    assert_eq!(store.search_chats("AND/OR/NOT", 10)?.len(), 1);
    assert_eq!(store.search_chats("\"cargo test\"", 10)?.len(), 1);
    assert_eq!(store.search_chats("(all)", 10)?.len(), 1);
    assert_eq!(store.search_chats("foo*bar", 10)?.len(), 1);
    assert_eq!(store.search_chats("^caret", 10)?.len(), 1);
    assert_eq!(store.search_chats("(Ошибка сборки)", 10)?.len(), 1);
    // OR is a word to find, not an operator: as an operator this would match.
    assert!(store.search_chats("cargo OR absentword", 10)?.is_empty());
    Ok(())
}

#[test]
fn fts_syntax_errors_are_recognized_for_the_fallback() -> TestResult {
    let store = seeded()?;
    index(&store, "s1", 1, "hello world")?;
    let conn = store.lock();
    let mut stmt = conn.prepare_cached(SEARCH_SQL)?;
    for refused in ["\"unterminated", "hello AND", "NEAR(", "(hello", "nosuchcolumn:hello", "NEAR(hello world, x)"] {
        match query_search(&mut stmt, refused) {
            Err(err) => assert!(is_match_refused(&err), "{refused}: {err}"),
            Ok(rows) => panic!("{refused}: expected FTS5 to refuse it, got {} rows", rows.len()),
        }
    }
    assert_eq!(query_search(&mut stmt, "\"hello world\"")?.len(), 1);
    Ok(())
}

#[test]
fn search_folds_cyrillic_case() -> TestResult {
    let store = seeded()?;
    index(&store, "s3", 1, "Привет, мир! Ошибка сборки в модуле Ёлка")?;
    for query in ["привет", "ПРИВЕТ", "ошиб", "сборки модуле", "ёлка", "ЁЛКА"] {
        assert_eq!(store.search_chats(query, 10)?.len(), 1, "{query}");
    }
    let hit = &store.search_chats("привет", 10)?[0];
    assert!(hit.snippet.contains(&format!("{SNIPPET_MATCH_START}Привет{SNIPPET_MATCH_END}")), "{hit:?}");
    assert!(store.search_chats("пока", 10)?.is_empty());
    Ok(())
}

#[test]
fn index_text_replaces_strips_markers_and_needs_the_event() -> TestResult {
    let store = seeded()?;
    let seq = index(&store, "s1", 1, "first draft")?;
    store.index_text(&sid("s1"), seq, "second version")?;
    assert!(store.search_chats("first", 10)?.is_empty());
    assert_eq!(store.search_chats("second", 10)?.len(), 1);
    assert_eq!(count(&store, "SELECT count(*) FROM search_docs"), 1);

    store.index_text(&sid("s1"), seq, "pre\u{2}fake\u{3} marker")?;
    let hit = &store.search_chats("marker", 10)?[0];
    assert_eq!(hit.snippet.matches(SNIPPET_MATCH_START).count(), 1, "{hit:?}");
    assert_eq!(store.search_chats("prefake", 10)?.len(), 1);

    store.index_text(&sid("s1"), seq, "  \n ")?;
    assert!(store.search_chats("marker", 10)?.is_empty());
    assert_eq!(count(&store, "SELECT count(*) FROM search_docs"), 0);

    assert!(matches!(store.index_text(&sid("s1"), 999, "x"), Err(StoreError::NotFound(_))));
    assert!(matches!(store.index_text(&sid("nope"), 1, "x"), Err(StoreError::NotFound(_))));
    assert_fts_consistent(&store)?;
    Ok(())
}

// Retention

/// A hook may run in an idle chat (a settings change, a watched file); the chat list
/// neither moves the chat nor dates it by that.
#[test]
fn a_hook_run_is_no_activity_of_its_chat() -> TestResult {
    let store = seeded()?;
    store.append_event(&mut event("s1", 5000, EventKind::UserPrompt))?;
    store.append_event(&mut event("s3", 6000, EventKind::UserPrompt))?;
    let filter = SessionFilter::default();
    let before = store.list_sessions(&filter)?;
    assert_eq!(session_ids(&before), ["s3", "s1", "s2"]);
    assert_eq!(store.append_event(&mut event("s1", 7000, EventKind::HookRun))?, 2, "it is in the log");
    // A chat that only ran hooks (at its start) has had no activity.
    store.append_event(&mut event("s2", 7000, EventKind::HookRun))?;
    assert_eq!(store.list_sessions(&filter)?, before);
    // An `other` event of that name is one like any other.
    store.append_event(&mut event("s1", 8000, EventKind::Other("hookRun".into())))?;
    let rows = store.list_sessions(&filter)?;
    assert_eq!(session_ids(&rows), ["s1", "s3", "s2"]);
    assert_eq!((rows[0].last_event_at, rows[2].last_event_at), (Some(Timestamp(8000)), None));
    Ok(())
}

/// A chat's hook runs are trimmed to the newest ones; nothing else goes with them.
#[test]
fn a_kind_is_capped_to_its_newest_events() -> TestResult {
    let store = seeded()?;
    let keep = |n: u32| store.cap_kind(&sid("s1"), &EventKind::HookRun, n);
    assert_eq!(keep(3)?, 0, "nothing stored yet");
    // Two other events first, hook runs at 3 to 7, then one `other` of the same name and a
    // reply; another chat's runs too.
    index(&store, "s1", 1, "a prompt that stays")?;
    store.append_event(&mut event("s1", 2, EventKind::AgentText))?;
    for ts in 3..=7 {
        store.append_event(&mut event("s1", ts, EventKind::HookRun))?;
        store.append_event(&mut event("s3", ts, EventKind::HookRun))?;
    }
    store.append_event(&mut event("s1", 8, EventKind::Other("hookRun".into())))?;
    store.append_event(&mut event("s1", 9, EventKind::AgentText))?;
    let seqs =
        |s: &str| -> Result<Vec<u64>> { Ok(store.events_after(&sid(s), 0, 100)?.iter().map(|e| e.seq).collect()) };
    assert_eq!(keep(5)?, 0, "not more than that");
    assert_eq!(keep(3)?, 2);
    assert_eq!(seqs("s1")?, [1, 2, 5, 6, 7, 8, 9], "the oldest runs went");
    assert_eq!(seqs("s3")?.len(), 5, "another chat keeps its own");
    assert_eq!(keep(3)?, 0);
    assert_eq!(store.cap_kind(&sid("s1"), &EventKind::Other("hookRun".into()), 1)?, 0, "another kind");
    assert_eq!(keep(0)?, 3);
    assert_eq!(seqs("s1")?, [1, 2, 8, 9]);
    assert_eq!(store.search_chats("stays", 10)?.len(), 1);
    // The numbering goes on.
    assert_eq!(store.append_event(&mut event("s1", 10, EventKind::HookRun))?, 10);
    assert_eq!(store.last_seq(&sid("s1"))?, Some(10));
    assert_eq!(store.cap_kind(&sid("nope"), &EventKind::HookRun, 0)?, 0);
    assert_fts_consistent(&store)?;
    Ok(())
}

// Performance (search across accounts in under 200 ms over 1 000 chats)

struct Lcg(u64);

impl Lcg {
    fn next(&mut self) -> u64 {
        self.0 = self.0.wrapping_mul(6_364_136_223_846_793_005).wrapping_add(1_442_695_040_888_963_407);
        self.0 >> 33
    }
}

const SYLLABLES: [&str; 16] =
    ["ka", "lo", "mi", "ne", "ru", "so", "ta", "vi", "ze", "po", "du", "fe", "gi", "ha", "jo", "el"];
const COMMON: [&str; 12] = [
    "error",
    "login",
    "refactor",
    "test",
    "function",
    "build",
    "fix",
    "update",
    "session",
    "window",
    "ошибка",
    "сборка",
];

/// About `words` words: a fifth from a small common set, the rest from a skewed 4 096-word
/// synthetic vocabulary, plus one token unique to the event.
fn synthetic_text(rng: &mut Lcg, session: usize, event: usize, words: usize) -> String {
    let mut out = Vec::with_capacity(words + 1);
    for _ in 0..words {
        let r = rng.next();
        if r.is_multiple_of(5) {
            out.push(COMMON[(r / 5 % 12) as usize].to_string());
        } else {
            let n = (rng.next() % 64) * (rng.next() % 64);
            out.push((0..3).map(|i| SYLLABLES[((n >> (4 * i)) & 15) as usize]).collect::<String>());
        }
    }
    out.push(format!("uniq{session}x{event}"));
    out.join(" ")
}

/// A database of `sessions` chats of two accounts, each with `events` indexed texts.
fn indexed(dir: &Path, sessions: usize, events: usize, words: usize) -> Result<Store> {
    let store = Store::open(&dir.join("perf.sqlite"))?;
    store.upsert_profile(&profile("alpha", "Work", 1))?;
    store.upsert_profile(&profile("beta", "Home", 2))?;
    store.upsert_project(&project("p1", r"C:\work\repo"))?;

    let started = Instant::now();
    {
        let mut conn = store.lock();
        let tx = conn.transaction()?;
        let mut rng = Lcg(42);
        for s in 0..sessions {
            let id = format!("s{s}");
            let owner = if s % 2 == 0 { "alpha" } else { "beta" };
            write_session(&tx, &session(&id, owner, "p1", s as i64))?;
            for e in 0..events {
                let ev = event(&id, (s * events + e) as i64, EventKind::AgentText);
                let seq = insert_event(&tx, &ev)?;
                upsert_search_text(
                    &tx,
                    &ev.session_id,
                    codec::to_i64(seq, "seq")?,
                    &synthetic_text(&mut rng, s, e, words),
                )?;
            }
        }
        tx.commit()?;
    }
    eprintln!("perf: indexed {} events of {sessions} sessions in {:?}", sessions * events, started.elapsed());
    store.search_chats("warmup", 50)?;
    Ok(store)
}

/// Every query within `most`; the number is what it finds, where the texts say so.
fn assert_fast(store: &Store, queries: &[(&str, Option<usize>)], most: Duration) -> TestResult {
    for (query, expected) in queries {
        let t = Instant::now();
        let hits = store.search_chats(query, 50)?;
        let took = t.elapsed();
        eprintln!("perf: search {query:?} -> {} hits in {took:?}", hits.len());
        if let Some(expected) = expected {
            assert_eq!(hits.len(), *expected, "{query}");
        }
        assert!(took < most, "search {query:?} took {took:?}");
    }
    Ok(())
}

const QUERIES: [(&str, Option<usize>); 9] = [
    ("error", Some(50)),
    ("fix login", Some(50)),
    ("uniq500x5", Some(1)),
    ("ошибка", Some(50)),
    ("e", None),
    ("ka", None),
    ("kalomi", None),
    ("absent", Some(0)),
    ("NEAR(error login)", None),
];

#[test]
fn search_over_1000_sessions_is_fast() -> TestResult {
    const SESSIONS: usize = 1000;
    let dir = tempfile::tempdir()?;
    let store = indexed(dir.path(), SESSIONS, 10, 40)?;
    assert_fast(&store, &QUERIES, Duration::from_millis(200))?;

    let t = Instant::now();
    let rows = store.list_sessions(&SessionFilter::default())?;
    let took = t.elapsed();
    eprintln!("perf: list_sessions -> {} rows in {took:?}", rows.len());
    assert_eq!(rows.len(), SESSIONS);
    assert!(took < Duration::from_millis(200), "list_sessions took {took:?}");
    Ok(())
}

/// Search: while a word is typed, also its first letters and the words that are
/// everywhere. Run with `cargo test -p monolith-store -- --ignored --nocapture`.
#[test]
#[ignore = "indexes 100,000 texts"]
fn search_over_100_000_texts_is_fast() -> TestResult {
    let dir = tempfile::tempdir()?;
    let store = indexed(dir.path(), 2000, 50, 80)?;
    let typed =
        [("l", None), ("lo", None), ("log", None), ("login e", None), ("t e s", None), ("error login test", None)];
    assert_fast(&store, &[&QUERIES[..], &typed[..]].concat(), Duration::from_millis(100))
}

fn worktree(id: &str, project: &str, path: &str, created: i64) -> Worktree {
    Worktree {
        id: WorktreeId::new(id),
        project_id: ProjectId::new(project),
        path: PathBuf::from(path),
        branch: format!("monolith/{id}"),
        base: "main".to_string(),
        base_commit: Some("1111".to_string()),
        main_checkout: PathBuf::from(r"C:\work\repo"),
        subdir: String::new(),
        ports: Some(monolith_core::PortRange { start: 41000, count: 10 }),
        created_at: Timestamp(created),
        removed_at: None,
    }
}

/// The worktree registry: one live worktree per folder, removed rows kept for their
/// chats, chats found by their worktree.
#[test]
fn worktrees_are_registered_removed_and_keep_their_chats() -> TestResult {
    let store = seeded()?;
    let a = worktree("cedar-3f2", "p1", r"D:\dh\worktrees\abc\cedar-3f2", 10);
    store.upsert_worktree(&a)?;
    assert_eq!(store.get_worktree(&a.id)?, Some(a.clone()));
    assert!(matches!(store.upsert_worktree(&worktree("x", "ghost", r"D:\x", 1)), Err(StoreError::NotFound(_))));
    // Another live worktree in the same folder (the case differs on Windows, a trailing separator
    // elsewhere) is refused.
    let twin_path = if cfg!(windows) { r"d:\DH\worktrees\abc\cedar-3f2\" } else { r"D:\dh\worktrees\abc\cedar-3f2/" };
    let twin = worktree("oak-001", "p1", twin_path, 11);
    assert!(matches!(store.upsert_worktree(&twin), Err(StoreError::Invalid(_))));
    let b = worktree("oak-001", "p2", r"D:\dh\worktrees\def\oak-001", 20);
    store.upsert_worktree(&b)?;
    let ids = |list: Vec<Worktree>| list.into_iter().map(|w| w.id.0).collect::<Vec<_>>();
    assert_eq!(ids(store.list_worktrees(None, false)?), ["cedar-3f2", "oak-001"]);
    assert_eq!(ids(store.list_worktrees(Some(&ProjectId::new("p1")), false)?), ["cedar-3f2"]);

    let mut chat = session("s1", "alpha", "p1", 1000);
    chat.worktree_id = Some(a.id.clone());
    store.upsert_session(&chat)?;
    assert_eq!(store.sessions_in_worktree(&a.id)?.iter().map(|s| s.id.0.clone()).collect::<Vec<_>>(), ["s1"]);

    store.set_worktree_removed(&a.id, Timestamp(99))?;
    store.set_worktree_removed(&a.id, Timestamp(120))?;
    assert_eq!(store.get_worktree(&a.id)?.unwrap().removed_at, Some(Timestamp(99)), "the first removal stays");
    assert!(matches!(store.upsert_worktree(&a), Err(StoreError::Invalid(_))), "a removed worktree stays removed");
    assert_eq!(ids(store.list_worktrees(None, false)?), ["oak-001"]);
    assert_eq!(ids(store.list_worktrees(None, true)?), ["cedar-3f2", "oak-001"]);
    // The folder is free again for a new worktree; the chat keeps its link.
    store.upsert_worktree(&twin)?;
    assert_eq!(store.get_session(&sid("s1"))?.unwrap().worktree_id, Some(a.id.clone()));
    assert!(matches!(store.set_worktree_removed(&WorktreeId::new("nope"), Timestamp(1)), Err(StoreError::NotFound(_))));
    Ok(())
}

// Attachment index

fn image(session: &str, hash_seed: &str, origin: AttachmentOrigin, original: u64, at: i64) -> AttachmentRow {
    use std::fmt::Write as _;
    let mut hash = String::new();
    for b in hash_seed.bytes().cycle().take(32) {
        let _ = write!(hash, "{:02x}", b);
    }
    AttachmentRow {
        session_id: sid(session),
        hash,
        origin,
        media_type: "image/png".into(),
        bytes: original,
        original_bytes: Some(original),
        thumb_bytes: Some(10),
        width: Some(1920),
        height: Some(1080),
        created_at: Timestamp(at),
    }
}

#[test]
fn the_attachment_index_merges_records_of_one_hash() -> TestResult {
    let store = seeded()?;
    let tool = image("s1", "shot", AttachmentOrigin::Tool, 500, 100);
    store.put_attachment(&tool)?;
    // The same image sent by the user later: one row, first age kept, origin user.
    store.put_attachment(&AttachmentRow {
        origin: AttachmentOrigin::User,
        created_at: Timestamp(900),
        ..tool.clone()
    })?;
    let rows = store.attachments(&sid("s1"))?;
    assert_eq!(rows.len(), 1);
    assert_eq!((rows[0].origin, rows[0].created_at), (AttachmentOrigin::User, Timestamp(100)));
    // A tool record does not turn it back into a tool image.
    store.put_attachment(&tool)?;
    assert_eq!(store.attachment(&sid("s1"), &tool.hash)?.unwrap().origin, AttachmentOrigin::User);
    // Evicted, then stored again.
    store.set_attachment_files(&sid("s1"), &tool.hash, None, Some(10))?;
    assert_eq!(store.attachment(&sid("s1"), &tool.hash)?.unwrap().original_bytes, None);
    store.put_attachment(&AttachmentRow { thumb_bytes: None, ..tool.clone() })?;
    let row = store.attachment(&sid("s1"), &tool.hash)?.unwrap();
    assert_eq!((row.original_bytes, row.thumb_bytes), (Some(500), Some(10)));
    assert!(matches!(store.set_attachment_files(&sid("s2"), &tool.hash, None, None), Err(StoreError::NotFound(_))));
    // Other chats are apart; rows read oldest first.
    store.put_attachment(&image("s2", "b", AttachmentOrigin::Tool, 7, 50))?;
    store.put_attachment(&image("s2", "a", AttachmentOrigin::Tool, 7, 60))?;
    let s2: Vec<i64> = store.attachments(&sid("s2"))?.iter().map(|r| r.created_at.0).collect();
    assert_eq!(s2, [50, 60]);
    assert_eq!(store.attachments(&sid("s1"))?.len(), 1);
    Ok(())
}

#[test]
fn the_attachment_index_refuses_bad_hashes_and_unknown_chats() -> TestResult {
    let store = seeded()?;
    for bad in ["", "abc", "../../etc/passwd", &"A".repeat(64), &format!("{}/", "a".repeat(63))] {
        let row = AttachmentRow { hash: bad.to_string(), ..image("s1", "x", AttachmentOrigin::Tool, 1, 1) };
        assert!(matches!(store.put_attachment(&row), Err(StoreError::Invalid(_))), "{bad}");
    }
    // The schema checks too.
    let raw = store.lock().execute(
        "INSERT INTO attachments (session_id, hash, origin, media_type, bytes, created_at) VALUES ('s1', ?1, 'tool', 'image/png', 1, 1)",
        [format!("../{}", "a".repeat(61))],
    );
    assert!(raw.is_err());
    let row = image("nope", "x", AttachmentOrigin::Tool, 1, 1);
    assert!(matches!(store.put_attachment(&row), Err(StoreError::NotFound(_))));
    Ok(())
}

/// Nothing purges by age: a chat's images go with the chat.
#[test]
fn attachments_follow_chat_deletion() -> TestResult {
    let store = seeded()?;
    store.put_attachment(&image("s1", "old", AttachmentOrigin::Tool, 1, 100))?;
    store.put_attachment(&image("s1", "new", AttachmentOrigin::User, 1, 900))?;
    store.put_attachment(&image("s3", "beta", AttachmentOrigin::Tool, 1, 100))?;
    assert_eq!(store.attachments(&sid("s1"))?.len(), 2);
    store.delete_session(&sid("s1"))?;
    assert_eq!(count(&store, "SELECT count(*) FROM attachments WHERE session_id = 's1'"), 0);
    assert_eq!(count(&store, "SELECT count(*) FROM attachments"), 1);
    Ok(())
}

fn parked(id: &str, of: ParkedOf) -> ParkedHook {
    ParkedHook {
        id: id.into(),
        of,
        event: "PreToolUse".into(),
        matcher: Some("Bash".into()),
        label: "check-path.ps1".into(),
        kind: "command".into(),
        entry: r#"{"at":{},"entry":{}}"#.into(),
        state: ParkState::Parked,
        parked_at: Timestamp(id.len() as i64),
    }
}

fn of_account(id: &str) -> ParkedOf {
    ParkedOf::Account(ProfileId::new(id))
}

fn of_project(id: &str, shared: bool) -> ParkedOf {
    ParkedOf::Project { project_id: ProjectId::new(id), shared }
}

#[test]
fn parked_hooks_are_the_accounts_or_their_projects() -> TestResult {
    let store = Store::open_in_memory()?;
    store.upsert_profile(&profile("ab12cd34", "Work", 1))?;
    store.upsert_profile(&profile("ef56ab78", "Home", 2))?;
    store.upsert_project(&project("p1", r"D:\monolith-test\p1"))?;
    store.park_hook(&parked("h1", of_account("ab12cd34")))?;
    store.park_hook(&parked("h22", of_project("p1", false)))?;
    store.park_hook(&parked("h333", of_project("p1", true)))?;
    // An account or project that is not there is refused by its key.
    assert!(store.park_hook(&parked("w", of_account("00000000"))).is_err());
    assert!(store.park_hook(&parked("v", of_project("nope", false))).is_err());
    // A project's hooks are every account's; the account's own file's are its own.
    let ids = |p: &str| -> Vec<String> {
        store.parked_hooks(&ProfileId::new(p)).unwrap().into_iter().map(|h| h.id).collect()
    };
    assert_eq!(ids("ab12cd34"), ["h1", "h22", "h333"]);
    assert_eq!(ids("ef56ab78"), ["h22", "h333"]);
    assert_eq!(store.parked_hook("h333")?.map(|h| h.of), Some(of_project("p1", true)));
    assert_eq!(store.account_parked_hooks(&ProfileId::new("ab12cd34"))?.len(), 1);
    assert_eq!(store.project_parked_hooks(&ProjectId::new("p1"))?.len(), 2);
    assert!(!format!("{:?}", store.parked_hook("h1")?).contains("entry"));
    // Where a change stands.
    assert!(store.set_parked_state("h22", ParkState::Returning)?);
    assert_eq!(store.parked_hook("h22")?.map(|h| h.state), Some(ParkState::Returning));
    assert!(!store.set_parked_state("gone", ParkState::Parked)?);
    // A project is not forgotten while it keeps one; the account's go with it.
    assert!(matches!(store.delete_project(&ProjectId::new("p1")), Err(StoreError::Invalid(_))));
    assert!(store.get_project(&ProjectId::new("p1"))?.is_some());
    store.delete_profile(&ProfileId::new("ab12cd34"))?;
    assert!(store.parked_hook("h1")?.is_none());
    assert_eq!(ids("ef56ab78"), ["h22", "h333"], "a project's hooks stay with their project");
    assert!(store.unpark_hook("h22")? && store.unpark_hook("h333")? && !store.unpark_hook("h333")?);
    store.delete_project(&ProjectId::new("p1"))?;
    assert!(store.get_project(&ProjectId::new("p1"))?.is_none());
    Ok(())
}

#[test]
fn a_parked_hooks_owner_matches_its_file() -> TestResult {
    let store = Store::open_in_memory()?;
    store.upsert_profile(&profile("ab12cd34", "Work", 1))?;
    store.upsert_project(&project("p1", r"D:\monolith-test\p1"))?;
    // What the type cannot say, the table refuses: an account's file with a project, a project's
    // file with an account, an unknown file or state.
    let conn = store.lock();
    for (profile, project, file, state) in [
        (Some("ab12cd34"), Some("p1"), "user", "parked"),
        (Some("ab12cd34"), Some("p1"), "local", "parked"),
        (None, None, "user", "parked"),
        (None, Some("p1"), "managed", "parked"),
        (None, Some("p1"), "local", "gone"),
    ] {
        let insert = conn.execute(
            "INSERT INTO parked_hooks (id, profile_id, project_id, file, event, label, kind, entry, state, parked_at)
             VALUES ('x', ?1, ?2, ?3, 'Stop', '', 'command', '{}', ?4, 1)",
            rusqlite::params![profile, project, file, state],
        );
        assert!(insert.is_err(), "{profile:?} {project:?} {file} {state}");
    }
    Ok(())
}
