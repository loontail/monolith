//! Managed policy for the UI (roadmap W2-12; docs/design/policy.md; brief §A.10, hard
//! constraint 8). `policy_view` reads the policy of a profile, and of a project folder when
//! given, through the adapter's read-only reader (`dardanus_adapter_claude::policy`): key
//! names, sources and effects, never values. The views the UI asked for are watched: every
//! few seconds they are read again, and a view that changed (a settings file edited, a
//! managed source added or removed) is sent as the app event [`PolicyChanged`]. Nothing
//! here writes a settings file, a registry value or a key anywhere.
//!
//! Launches read the policy again on their own (the adapter's `prepare`); this watch only
//! keeps the badge and the disabled options current.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, Weak};
use std::time::Duration;

use dardanus_adapter_claude::adapter::normalize_cwd;
use dardanus_adapter_claude::detect::Version;
use dardanus_core::{PolicyView, ProfileId, ProjectId};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, State};
use tauri_specta::Event as _;

use crate::profiles::get_profile;
use crate::runtime::{CommandError, Runtime};

/// How often the watched views are read again.
pub const WATCH_EVERY: Duration = Duration::from_secs(3);
/// At most this many views are watched (the latest asked for are kept).
pub const MAX_WATCHED: usize = 32;

/// Emitted (event name `policy-changed`) when a watched view changed.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, specta::Type, tauri_specta::Event)]
#[serde(rename_all = "camelCase")]
pub struct PolicyChanged {
    pub view: PolicyView,
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

/// The views the UI asked for, with what was last read for each.
#[derive(Default)]
pub struct PolicyWatch {
    watched: Mutex<Vec<PolicyView>>,
    started: AtomicBool,
}

impl PolicyWatch {
    /// Keeps `view` as the last read of its profile and project (most recent last).
    pub fn remember(&self, view: &PolicyView) {
        let mut list = lock(&self.watched);
        list.retain(|v| !(v.profile_id == view.profile_id && v.project_id == view.project_id));
        list.push(view.clone());
        let extra = list.len().saturating_sub(MAX_WATCHED);
        list.drain(..extra);
    }

    /// Reads every watched view again and returns the ones that changed. A profile or
    /// project that no longer exists stops being watched.
    pub fn tick(&self, rt: &Runtime, cli: Option<Version>) -> Vec<PolicyView> {
        let list = lock(&self.watched).clone();
        let mut changed = Vec::new();
        let mut gone = Vec::new();
        for last in list {
            match read(rt, &last.profile_id, last.project_id.as_ref(), cli) {
                Ok(view) if view != last => changed.push(view),
                Ok(_) => {}
                Err(_) => gone.push(last),
            }
        }
        let mut list = lock(&self.watched);
        list.retain(|v| !gone.iter().any(|g| g.profile_id == v.profile_id && g.project_id == v.project_id));
        for view in &changed {
            if let Some(slot) =
                list.iter_mut().find(|v| v.profile_id == view.profile_id && v.project_id == view.project_id)
            {
                slot.clone_from(view);
            }
        }
        changed
    }

    /// Starts the watch thread once (it ends with the runtime).
    fn start(&self, rt: &Arc<Runtime>, app: &AppHandle) {
        if self.started.swap(true, Ordering::AcqRel) {
            return;
        }
        let weak: Weak<Runtime> = Arc::downgrade(rt);
        let app = app.clone();
        let spawned = std::thread::Builder::new().name("policy-watch".into()).spawn(move || {
            loop {
                std::thread::sleep(WATCH_EVERY);
                let Some(rt) = weak.upgrade() else { return };
                for view in rt.policy.tick(&rt, cli_version(&rt)) {
                    tracing::info!(
                        profile = %view.profile_id,
                        keys = view.keys.len(),
                        unknown = view.may_apply_unknown,
                        "policy changed"
                    );
                    if let Err(e) = (PolicyChanged { view }).emit(&app) {
                        tracing::warn!(error = %e, "cannot send the policy change");
                    }
                }
            }
        });
        if let Err(e) = spawned {
            tracing::warn!(error = %e, "cannot start the policy watch");
            self.started.store(false, Ordering::Release);
        }
    }
}

/// The version of the CLI launches would use, when one resolves (cached by path and
/// modification time in the adapter).
fn cli_version(rt: &Runtime) -> Option<Version> {
    rt.adapter.resolve_cli_blocking().ok().map(|c| c.version)
}

/// The policy of `profile_id`, and of `project_id`'s folder when given (blocking).
pub(crate) fn read(
    rt: &Runtime,
    profile_id: &ProfileId,
    project_id: Option<&ProjectId>,
    cli: Option<Version>,
) -> Result<PolicyView, CommandError> {
    let profile = get_profile(rt, profile_id)?;
    let project = match project_id {
        Some(id) => Some(rt.db()?.get_project(id)?.ok_or_else(|| CommandError::not_found(format!("no project {id}")))?),
        None => None,
    };
    // The folder as a launch uses it; a missing folder still gets its stored path.
    let dir = project.as_ref().map(|p| normalize_cwd(&p.path).unwrap_or_else(|_| p.path.clone()));
    let scope = project.as_ref().map(|p| &p.id).zip(dir.as_deref());
    Ok(rt.adapter.policy_view_blocking(&profile, scope, cli))
}

/// The managed policy that applies to a profile, and to a project folder when
/// `project_id` is given: each key with its source and what it turns off, whether managed
/// settings Dardanus cannot read may apply, and the sources it could not read. The view
/// is watched from then on: a change arrives as `policy-changed`.
#[tauri::command]
#[specta::specta]
pub async fn policy_view(
    rt: State<'_, Arc<Runtime>>,
    app: AppHandle,
    profile_id: ProfileId,
    project_id: Option<ProjectId>,
) -> Result<PolicyView, CommandError> {
    let rt = Arc::clone(&rt);
    rt.policy.start(&rt, &app);
    tauri::async_runtime::spawn_blocking(move || {
        let view = read(&rt, &profile_id, project_id.as_ref(), cli_version(&rt))?;
        rt.policy.remember(&view);
        Ok(view)
    })
    .await
    .map_err(CommandError::join)?
}

#[cfg(test)]
mod tests {
    use dardanus_core::{PolicyEffect, PolicyFlags, PolicySourceKind, Profile, Project, ProviderId, Timestamp};

    use super::*;
    use crate::store::StoreHandle;

    fn setup() -> (tempfile::TempDir, Arc<Runtime>, Profile, Project) {
        let tmp = tempfile::tempdir().unwrap();
        let paths = dardanus_core::Paths { root: tmp.path().join("home") };
        for d in paths.protected_dirs() {
            std::fs::create_dir_all(d).unwrap();
        }
        let rt = Runtime::for_tests(&paths, Arc::new(StoreHandle::sqlite_in_memory().unwrap()));
        let config = tmp.path().join("profile");
        let folder = tmp.path().join("proj");
        std::fs::create_dir_all(&config).unwrap();
        std::fs::create_dir_all(folder.join(".claude")).unwrap();
        let profile = Profile {
            id: ProfileId::new("ab12cd34"),
            provider_id: ProviderId::new("claude"),
            label: "P".into(),
            color: "#abc".into(),
            home_dir: Some(config),
            env_allowlist: vec![],
            identity_pin: None,
            policy_flags: PolicyFlags::default(),
            created_at: Timestamp(1),
        };
        let project = Project { id: ProjectId::new("j1"), name: "p".into(), path: folder, repo: None };
        let db = rt.db().unwrap();
        db.upsert_profile(&profile).unwrap();
        db.upsert_project(&project).unwrap();
        (tmp, rt, profile, project)
    }

    fn effects(view: &PolicyView) -> Vec<(String, PolicySourceKind, PolicyEffect)> {
        view.keys.iter().map(|k| (k.key.clone(), k.source.kind, k.effect)).collect()
    }

    #[test]
    fn views_follow_the_settings_files() {
        let (_tmp, rt, profile, project) = setup();
        let settings = profile.home_dir.clone().unwrap().join("settings.json");
        let local = project.path.join(".claude").join("settings.local.json");
        std::fs::write(&settings, r#"{ "disableAutoMode": "disable" }"#).unwrap();

        let account = read(&rt, &profile.id, None, None).unwrap();
        assert_eq!(
            effects(&account),
            vec![("disableAutoMode".into(), PolicySourceKind::UserSettings, PolicyEffect::AutoUnavailable)]
        );
        assert_eq!(account.project_id, None);
        let chat = read(&rt, &profile.id, Some(&project.id), None).unwrap();
        assert_eq!(chat.project_id.as_ref(), Some(&project.id));
        rt.policy.remember(&account);
        rt.policy.remember(&chat);
        assert!(rt.policy.tick(&rt, None).is_empty(), "nothing changed");

        // The project's local settings change: only the project view changes.
        std::fs::write(&local, r#"{ "permissions": { "disableBypassPermissionsMode": "disable" } }"#).unwrap();
        let changed = rt.policy.tick(&rt, None);
        assert_eq!(changed.len(), 1);
        assert_eq!(changed[0].project_id.as_ref(), Some(&project.id));
        assert!(changed[0].has(PolicyEffect::BypassUnavailable));
        assert!(rt.policy.tick(&rt, None).is_empty(), "reported once");

        // The user's settings drop the key: both views change.
        std::fs::write(&settings, "{}").unwrap();
        assert_eq!(rt.policy.tick(&rt, None).len(), 2);

        // A removed project stops being watched.
        rt.db().unwrap().delete_project(&project.id).unwrap();
        std::fs::write(&local, "{}").unwrap();
        assert!(rt.policy.tick(&rt, None).is_empty());
        assert_eq!(lock(&rt.policy.watched).len(), 1);
        assert!(
            matches!(read(&rt, &ProfileId::new("zz99zz99"), None, None), Err(e) if e.kind == crate::runtime::CommandErrorKind::NotFound)
        );
    }

    #[test]
    fn the_watch_keeps_the_latest_views() {
        let (_tmp, rt, profile, _project) = setup();
        for i in 0..(MAX_WATCHED + 5) {
            let view = PolicyView::empty(profile.id.clone(), Some(ProjectId::new(format!("j{i}"))));
            rt.policy.remember(&view);
        }
        let list = lock(&rt.policy.watched);
        assert_eq!(list.len(), MAX_WATCHED);
        assert_eq!(
            list.last().and_then(|v| v.project_id.clone()),
            Some(ProjectId::new(format!("j{}", MAX_WATCHED + 4)))
        );
    }
}
