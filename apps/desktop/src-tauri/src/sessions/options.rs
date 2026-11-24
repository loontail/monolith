//! A chat's options (model, permission mode, effort and Ultracode): the stored
//! `ChatOptions`, the commands that change them while the chat runs or for its next
//! start, and each profile's model catalog and last CLI report.

use super::*;
use dardanus_adapter_claude::reports::CliReport;
use dardanus_adapter_claude::structured::Applied;
use serde_json::Value;

pub(super) fn options_key(id: &SessionId) -> String {
    format!("chat.options.{id}")
}

/// The last model catalog a profile's CLI reported (`initialize.models`).
pub(super) fn models_key(id: &ProfileId) -> String {
    format!("profile.models.{id}")
}

/// The CLI version and capabilities a profile's CLI last reported in `system/init`
/// (`dardanus_adapter_claude::reports`): the gating before a process's first init and the
/// CLI-version notice read it.
pub(super) fn cli_report_key(id: &ProfileId) -> String {
    format!("profile.cli.{id}")
}

/// Hands the profile's stored record to the adapter before a chat of it runs (a record a
/// chat of this run reported already is kept there).
pub(super) fn seed_cli_report(rt: &Runtime, profile: &ProfileId) {
    let stored = rt.store.setting_get(&cli_report_key(profile)).ok().flatten();
    if let Some(report) = stored.and_then(|v| serde_json::from_value::<CliReport>(v).ok())
        && let Some(report) = CliReport::new(&report.cli_version, &report.capabilities)
    {
        rt.adapter.seed_cli_report(profile, report);
    }
}

/// Keeps what a stored init reported (its first of a process, or a changed one) as the
/// profile's record, when it changed.
pub(super) fn remember_cli_report(rt: &Runtime, profile: &ProfileId, e: &Event) {
    let p = &e.payload;
    let Some(version) = p["claudeCodeVersion"].as_str() else { return };
    let caps: Vec<String> =
        p["capabilities"].as_array().into_iter().flatten().filter_map(Value::as_str).map(str::to_string).collect();
    let Some(report) = CliReport::new(version, &caps) else { return };
    let key = cli_report_key(profile);
    let stored = rt.store.setting_get(&key).ok().flatten().and_then(|v| serde_json::from_value::<CliReport>(v).ok());
    if stored.as_ref() == Some(&report) {
        return;
    }
    if let Ok(v) = serde_json::to_value(&report)
        && let Err(err) = rt.store.setting_set(&key, &v)
    {
        tracing::warn!(error = %err, "cannot keep the CLI report");
    }
}

/// The chat's launch options (spec §4); `None` leaves the CLI's default.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ChatOptions {
    pub model: Option<String>,
    /// `default`, `acceptEdits`, `plan` or `auto`.
    pub permission_mode: Option<String>,
    /// `low`, `medium`, `high`, `xhigh` or `max`.
    pub effort: Option<String>,
    /// Ultracode on (`None` and `false`: off).
    #[serde(default)]
    pub ultracode: Option<bool>,
    /// The chat's Folders list, each passed as `--add-dir` on every launch (`None`: none).
    /// It grows from the user's answer on an `addDirectories` card option (the adapter's
    /// `foldersChanged` event) and shrinks through `session_remove_folder`.
    #[serde(default)]
    pub add_dirs: Option<Vec<String>>,
    /// The chat's extension choices (W3-02b; docs/design/extensions.md "Per-chat choices"),
    /// written into every launch's generated settings; changed only through
    /// `session_extensions_choose` and `session_mcp_toggle` (`None`: none).
    #[serde(default)]
    pub extensions: Option<dardanus_core::ExtensionChoices>,
}

/// The effort settings of a chat, always both (spec §4 `session_apply_settings`).
#[derive(Clone, Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ChatSettings {
    /// `low` … `max`; `None` is the model's default.
    pub effort: Option<String>,
    pub ultracode: bool,
}

/// What the CLI reports it applies (`get_settings`).
#[derive(Clone, Debug, Default, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct EffectiveView {
    pub effort: Option<String>,
    /// Ultracode is on (asked for and available).
    pub ultracode: Option<bool>,
    /// The running model has Ultracode; `Some(false)`: a request for it stays off (V1 F8).
    pub ultracode_available: Option<bool>,
}

/// Where an effort change took effect, and what the CLI applies after it.
#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct SettingsResult {
    /// "now" (the running process took it) or "nextStart".
    pub applied: String,
    /// Read back from the CLI after a change it took; `None` when it was not asked.
    pub effective: Option<EffectiveView>,
    /// The chat's stored options after the call ([`keep_change`]).
    pub options: ChatOptions,
}

/// One model the CLI offers (`initialize.models`, cleaned by the adapter).
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", default)]
pub struct ModelInfo {
    /// What `--model` / `set_model` take (`default`, `fable`, an alias or an id).
    pub value: String,
    pub resolved_model: Option<String>,
    pub display_name: Option<String>,
    pub description: Option<String>,
    pub supports_effort: bool,
    pub supported_effort_levels: Vec<String>,
    pub supports_adaptive_thinking: bool,
    pub supports_fast_mode: bool,
    pub supports_auto_mode: bool,
}

/// A profile's model catalog as its CLI last reported it.
#[derive(Clone, Debug, Default, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", default)]
pub struct ModelCatalog {
    pub models: Vec<ModelInfo>,
    /// When a chat of the profile last reported it; `None`: never.
    pub updated_at: Option<Timestamp>,
}

/// Where a model or permission-mode change took effect.
#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ApplyResult {
    /// "now" (the running process took it) or "nextStart".
    pub applied: String,
    /// The chat's stored options after the call ([`keep_change`]): what the chips show
    /// for the next start (CU-15).
    pub options: ChatOptions,
}

pub(crate) fn load_options(rt: &Runtime, id: &SessionId) -> ChatOptions {
    rt.store
        .setting_get(&options_key(id))
        .ok()
        .flatten()
        .and_then(|v| serde_json::from_value(v).ok())
        .unwrap_or_default()
}

pub(crate) fn save_options(rt: &Runtime, id: &SessionId, o: &ChatOptions) {
    if let Ok(v) = serde_json::to_value(o)
        && let Err(e) = rt.store.setting_set(&options_key(id), &v)
    {
        tracing::warn!(error = %e, "cannot save the chat options");
    }
}

/// Keeps one change of a chat's options where it is in effect or will be at the next start
/// (W2-07a, ux-audit P1-4): the running process took it (`now`), or no process runs (the
/// next start passes it). A running chat whose process did not take it in time keeps its
/// stored options, so they never claim what the CLI does not run. Returns the stored
/// options after the call.
pub(super) fn keep_change(
    rt: &Runtime,
    id: &SessionId,
    applied: Applied,
    running: bool,
    change: impl FnOnce(&mut ChatOptions),
) -> ChatOptions {
    let mut o = load_options(rt, id);
    if applied == Applied::Now || !running {
        change(&mut o);
        save_options(rt, id, &o);
    }
    o
}

/// The stored options of a stored chat (CU-15): what its next start or resume uses.
fn stored_options(rt: &Runtime, id: &SessionId) -> Result<ChatOptions, CommandError> {
    rt.db()?.get_session(id)?.ok_or_else(|| CommandError::not_found(format!("no session {id}")))?;
    Ok(load_options(rt, id))
}

/// The chat's stored options (CU-15): the chips show them when the chat opens, before its
/// replay ends and after an app restart. A read; nothing reaches a CLI.
#[tauri::command]
#[specta::specta]
pub async fn session_options(rt: State<'_, Arc<Runtime>>, session_id: SessionId) -> Result<ChatOptions, CommandError> {
    let rt = Arc::clone(&rt);
    tauri::async_runtime::spawn_blocking(move || stored_options(&rt, &session_id)).await.map_err(CommandError::join)?
}

/// The chat's model: a control request while its process runs, otherwise from the next
/// start (`applied`). `null` returns to the CLI's default at the next start. Stored only
/// where it is in effect or applies at the next start ([`keep_change`]).
#[tauri::command]
#[specta::specta]
pub async fn session_set_model(
    rt: State<'_, Arc<Runtime>>,
    session_id: SessionId,
    model: Option<String>,
) -> Result<ApplyResult, CommandError> {
    let rt = Arc::clone(&rt);
    let live = open_or_reopen(&rt, &session_id).await?;
    let applied = live.chat.set_model(model.clone()).await.map_err(CommandError::from_core)?;
    let options = keep_change(&rt, &session_id, applied, live.chat.is_running(), |o| o.model = model);
    Ok(ApplyResult { applied: applied.as_str().to_string(), options })
}

/// The chat's permission mode (`default`, `acceptEdits`, `plan`, `auto`, and
/// `bypassPermissions` for a chat the user opted in, ADR 0011): a control request while its
/// process runs, otherwise from the next start. Refused (`modeRefused`, the CLI's text) when
/// the running CLI does not take it (`auto` on a model without it, bypass under a policy
/// Dardanus cannot read), and without a write before the opt-in (`bypassNotOptedIn`) or
/// where the place or the policy blocks bypass (`bypassUnavailable`).
#[tauri::command]
#[specta::specta]
pub async fn session_set_permission_mode(
    rt: State<'_, Arc<Runtime>>,
    session_id: SessionId,
    mode: String,
) -> Result<ApplyResult, CommandError> {
    let rt = Arc::clone(&rt);
    let live = open_or_reopen(&rt, &session_id).await?;
    let applied = live.chat.set_permission_mode(&mode).await.map_err(CommandError::from_core)?;
    // A Bypass pick that waits for the restart at the next message (W3-03: the running
    // process was launched without the opt-in's flag) is the pick the next start uses.
    let waits_for_restart = mode == dardanus_adapter_claude::bypass::BYPASS_MODE && applied == Applied::NextStart;
    let running = live.chat.is_running() && !waits_for_restart;
    let options = keep_change(&rt, &session_id, applied, running, |o| o.permission_mode = Some(mode));
    Ok(ApplyResult { applied: applied.as_str().to_string(), options })
}

/// The effort level and the Ultracode switch, always both (spec §4): an
/// `apply_flag_settings` control request while the chat's process runs (then
/// `get_settings` for what the CLI applies), otherwise from the next start (`--effort`).
/// Refused (`settingsRefused`) when the running CLI does not take it.
#[tauri::command]
#[specta::specta]
pub async fn session_apply_settings(
    rt: State<'_, Arc<Runtime>>,
    session_id: SessionId,
    settings: ChatSettings,
) -> Result<SettingsResult, CommandError> {
    let rt = Arc::clone(&rt);
    let live = open_or_reopen(&rt, &session_id).await?;
    let result =
        live.chat.apply_settings(settings.effort.clone(), settings.ultracode).await.map_err(CommandError::from_core)?;
    let options = keep_change(&rt, &session_id, result.applied, live.chat.is_running(), |o| {
        o.effort = settings.effort;
        o.ultracode = Some(settings.ultracode);
    });
    Ok(SettingsResult {
        applied: result.applied.as_str().to_string(),
        effective: result.effective.map(|EffectiveSettings { effort, ultracode, ultracode_available }| EffectiveView {
            effort,
            ultracode,
            ultracode_available,
        }),
        options,
    })
}

/// Removes one folder from the chat's Folders list (exact match): a user action in the
/// chat's Folders view. It applies from the next start (the running process keeps the
/// folders it was given). Returns the folders that stay.
#[tauri::command]
#[specta::specta]
pub async fn session_remove_folder(
    rt: State<'_, Arc<Runtime>>,
    session_id: SessionId,
    folder: String,
) -> Result<Vec<String>, CommandError> {
    let rt = Arc::clone(&rt);
    let mut o = load_options(&rt, &session_id);
    let mut folders = o.add_dirs.clone().unwrap_or_default();
    let Some(at) = folders.iter().position(|f| *f == folder) else {
        return Err(CommandError::invalid("the folder is not in this chat's list"));
    };
    folders.remove(at);
    o.add_dirs = (!folders.is_empty()).then(|| folders.clone());
    save_options(&rt, &session_id, &o);
    if let Some(live) = rt.sessions.find(&session_id) {
        live.chat.set_folders(folders.clone());
    }
    Ok(folders)
}

/// The model catalog a profile's CLI last reported (kept from each chat start), for the
/// home composer before a chat runs. Empty when no chat of the profile has run yet.
#[tauri::command]
#[specta::specta]
pub async fn profile_models(rt: State<'_, Arc<Runtime>>, profile_id: ProfileId) -> Result<ModelCatalog, CommandError> {
    Ok(rt.store.setting_get(&models_key(&profile_id))?.and_then(|v| serde_json::from_value(v).ok()).unwrap_or_default())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sessions::attach::replay_done;
    use crate::sessions::lifecycle::SendMessage;

    #[test]
    fn chat_options_serialize_camel_case() {
        let o = ChatOptions {
            model: None,
            permission_mode: Some("plan".into()),
            effort: None,
            ultracode: Some(true),
            add_dirs: Some(vec![r"C:\notes".into()]),
            extensions: None,
        };
        assert_eq!(
            serde_json::to_value(&o).unwrap(),
            serde_json::json!({ "model": null, "permissionMode": "plan", "effort": null, "ultracode": true, "addDirs": [r"C:\notes"], "extensions": null })
        );
        // Options stored before Ultracode existed still read.
        let old: ChatOptions =
            serde_json::from_value(serde_json::json!({ "model": "opus", "permissionMode": null, "effort": "high" }))
                .unwrap();
        assert_eq!(old.ultracode, None);
        assert_eq!(old.add_dirs, None, "options stored before Folders existed still read");
        assert_eq!(old.extensions, None, "options stored before W3-02b still read");
        let m: SendMessage = serde_json::from_value(serde_json::json!({ "text": "hi" })).unwrap();
        assert!(m.attachments.is_empty());
    }

    #[test]
    fn model_catalogs_read_the_adapter_shape_tolerantly() {
        let models: Vec<ModelInfo> = serde_json::from_value(serde_json::json!([
            { "value": "fable", "resolvedModel": "claude-fable-5-2", "displayName": "Fable 5.2", "description": null,
              "supportsEffort": true, "supportedEffortLevels": ["low", "xhigh"], "supportsAdaptiveThinking": true,
              "supportsFastMode": false, "supportsAutoMode": true, "later": 1 },
            { "value": "haiku" }
        ]))
        .unwrap();
        assert_eq!(models[0].supported_effort_levels, vec!["low", "xhigh"]);
        assert!(models[0].supports_auto_mode);
        assert_eq!(models[1].display_name, None);
        let marker = replay_done(&SessionId::new("s1"), 7, true, &ChatOptions::default(), true);
        assert_eq!(marker.payload["bypassOptIn"], true);
        assert_eq!(marker.payload["running"], true);
        assert!(!marker.kind.is_transient() && marker.seq == 0);
        assert_eq!(marker.payload["lastSeq"], 7);
    }

    /// W2-07a: a change is stored where it runs now or applies at the next start, and
    /// `session_options` reads back what the next start uses (CU-15, after an app restart).
    #[test]
    fn options_are_kept_only_where_they_apply_and_read_back_for_a_stored_chat() {
        use dardanus_core::{Profile, Project, ProviderId, Session, SessionStatus, TransportKind};
        let tmp = tempfile::tempdir().unwrap();
        let paths = dardanus_core::Paths { root: tmp.path().join("home") };
        let rt = Runtime::for_tests(&paths, Arc::new(crate::store::StoreHandle::sqlite_in_memory().unwrap()));
        let db = rt.db().unwrap();
        let profile = Profile {
            id: ProfileId::new("ab12cd34"),
            provider_id: ProviderId::new("claude"),
            label: "Work".into(),
            color: "#4f9fd5".into(),
            home_dir: None,
            env_allowlist: vec![],
            identity_pin: None,
            policy_flags: Default::default(),
            created_at: Timestamp(1),
        };
        db.upsert_profile(&profile).unwrap();
        let project = Project { id: ProjectId::new("p"), name: "p".into(), path: r"C:\p".into(), repo: None };
        db.upsert_project(&project).unwrap();
        let id = SessionId::new("s1");
        db.upsert_session(&Session {
            id: id.clone(),
            provider_id: ProviderId::new("claude"),
            profile_id: profile.id.clone(),
            project_id: project.id.clone(),
            worktree_id: None,
            transport: TransportKind::StreamJson,
            vendor_sessions: vec![],
            title: String::new(),
            status: SessionStatus::Idle,
            parent_session_id: None,
            created_at: Timestamp(1),
            archived: false,
            started_identity: None,
            fork: None,
        })
        .unwrap();
        assert_eq!(stored_options(&rt, &id).unwrap(), ChatOptions::default(), "nothing stored yet");

        // The running process took it: stored.
        let o = keep_change(&rt, &id, Applied::Now, true, |o| o.model = Some("opus".into()));
        assert_eq!(o.model.as_deref(), Some("opus"));
        // A stopped chat: stored at once, for the next start.
        let o = keep_change(&rt, &id, Applied::NextStart, false, |o| o.effort = Some("high".into()));
        assert_eq!((o.model.as_deref(), o.effort.as_deref()), (Some("opus"), Some("high")));
        // A running chat whose process did not take it: the stored options stay.
        let o = keep_change(&rt, &id, Applied::NextStart, true, |o| o.permission_mode = Some("plan".into()));
        assert_eq!(o.permission_mode, None);

        // After an app restart the chat's chips read exactly these back.
        let stored = stored_options(&rt, &id).unwrap();
        assert_eq!(
            stored,
            ChatOptions {
                model: Some("opus".into()),
                permission_mode: None,
                effort: Some("high".into()),
                ultracode: None,
                add_dirs: None,
                extensions: None
            }
        );
        assert_eq!(serde_json::to_value(&stored).unwrap()["model"], "opus");
        let missing = stored_options(&rt, &SessionId::new("nope")).unwrap_err();
        assert_eq!(missing.kind, crate::runtime::CommandErrorKind::NotFound);
    }

    /// The profile's CLI report: kept from a stored init, handed to the adapter before the
    /// profile's next chat runs (W2-04: gating before the first init, the version notice).
    #[test]
    fn a_profiles_cli_report_is_kept_and_seeded() {
        let tmp = tempfile::tempdir().unwrap();
        let paths = dardanus_core::Paths { root: tmp.path().to_path_buf() };
        let rt = Runtime::for_tests(&paths, Arc::new(crate::store::StoreHandle::memory(false)));
        let profile = ProfileId::new("abcd1234");
        let init = Event::new(
            SessionId::new("s1"),
            Timestamp(1),
            EventKind::VendorSessionStarted,
            dardanus_core::EventSource::Stream,
            serde_json::json!({ "main": true, "source": "init", "claudeCodeVersion": "2.1.330",
                "capabilities": ["interrupt_cancel_queued_v1", "mcp_read_resource_v1"] }),
        );
        seed_cli_report(&rt, &profile);
        assert!(rt.adapter.cli_report(&profile).is_none(), "nothing stored yet");
        remember_cli_report(&rt, &profile, &init);
        let stored = rt.store.setting_get(&cli_report_key(&profile)).unwrap().unwrap();
        assert_eq!(
            stored,
            serde_json::json!({ "cliVersion": "2.1.330", "capabilities": ["interrupt_cancel_queued_v1", "mcp_read_resource_v1"] })
        );
        seed_cli_report(&rt, &profile);
        let seeded = rt.adapter.cli_report(&profile).unwrap();
        assert!(seeded.offers("mcp_read_resource_v1"));
        // A record edited by hand is checked again before it is used.
        rt.store
            .setting_set(&cli_report_key(&ProfileId::new("other123")), &serde_json::json!({ "cliVersion": "x y" }))
            .unwrap();
        seed_cli_report(&rt, &ProfileId::new("other123"));
        assert!(rt.adapter.cli_report(&ProfileId::new("other123")).is_none());
    }
}
