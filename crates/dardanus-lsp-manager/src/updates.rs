//! "Check for updates" (ADR 0012): never automatic. It runs on a click, or once a day at
//! startup only while the user turned "Check for language-server updates when Dardanus
//! starts" on (off by default; [`due`]).
//!
//! A check asks each entry's update source (GitHub `releases/latest`, the npm registry's
//! `latest`, nodejs.org's `index.json`). A newer version is offered only when the source
//! itself publishes a digest for every asset (GitHub's asset `digest`, npm's `integrity`,
//! Node.js's `SHASUMS256.txt`), and always with the note "not in Dardanus's reviewed
//! catalog". Installing it is a separate click; the offer (with those digests) stays in Rust,
//! the webview never supplies a hash.

use serde::Serialize;

use crate::catalog::{Check, Format, Platform, Server, UpdateSource};
use crate::grant::{CheckGrant, ScheduledCheck};
use crate::install::{Plan, PlanAsset};
use crate::net::Fetcher;
use crate::state::UpdatePrefs;

/// The opt-in check runs at most once per this many milliseconds.
pub const DAY_MS: u64 = 24 * 60 * 60 * 1000;

/// The opt-in startup check is due: only with the setting on and the last check a day old.
pub fn due(prefs: &UpdatePrefs, now_ms: u64) -> Option<ScheduledCheck> {
    if !prefs.check_on_start {
        return None;
    }
    match prefs.last_check {
        Some(last) if now_ms.saturating_sub(last) < DAY_MS => None,
        _ => Some(ScheduledCheck { _due: () }),
    }
}

/// A check's answer for one server.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum UpdateStatus {
    /// The catalog's version is the newest.
    UpToDate {
        version: String,
    },
    /// A newer version; `verifiable` when its publisher's digests let Dardanus check it.
    Available {
        version: String,
        verifiable: bool,
        reason: Option<String>,
    },
    /// The source has no update channel Dardanus reads; new versions come with the catalog.
    NotChecked,
    Failed {
        code: String,
        message: String,
    },
}

/// A verified-by-the-publisher newer version, ready to install on a click.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Offer {
    pub server: String,
    pub plan: Plan,
}

fn json(bytes: &[u8]) -> Result<serde_json::Value, (String, String)> {
    serde_json::from_slice(bytes).map_err(|e| ("unreadable".to_string(), e.to_string()))
}

fn net(e: crate::net::NetError) -> (String, String) {
    (e.code().to_string(), e.to_string())
}

/// Replaces the catalog's tag and version in a name or URL with the new ones.
fn bump(text: &str, old_tag: &str, new_tag: &str, old: &str, new: &str) -> String {
    let t = if old_tag.is_empty() { text.to_string() } else { text.replace(old_tag, new_tag) };
    t.replace(old, new)
}

/// Checks one server. `Ok((status, offer))`; the offer exists only for a verifiable update.
pub fn check(
    fetcher: &Fetcher,
    grant: &CheckGrant<'_>,
    server: &Server,
    platform: Platform,
) -> (UpdateStatus, Option<Offer>) {
    match check_inner(fetcher, grant, server, platform) {
        Ok(x) => x,
        Err((code, message)) => (UpdateStatus::Failed { code, message }, None),
    }
}

fn check_inner(
    fetcher: &Fetcher,
    grant: &CheckGrant<'_>,
    server: &Server,
    platform: Platform,
) -> Result<(UpdateStatus, Option<Offer>), (String, String)> {
    let Some(source) = &server.updates else { return Ok((UpdateStatus::NotChecked, None)) };
    let hosts = &server.source.hosts;
    let current = &server.version;
    let assets: Vec<_> = server.assets_for(platform);
    match source {
        UpdateSource::GithubLatest { url, tag } => {
            let v = json(&fetcher.get_bytes(grant, url, hosts).map_err(net)?)?;
            let new_tag = v.get("tag_name").and_then(|t| t.as_str()).unwrap_or_default().to_string();
            let (prefix, suffix) = tag.split_once("{version}").unwrap_or(("", ""));
            let Some(version) = new_tag.strip_prefix(prefix).and_then(|t| t.strip_suffix(suffix)) else {
                return Err(("unreadable".into(), "the release tag does not follow the catalog's pattern".into()));
            };
            if !crate::catalog::valid_version(version) {
                return Err(("unreadable".into(), "the release tag is not a version".into()));
            }
            if version == current {
                return Ok((UpdateStatus::UpToDate { version: version.to_string() }, None));
            }
            let old_tag = tag.replace("{version}", current);
            let release = v.get("assets").and_then(|a| a.as_array()).cloned().unwrap_or_default();
            let mut plan_assets = Vec::new();
            for a in &assets {
                let name = bump(&a.name, &old_tag, &new_tag, current, version);
                let found = release.iter().find(|r| r.get("name").and_then(|n| n.as_str()) == Some(name.as_str()));
                let digest = found
                    .and_then(|r| r.get("digest"))
                    .and_then(|d| d.as_str())
                    .and_then(|d| d.strip_prefix("sha256:"))
                    .map(str::to_ascii_lowercase);
                let (Some(found), Some(sha256)) = (found, digest) else {
                    return Ok((
                        UpdateStatus::Available {
                            version: version.to_string(),
                            verifiable: false,
                            reason: Some(format!("{name} has no published digest")),
                        },
                        None,
                    ));
                };
                let download = found.get("browser_download_url").and_then(|u| u.as_str()).unwrap_or_default();
                let size = found.get("size").and_then(|s| s.as_u64());
                let checks = a
                    .checks
                    .iter()
                    .map(|c| match c {
                        Check::GithubDigest { api } => {
                            Check::GithubDigest { api: bump(api, &old_tag, &new_tag, current, version) }
                        }
                        Check::Sha256File { url } => {
                            Check::Sha256File { url: bump(url, &old_tag, &new_tag, current, version) }
                        }
                        Check::Minisign { url, public_key } => Check::Minisign {
                            url: bump(url, &old_tag, &new_tag, current, version),
                            public_key: public_key.clone(),
                        },
                        Check::NpmRegistry { url } => Check::NpmRegistry { url: url.clone() },
                    })
                    .collect();
                plan_assets.push(PlanAsset {
                    name,
                    url: download.to_string(),
                    size,
                    sha256: Some(sha256),
                    integrity: None,
                    format: a.format,
                    package: a.package.clone(),
                    checks,
                });
            }
            Ok(offer(server, version, plan_assets))
        }
        UpdateSource::NpmLatest { url } => {
            let v = json(&fetcher.get_bytes(grant, url, hosts).map_err(net)?)?;
            let version = v.get("version").and_then(|t| t.as_str()).unwrap_or_default().to_string();
            if !crate::catalog::valid_version(&version) {
                return Err(("unreadable".into(), "the registry's version is not a version".into()));
            }
            if &version == current {
                return Ok((UpdateStatus::UpToDate { version }, None));
            }
            let deps = v.get("dependencies").and_then(|d| d.as_object()).map_or(0, |d| d.len());
            if deps > 0 || server.npm.is_some() {
                return Ok((
                    UpdateStatus::Available {
                        version,
                        verifiable: false,
                        reason: Some(
                            "it has dependencies; Dardanus installs those only from a reviewed lockfile".into(),
                        ),
                    },
                    None,
                ));
            }
            let package = v.get("name").and_then(|n| n.as_str()).unwrap_or_default();
            let integrity = v.pointer("/dist/integrity").and_then(|i| i.as_str());
            let tarball = v.pointer("/dist/tarball").and_then(|i| i.as_str());
            let (Some(integrity), Some(tarball)) = (integrity, tarball) else {
                return Ok((
                    UpdateStatus::Available {
                        version,
                        verifiable: false,
                        reason: Some("no published integrity".into()),
                    },
                    None,
                ));
            };
            let mut plan_assets = Vec::new();
            for a in &assets {
                if a.package.as_deref() == Some(package) && a.format == Format::Npm {
                    let name = tarball.rsplit('/').next().unwrap_or(&a.name).to_string();
                    let record_url = url.replace("/latest", &format!("/{version}"));
                    plan_assets.push(PlanAsset {
                        name,
                        url: tarball.to_string(),
                        size: None,
                        sha256: None,
                        integrity: Some(integrity.to_string()),
                        format: Format::Npm,
                        package: a.package.clone(),
                        checks: vec![Check::NpmRegistry { url: record_url }],
                    });
                } else {
                    plan_assets.push(PlanAsset {
                        name: a.name.clone(),
                        url: a.url.clone(),
                        size: Some(a.size),
                        sha256: a.sha256.clone(),
                        integrity: a.integrity.clone(),
                        format: a.format,
                        package: a.package.clone(),
                        checks: a.checks.clone(),
                    });
                }
            }
            Ok(offer(server, &version, plan_assets))
        }
        UpdateSource::NodeIndex { url } => {
            let v = json(&fetcher.get_bytes(grant, url, hosts).map_err(net)?)?;
            let newest = v
                .as_array()
                .and_then(|list| {
                    list.iter()
                        .find(|r| r.get("lts").is_some_and(|l| !l.is_null() && l != &serde_json::Value::Bool(false)))
                })
                .and_then(|r| r.get("version"))
                .and_then(|t| t.as_str())
                .unwrap_or_default();
            let version = newest.trim_start_matches('v').to_string();
            if !crate::catalog::valid_version(&version) {
                return Err(("unreadable".into(), "the index has no LTS version".into()));
            }
            if &version == current {
                return Ok((UpdateStatus::UpToDate { version }, None));
            }
            let mut plan_assets = Vec::new();
            for a in &assets {
                let name = bump(&a.name, "", "", current, &version);
                let asset_url = bump(&a.url, "", "", current, &version);
                let checks: Vec<Check> = a
                    .checks
                    .iter()
                    .map(|c| match c {
                        Check::Sha256File { url } => Check::Sha256File { url: bump(url, "", "", current, &version) },
                        other => other.clone(),
                    })
                    .collect();
                let sums_url = checks.iter().find_map(|c| match c {
                    Check::Sha256File { url } => Some(url.clone()),
                    _ => None,
                });
                let Some(sums_url) = sums_url else {
                    return Ok((
                        UpdateStatus::Available { version, verifiable: false, reason: Some("no checksum file".into()) },
                        None,
                    ));
                };
                let sums = fetcher.get_bytes(grant, &sums_url, hosts).map_err(net)?;
                let text = String::from_utf8_lossy(&sums);
                let Some(sha256) = crate::verify::hash_from_sums(&text, &name) else {
                    return Ok((
                        UpdateStatus::Available {
                            version,
                            verifiable: false,
                            reason: Some(format!("{name} is not in the checksum file")),
                        },
                        None,
                    ));
                };
                plan_assets.push(PlanAsset {
                    name,
                    url: asset_url,
                    size: None,
                    sha256: Some(sha256),
                    integrity: None,
                    format: a.format,
                    package: None,
                    checks,
                });
            }
            Ok(offer(server, &version, plan_assets))
        }
    }
}

fn offer(server: &Server, version: &str, assets: Vec<PlanAsset>) -> (UpdateStatus, Option<Offer>) {
    if assets.is_empty() {
        return (
            UpdateStatus::Available {
                version: version.to_string(),
                verifiable: false,
                reason: Some("nothing for this platform".into()),
            },
            None,
        );
    }
    (
        UpdateStatus::Available { version: version.to_string(), verifiable: true, reason: None },
        Some(Offer {
            server: server.id.clone(),
            plan: Plan { version: version.to_string(), assets, origin: "update" },
        }),
    )
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    /// With the setting off, a simulated week of starts never makes a check due.
    #[test]
    fn the_startup_check_is_opt_in_and_daily() {
        let off = UpdatePrefs::default();
        let start = 1_795_000_000_000u64;
        for day in 0..7 {
            for hour in [0u64, 8, 16] {
                assert!(due(&off, start + day * DAY_MS + hour * 3_600_000).is_none());
            }
        }
        let on = UpdatePrefs { check_on_start: true, last_check: None };
        assert!(due(&on, start).is_some());
        let checked = UpdatePrefs { check_on_start: true, last_check: Some(start) };
        assert!(due(&checked, start + DAY_MS - 1).is_none());
        assert!(due(&checked, start + DAY_MS).is_some());
    }

    #[test]
    fn names_follow_the_new_version() {
        assert_eq!(
            bump("clangd-windows-23.1.0.zip", "23.1.0", "23.2.0", "23.1.0", "23.2.0"),
            "clangd-windows-23.2.0.zip"
        );
        assert_eq!(
            bump(
                "https://github.com/o/r/releases/download/v0.15.12/x.zip.sha256",
                "v0.15.12",
                "v0.16.0",
                "0.15.12",
                "0.16.0"
            ),
            "https://github.com/o/r/releases/download/v0.16.0/x.zip.sha256"
        );
        assert_eq!(
            bump("rust-analyzer-x86_64-pc-windows-msvc.zip", "2026-11-23", "2026-11-30", "2026-11-23", "2026-11-30"),
            "rust-analyzer-x86_64-pc-windows-msvc.zip"
        );
    }
}
