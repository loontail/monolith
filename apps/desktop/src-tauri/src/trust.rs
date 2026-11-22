//! Dardanus's trust gate for chats (ADR 0008; docs/design/chat-structured.md §1, §4):
//! `project_trust_status` shows what a project folder will run under `claude -p`, and
//! `project_trust_accept` records the user's "Trust this folder" for exactly that
//! fingerprint. Chats refuse to start (`trustRequired`) until it is recorded, and again
//! when what the folder runs changes. The CLI's own trust is never accepted for the user.
//!
//! The record lives in the settings table (`project.trust.<projectId>`); the inspection
//! reads only the project files `dardanus_adapter_claude::trust` lists.

use std::sync::Arc;

use dardanus_adapter_claude::adapter::normalize_cwd;
use dardanus_adapter_claude::session::now;
use dardanus_adapter_claude::trust::{self, TrustReport};
use dardanus_core::{Project, ProjectId, Timestamp};
use serde::{Deserialize, Serialize};
use tauri::State;

use crate::runtime::{CommandError, Runtime};

fn key(id: &ProjectId) -> String {
    format!("project.trust.{id}")
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct TrustRecord {
    fingerprint: String,
    accepted_at: Timestamp,
}

/// One thing the folder runs or loads (the trust dialog's rows).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct TrustItemView {
    /// `hook`, `env`, `helper`, `mcpServer`, `mcpSetting`, `plugin`, `instructions`, `skill`,
    /// `agent`, `command` or `unreadable`.
    pub kind: String,
    /// The project-relative file or folder (`.claude\settings.json`).
    pub source: String,
    pub name: String,
    /// What runs (a command line or URL); env values are never shown.
    pub detail: Option<String>,
    /// `sessionStart`, `providerOverride` or `credentials`.
    pub warning: Option<String>,
    /// Chats cannot run in this folder while it is present.
    pub blocking: bool,
}

/// The trust state of a project folder.
#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct TrustStatus {
    /// The user trusted exactly what the folder runs now.
    pub trusted: bool,
    /// What `project_trust_accept` takes back.
    pub fingerprint: String,
    pub items: Vec<TrustItemView>,
    /// An item refuses chats whatever is trusted (a project `apiKeyHelper`).
    pub blocking: bool,
    /// When the user last trusted this folder (possibly for an older fingerprint).
    pub accepted_at: Option<Timestamp>,
    /// The inspected folder.
    pub folder: String,
}

fn inspect(project: &Project) -> Result<TrustReport, CommandError> {
    let cwd = normalize_cwd(&project.path)?;
    Ok(trust::inspect(&cwd))
}

fn record(rt: &Runtime, project: &ProjectId) -> Option<TrustRecord> {
    rt.store.setting_get(&key(project)).ok().flatten().and_then(|v| serde_json::from_value(v).ok())
}

fn status(rt: &Runtime, project: &Project, report: TrustReport) -> TrustStatus {
    let rec = record(rt, &project.id);
    TrustStatus {
        trusted: rec.as_ref().is_some_and(|r| r.fingerprint == report.fingerprint),
        blocking: report.blocking().is_some(),
        items: report
            .items
            .iter()
            .map(|i| TrustItemView {
                kind: i.kind.clone(),
                source: i.source.clone(),
                name: i.name.clone(),
                detail: i.detail.clone(),
                warning: i.warning.clone(),
                blocking: i.blocking,
            })
            .collect(),
        accepted_at: rec.map(|r| r.accepted_at),
        folder: report.folder.display().to_string(),
        fingerprint: report.fingerprint,
    }
}

/// The fingerprint the user trusted for `project`, if any (blocking).
pub(crate) fn stored_fingerprint(rt: &Runtime, project: &Project) -> Option<String> {
    record(rt, &project.id).map(|r| r.fingerprint)
}

/// The current fingerprint when the user trusted exactly it; `trustRequired` or
/// `projectApiKeyHelper` otherwise (blocking: reads the project files).
pub(crate) fn require_trusted(rt: &Runtime, project: &Project) -> Result<String, CommandError> {
    let report = inspect(project)?;
    if let Some(item) = report.blocking() {
        return Err(CommandError::refused(
            "projectApiKeyHelper",
            format!(
                "{} in {} would replace the subscription login; chats cannot run in this folder",
                item.name, item.source
            ),
        ));
    }
    match stored_fingerprint(rt, project) {
        Some(f) if f == report.fingerprint => Ok(f),
        Some(_) => {
            Err(CommandError::refused("trustRequired", "what this folder runs changed; review it and trust it again"))
        }
        None => {
            Err(CommandError::refused("trustRequired", "this folder is not trusted for chats yet; review it first"))
        }
    }
}

fn project_of(rt: &Runtime, id: &ProjectId) -> Result<Project, CommandError> {
    rt.db()?.get_project(id)?.ok_or_else(|| CommandError::not_found(format!("no project {id}")))
}

/// What the project folder will run in a chat, and whether the user trusted exactly that.
#[tauri::command]
#[specta::specta]
pub async fn project_trust_status(
    rt: State<'_, Arc<Runtime>>,
    project_id: ProjectId,
) -> Result<TrustStatus, CommandError> {
    let rt = Arc::clone(&rt);
    tauri::async_runtime::spawn_blocking(move || {
        let project = project_of(&rt, &project_id)?;
        let report = inspect(&project)?;
        Ok(status(&rt, &project, report))
    })
    .await
    .map_err(CommandError::join)?
}

/// The user's "Trust this folder" for the `fingerprint` the dialog showed. Refused with
/// `trustChanged` when the folder changed since (show the new status), and with
/// `projectApiKeyHelper` for a folder chats cannot run in.
#[tauri::command]
#[specta::specta]
pub async fn project_trust_accept(
    rt: State<'_, Arc<Runtime>>,
    project_id: ProjectId,
    fingerprint: String,
) -> Result<TrustStatus, CommandError> {
    let rt = Arc::clone(&rt);
    tauri::async_runtime::spawn_blocking(move || {
        let project = project_of(&rt, &project_id)?;
        let report = inspect(&project)?;
        if report.fingerprint != fingerprint {
            return Err(CommandError::refused(
                "trustChanged",
                "the folder changed since it was shown; review it again",
            ));
        }
        if let Some(item) = report.blocking() {
            return Err(CommandError::refused(
                "projectApiKeyHelper",
                format!("{} in {} would replace the subscription login", item.name, item.source),
            ));
        }
        let rec = TrustRecord { fingerprint: report.fingerprint.clone(), accepted_at: now() };
        let v = serde_json::to_value(&rec).map_err(|e| CommandError::invalid(e.to_string()))?;
        rt.store.setting_set(&key(&project.id), &v)?;
        tracing::info!(project = %project.id, items = report.items.len(), "project folder trusted for chats");
        Ok(status(&rt, &project, report))
    })
    .await
    .map_err(CommandError::join)?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn trust_is_recorded_per_fingerprint_and_re_asked_after_a_change() {
        let tmp = tempfile::tempdir().unwrap();
        let paths = dardanus_core::Paths { root: tmp.path().join("home") };
        let rt = Runtime::for_tests(&paths, Arc::new(crate::store::StoreHandle::memory(false)));
        let folder = tmp.path().join("proj");
        std::fs::create_dir_all(&folder).unwrap();
        let project = Project { id: ProjectId::new("p1"), name: "p".into(), path: folder.clone(), repo: None };
        let err = require_trusted(&rt, &project).unwrap_err();
        assert_eq!(err.code.as_deref(), Some("trustRequired"));
        let report = inspect(&project).unwrap();
        let rec = TrustRecord { fingerprint: report.fingerprint.clone(), accepted_at: Timestamp(1) };
        rt.store.setting_set(&key(&project.id), &serde_json::to_value(&rec).unwrap()).unwrap();
        assert_eq!(require_trusted(&rt, &project).unwrap(), report.fingerprint);
        assert!(status(&rt, &project, inspect(&project).unwrap()).trusted);
        std::fs::write(folder.join(".mcp.json"), r#"{ "mcpServers": { "x": { "command": "x" } } }"#).unwrap();
        assert_eq!(require_trusted(&rt, &project).unwrap_err().code.as_deref(), Some("trustRequired"));
        let s = status(&rt, &project, inspect(&project).unwrap());
        assert!(!s.trusted && s.accepted_at.is_some());
        assert_eq!(s.items[0].kind, "mcpServer");
        std::fs::create_dir_all(folder.join(".claude")).unwrap();
        std::fs::write(folder.join(".claude").join("settings.json"), r#"{ "apiKeyHelper": "k" }"#).unwrap();
        assert_eq!(require_trusted(&rt, &project).unwrap_err().code.as_deref(), Some("projectApiKeyHelper"));
    }
}
