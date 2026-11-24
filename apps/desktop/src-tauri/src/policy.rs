//! Managed policy for the UI (roadmap W2-12; docs/design/policy.md; brief §A.10, hard
//! constraint 8). `policy_view` reads the policy of a profile, and of a project folder when
//! given, through the adapter's read-only reader (`dardanus_adapter_claude::policy`): key
//! names, sources and effects, never values. The views the UI asked for are watched: every
//! few seconds their files are read again, and a view that changed (a settings file edited,
//! a managed source added or removed) is sent as the app event [`PolicyChanged`]. Nothing
//! here writes a settings file, a registry value or a key anywhere.
//!
//! Launches read the policy again on their own (the adapter's `prepare`); this watch only
//! keeps the badge and the disabled options current. Its folders are resolved once, when the
//! UI asks, and the CLI's version is looked up only for views with a version range, at most
//! once a minute.

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, Weak};
use std::time::{Duration, Instant};

use dardanus_adapter_claude::adapter::normalize_cwd;
use dardanus_adapter_claude::detect::Version;
use dardanus_adapter_claude::policy::{self, PolicyConfig, PolicyInputs};
use dardanus_core::{PolicyEffect, PolicyView, ProfileId, ProjectId};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, State};
use tauri_specta::Event as _;

use crate::profiles::get_profile;
use crate::runtime::{CommandError, Runtime};

/// How often the watched views are read again.
pub const WATCH_EVERY: Duration = Duration::from_secs(3);
/// At most this many views are watched (the latest asked for are kept).
pub const MAX_WATCHED: usize = 32;
/// How long a looked-up CLI version is used before it is looked up again.
pub const CLI_VERSION_TTL: Duration = Duration::from_secs(60);

/// Emitted (event name `policy-changed`) when a watched view changed.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, specta::Type, tauri_specta::Event)]
#[serde(rename_all = "camelCase")]
pub struct PolicyChanged {
    pub view: PolicyView,
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

/// What one view is read from: the profile's config folder and the project folder,
/// resolved when the UI asks.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Target {
    pub profile_id: ProfileId,
    pub project_id: Option<ProjectId>,
    pub config_dir: Option<PathBuf>,
    pub project_dir: Option<PathBuf>,
}

impl Target {
    /// Reads the view (blocking: a few small files and two registry values).
    pub fn read(&self, config: &PolicyConfig, cli: Option<Version>) -> PolicyView {
        policy::read_view(
            config,
            &PolicyInputs {
                profile_id: &self.profile_id,
                project_id: self.project_id.as_ref(),
                config_dir: self.config_dir.as_deref(),
                project_dir: self.project_dir.as_deref(),
                cli_version: cli,
            },
        )
    }

    fn is(&self, profile_id: &ProfileId, project_id: Option<&ProjectId>) -> bool {
        &self.profile_id == profile_id && self.project_id.as_ref() == project_id
    }
}

/// Resolves what `profile_id` (and `project_id`'s folder) is read from (blocking).
pub(crate) fn target(
    rt: &Runtime,
    profile_id: &ProfileId,
    project_id: Option<&ProjectId>,
) -> Result<Target, CommandError> {
    let profile = get_profile(rt, profile_id)?;
    let project = match project_id {
        Some(id) => Some(rt.db()?.get_project(id)?.ok_or_else(|| CommandError::not_found(format!("no project {id}")))?),
        None => None,
    };
    Ok(Target {
        profile_id: profile.id.clone(),
        project_id: project.as_ref().map(|p| p.id.clone()),
        config_dir: rt.adapter.account_config_dir(&profile),
        // The folder as a launch uses it; a missing folder still gets its stored path.
        project_dir: project.map(|p| normalize_cwd(&p.path).unwrap_or(p.path)),
    })
}

/// The views the UI asked for, with what was last read for each.
#[derive(Default)]
pub struct PolicyWatch {
    watched: Mutex<Vec<(Target, PolicyView)>>,
    cli: Mutex<Option<(Instant, Option<Version>)>>,
    started: AtomicBool,
}

fn has_range(view: &PolicyView) -> bool {
    view.has(PolicyEffect::VersionRestricted) || view.has(PolicyEffect::VersionBlocked)
}

impl PolicyWatch {
    /// Keeps `view` as the last read of `target` (most recent last).
    pub(crate) fn remember(&self, target: Target, view: PolicyView) {
        let mut list = lock(&self.watched);
        list.retain(|(t, _)| !t.is(&target.profile_id, target.project_id.as_ref()));
        list.push((target, view));
        let extra = list.len().saturating_sub(MAX_WATCHED);
        list.drain(..extra);
    }

    /// Reads every watched view again and returns the ones that changed. `cli` is called
    /// only when a view has a version range.
    pub(crate) fn tick(&self, config: &PolicyConfig, cli: impl FnOnce() -> Option<Version>) -> Vec<PolicyView> {
        let list = lock(&self.watched).clone();
        let version = if list.iter().any(|(_, v)| has_range(v)) { cli() } else { None };
        let changed: Vec<(Target, PolicyView)> = list
            .into_iter()
            .filter_map(|(target, last)| {
                let view = target.read(config, version);
                (view != last).then_some((target, view))
            })
            .collect();
        let mut list = lock(&self.watched);
        for (target, view) in &changed {
            if let Some(slot) = list.iter_mut().find(|(t, _)| t == target) {
                slot.1.clone_from(view);
            }
        }
        changed.into_iter().map(|(_, view)| view).collect()
    }

    /// The version of the CLI launches would use, looked up at most once a minute (the
    /// adapter caches `--version` by path and modification time).
    fn cli_version(&self, rt: &Runtime) -> Option<Version> {
        let mut cached = lock(&self.cli);
        if let Some((at, version)) = *cached
            && at.elapsed() < CLI_VERSION_TTL
        {
            return version;
        }
        let version = rt.adapter.resolve_cli_blocking().ok().map(|c| c.version);
        *cached = Some((Instant::now(), version));
        version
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
                let config = &rt.adapter.config().policy;
                for view in rt.policy.tick(config, || rt.policy.cli_version(&rt)) {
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
        let target = target(&rt, &profile_id, project_id.as_ref())?;
        let view = target.read(&rt.adapter.config().policy, rt.policy.cli_version(&rt));
        rt.policy.remember(target, view.clone());
        Ok(view)
    })
    .await
    .map_err(CommandError::join)?
}

#[cfg(test)]
mod tests {
    use dardanus_core::{PolicyFlags, PolicySourceKind, Profile, Project, ProviderId, Timestamp};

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

    /// Reads and watches a view, as `policy_view` does (without a CLI).
    fn watch(rt: &Runtime, profile: &ProfileId, project: Option<&ProjectId>) -> PolicyView {
        let target = target(rt, profile, project).unwrap();
        let view = target.read(&rt.adapter.config().policy, None);
        rt.policy.remember(target, view.clone());
        view
    }

    #[test]
    fn views_follow_the_settings_files() {
        let (_tmp, rt, profile, project) = setup();
        let config = rt.adapter.config().policy.clone();
        let settings = profile.home_dir.clone().unwrap().join("settings.json");
        let local = project.path.join(".claude").join("settings.local.json");
        std::fs::write(&settings, r#"{ "disableAutoMode": "disable" }"#).unwrap();

        let account = watch(&rt, &profile.id, None);
        assert_eq!(
            effects(&account),
            vec![("disableAutoMode".into(), PolicySourceKind::UserSettings, PolicyEffect::AutoUnavailable)]
        );
        assert_eq!(account.project_id, None);
        let chat = watch(&rt, &profile.id, Some(&project.id));
        assert_eq!(chat.project_id.as_ref(), Some(&project.id));
        let no_cli = || -> Option<Version> { panic!("no view has a version range") };
        assert!(rt.policy.tick(&config, no_cli).is_empty(), "nothing changed");

        // The project's local settings change: only the project view changes.
        std::fs::write(&local, r#"{ "permissions": { "disableBypassPermissionsMode": "disable" } }"#).unwrap();
        let changed = rt.policy.tick(&config, no_cli);
        assert_eq!(changed.len(), 1);
        assert_eq!(changed[0].project_id.as_ref(), Some(&project.id));
        assert!(changed[0].has(PolicyEffect::BypassUnavailable));
        assert!(rt.policy.tick(&config, no_cli).is_empty(), "reported once");

        // The user's settings drop the key: both views change.
        std::fs::write(&settings, "{}").unwrap();
        assert_eq!(rt.policy.tick(&config, no_cli).len(), 2);

        let missing = target(&rt, &ProfileId::new("zz99zz99"), None);
        assert!(matches!(missing, Err(e) if e.kind == crate::runtime::CommandErrorKind::NotFound));
        let missing = target(&rt, &profile.id, Some(&ProjectId::new("nope")));
        assert!(matches!(missing, Err(e) if e.kind == crate::runtime::CommandErrorKind::NotFound));
    }

    #[test]
    fn the_watch_keeps_the_latest_views() {
        let (_tmp, rt, profile, _project) = setup();
        for i in 0..(MAX_WATCHED + 5) {
            let project = ProjectId::new(format!("j{i}"));
            let target = Target {
                profile_id: profile.id.clone(),
                project_id: Some(project.clone()),
                config_dir: None,
                project_dir: None,
            };
            rt.policy.remember(target, PolicyView::empty(profile.id.clone(), Some(project)));
        }
        let list = lock(&rt.policy.watched);
        assert_eq!(list.len(), MAX_WATCHED);
        assert_eq!(
            list.last().and_then(|(t, _)| t.project_id.clone()),
            Some(ProjectId::new(format!("j{}", MAX_WATCHED + 4)))
        );
    }
}
