//! Development only: fills a throwaway Monolith data root with demo rows so the UI can be
//! looked at with projects, chats in every state and an open interaction before the
//! session runtime exists (docs/design/ui-v2.md; scripts/ui-snapshot.mjs). Nothing here is
//! part of the app: examples are never built into a release.
//!
//!   cargo run -p monolith-store --example seed_ui_demo -- <data root> <project folder root>
//!
//! The data root must be a folder named `ui-demo*` (so a real data root is never touched);
//! the project folders are created under the second path. Running it again replaces the
//! demo rows. No profile here is signed in to anything: their config folders do not exist.

use std::path::{Path, PathBuf};

use monolith_core::{
    BlockKind, IdentityPin, InteractionKind, InteractionOption, InteractionRequest, OptionKind, PolicyFlags, Profile,
    ProfileId, Project, ProjectId, ProviderId, RequestId, Session, SessionId, SessionStatus, Timestamp, TransportKind,
};
use monolith_store::{InteractionState, Store};

const MINUTE: i64 = 60_000;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let [root, folders] = args.as_slice() else {
        return Err("usage: seed_ui_demo <data root named ui-demo*> <project folder root>".into());
    };
    let root = PathBuf::from(root);
    let named_demo = root.file_name().and_then(|n| n.to_str()).is_some_and(|n| n.starts_with("ui-demo"));
    if !named_demo {
        return Err(format!("refusing {}: the data root must be a folder named ui-demo*", root.display()).into());
    }
    std::fs::create_dir_all(root.join("db"))?;
    let store = Store::open(&root.join("db").join("monolith.sqlite"))?;
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)?.as_millis();
    let now = i64::try_from(now)?;

    let work = profile(&root, "demowork", "Work", "#2f6fd0", now - 900 * MINUTE, true);
    let home = profile(&root, "demohome", "Personal", "#b03f8e", now - 800 * MINUTE, true);
    store.upsert_profile(&work)?;
    store.upsert_profile(&home)?;

    let folders = PathBuf::from(folders);
    let monolith = project(&store, &folders, "demo-monolith", "monolith", true)?;
    let launcher = project(&store, &folders, "demo-launcher", "loontail-launcher", true)?;
    project(&store, &folders, "demo-long", "a-research-notebook-with-a-very-long-folder-name-for-truncation", true)?;
    project(&store, &folders, "demo-missing", "old-prototype", false)?;

    let chats: [(&str, &ProjectId, &Profile, &str, SessionStatus, bool, i64); 10] = [
        ("demo-s1", &monolith, &work, "Wire the PTY host into the session view", SessionStatus::Working, false, 2),
        (
            "demo-s2",
            &monolith,
            &work,
            "Review the bridge plugin's hook responses",
            SessionStatus::Blocked(BlockKind::Permission),
            false,
            6,
        ),
        ("demo-s3", &monolith, &home, "Sketch the Usage pane", SessionStatus::Idle, false, 35),
        ("demo-s4", &monolith, &work, "Fix flaky store migration test", SessionStatus::Exited, false, 90),
        ("demo-s5", &monolith, &work, "Profile sign-in flow research", SessionStatus::Failed, false, 180),
        ("demo-s6", &monolith, &work, "Nightly archive pass", SessionStatus::Background, false, 240),
        ("demo-s7", &monolith, &home, "Try a darker composer border", SessionStatus::Idle, false, 600),
        ("demo-s8", &monolith, &work, "Old spike notes", SessionStatus::Exited, true, 3000),
        ("demo-s9", &launcher, &home, "Update the release checklist", SessionStatus::Idle, false, 50),
        ("demo-s10", &launcher, &home, "Port the title bar glass effect", SessionStatus::Exited, true, 4000),
    ];
    for (id, project, profile, title, status, archived, minutes_ago) in chats {
        store.upsert_session(&Session {
            id: SessionId::new(id),
            provider_id: ProviderId::new("claude"),
            profile_id: profile.id.clone(),
            project_id: project.clone(),
            worktree_id: None,
            transport: TransportKind::Pty,
            vendor_sessions: Vec::new(),
            title: title.to_string(),
            status,
            parent_session_id: None,
            created_at: Timestamp(now - minutes_ago * MINUTE),
            archived,
            started_identity: None,
            fork: None,
        })?;
    }

    store.upsert_interaction(
        &InteractionRequest {
            id: RequestId::new("demo-r1"),
            session_id: SessionId::new("demo-s2"),
            item_id: None,
            kind: InteractionKind::Permission,
            title: "Bash: cargo test -p monolith-bridge".to_string(),
            payload: serde_json::json!({ "command": "cargo test -p monolith-bridge" }),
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
        },
        InteractionState::Open,
    )?;

    println!("seeded {} (projects under {})", root.display(), folders.display());
    Ok(())
}

fn profile(root: &Path, id: &str, label: &str, color: &str, created: i64, pinned: bool) -> Profile {
    let home_dir = root.join("profiles").join(id).join("claude");
    Profile {
        id: ProfileId::new(id),
        provider_id: ProviderId::new("claude"),
        label: label.to_string(),
        color: color.to_string(),
        identity_pin: pinned.then(|| IdentityPin {
            auth_method: "claude.ai".to_string(),
            config_directory: home_dir.clone(),
            organization_id: None,
            email_hash: None,
            pinned_at: Timestamp(created),
        }),
        home_dir: Some(home_dir),
        env_allowlist: Vec::new(),
        policy_flags: PolicyFlags::default(),
        created_at: Timestamp(created),
    }
}

fn project(
    store: &Store,
    folders: &Path,
    id: &str,
    name: &str,
    create: bool,
) -> Result<ProjectId, Box<dyn std::error::Error>> {
    let path = folders.join(name);
    if create {
        std::fs::create_dir_all(&path)?;
    }
    let id = ProjectId::new(id);
    store.upsert_project(&Project { id: id.clone(), name: name.to_string(), path, repo: None })?;
    Ok(id)
}
