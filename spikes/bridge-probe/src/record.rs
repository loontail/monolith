//! What the server saw: counts, anomalies, permission decisions, session ids, mod and
//! OTLP aggregates, and the raw fixture files (brief §10.1: raw captures stay in the
//! git-ignored `fixtures/raw/`; `crates/scrub-fixtures` scrubs them later).
//!
//! Nothing here ever holds a header value of `Authorization`, and every write is
//! checked against the run's tokens first: a body that contains a token is not saved
//! and is reported as an anomaly instead (brief §9.3: tokens never in files or logs).

use std::collections::{BTreeMap, BTreeSet};
use std::fmt::Write as _;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::Instant;

use serde_json::Value;

use crate::otlp::Digest;
use crate::secret::Token;

/// Header facts of one authenticated request (never the Authorization value).
#[derive(Debug, Default, Clone)]
pub struct HeaderInfo {
    pub names: Vec<String>,
    pub content_type: Option<String>,
    pub content_encoding: Option<String>,
    pub user_agent: Option<String>,
    pub accept: Option<String>,
    /// `x-*` headers as `name: value` (values clipped).
    pub extra: Vec<String>,
}

#[derive(Debug, Default)]
pub struct RouteStats {
    pub count: u64,
    pub max_bytes: usize,
    pub total_bytes: usize,
    pub first_ms: u128,
    pub last_ms: u128,
    pub content_types: BTreeSet<String>,
    pub content_encodings: BTreeSet<String>,
    pub user_agents: BTreeSet<String>,
    pub accepts: BTreeSet<String>,
    pub header_names: BTreeSet<String>,
    pub extra_headers: BTreeSet<String>,
}

#[derive(Debug, Clone)]
pub struct PermissionRecord {
    pub n: u32,
    pub at_ms: u128,
    pub tool_name: String,
    pub decision: &'static str,
}

#[derive(Debug, Default)]
pub struct ModStats {
    pub batches: u64,
    pub instances: BTreeSet<String>,
    pub last_seq: BTreeMap<String, u64>,
    pub seq_gaps: u64,
    pub events: BTreeMap<String, u64>,
    pub max_dropped: u64,
    pub max_failures: u64,
    pub turn_step_with_usage: u64,
    pub first_event_ms: Option<u128>,
}

#[derive(Debug, Default)]
pub struct OtlpStats {
    pub metrics_requests: u64,
    pub logs_requests: u64,
    pub records: u64,
    pub metric_names: BTreeSet<String>,
    pub log_names: BTreeSet<String>,
    pub kept: BTreeMap<String, BTreeSet<String>>,
    pub identity: BTreeMap<String, u64>,
    pub dropped_keys: BTreeSet<String>,
}

#[derive(Debug, Default)]
pub struct StatuslineStats {
    pub count: u64,
    pub versions: BTreeSet<String>,
    pub top_keys: BTreeSet<String>,
}

/// Where a session id came from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum Source {
    Hook,
    Relay,
    Statusline,
    Otlp,
}

impl Source {
    fn label(self) -> &'static str {
        match self {
            Source::Hook => "http hooks",
            Source::Relay => "relay hooks",
            Source::Statusline => "statusline",
            Source::Otlp => "otlp session.id",
        }
    }
}

pub struct Recorder {
    secrets: Vec<Token>,
    fixtures: Option<PathBuf>,
    next_fixture: u32,
    pub started: Instant,
    pub routes: BTreeMap<String, RouteStats>,
    pub hook_events: BTreeMap<String, u64>,
    pub rejections: BTreeMap<String, u64>,
    pub rejection_samples: Vec<String>,
    pub origins: BTreeSet<String>,
    pub rejected_hosts: BTreeSet<String>,
    pub session_ids: BTreeMap<Source, BTreeSet<String>>,
    pub notifications: BTreeMap<String, u64>,
    pub permissions: Vec<PermissionRecord>,
    pub anomalies: Vec<String>,
    pub mod_stats: ModStats,
    pub otlp: OtlpStats,
    pub statusline: StatuslineStats,
    pub fixture_files: u32,
}

/// Printable, bounded form of untrusted text for the summary.
pub fn clip(s: &str, max: usize) -> String {
    let mut out: String = s
        .chars()
        .take(max)
        .map(|c| if c.is_control() { '?' } else { c })
        .collect();
    if s.chars().count() > max {
        out.push_str("...");
    }
    out
}

fn contains(haystack: &[u8], needle: &[u8]) -> bool {
    !needle.is_empty() && haystack.windows(needle.len()).any(|w| w == needle)
}

impl Recorder {
    /// `secrets` are the run's tokens (for leak checks); `fixtures` is the directory for
    /// raw captures, or `None` to keep nothing on disk.
    pub fn new(secrets: Vec<Token>, fixtures: Option<PathBuf>) -> Self {
        Recorder {
            secrets,
            fixtures,
            next_fixture: 1,
            started: Instant::now(),
            routes: BTreeMap::new(),
            hook_events: BTreeMap::new(),
            rejections: BTreeMap::new(),
            rejection_samples: Vec::new(),
            origins: BTreeSet::new(),
            rejected_hosts: BTreeSet::new(),
            session_ids: BTreeMap::new(),
            notifications: BTreeMap::new(),
            permissions: Vec::new(),
            anomalies: Vec::new(),
            mod_stats: ModStats::default(),
            otlp: OtlpStats::default(),
            statusline: StatuslineStats::default(),
            fixture_files: 0,
        }
    }

    pub fn fixtures_dir(&self) -> Option<&Path> {
        self.fixtures.as_deref()
    }

    pub fn elapsed_ms(&self) -> u128 {
        self.started.elapsed().as_millis()
    }

    /// True when `data` contains any of the run's tokens.
    pub fn leaks_secret(&self, data: &[u8]) -> bool {
        self.secrets
            .iter()
            .any(|t| contains(data, t.expose().as_bytes()))
    }

    pub fn anomaly(&mut self, text: String) {
        if self.anomalies.len() < 200 {
            self.anomalies.push(text);
        }
    }

    pub fn reject(&mut self, reason: &str, method: &str, path: &str, detail: &str) {
        *self.rejections.entry(reason.to_string()).or_default() += 1;
        if self.rejection_samples.len() < 50 {
            let detail = if detail.is_empty() {
                String::new()
            } else {
                format!(" ({})", clip(detail, 100))
            };
            self.rejection_samples.push(format!(
                "{reason}: {} {}{detail}",
                clip(method, 10),
                clip(path, 80)
            ));
        }
    }

    pub fn note_origin(&mut self, value: &str) {
        if self.origins.len() < 20 {
            self.origins.insert(clip(value, 100));
        }
    }

    pub fn note_rejected_host(&mut self, value: &str) {
        if self.rejected_hosts.len() < 20 {
            self.rejected_hosts.insert(clip(value, 100));
        }
    }

    pub fn accept(&mut self, route: &str, h: &HeaderInfo, bytes: usize) {
        let now = self.elapsed_ms();
        let s = self.routes.entry(route.to_string()).or_default();
        if s.count == 0 {
            s.first_ms = now;
        }
        s.count += 1;
        s.last_ms = now;
        s.max_bytes = s.max_bytes.max(bytes);
        s.total_bytes += bytes;
        let add = |set: &mut BTreeSet<String>, v: &Option<String>| {
            if let Some(v) = v
                && set.len() < 10
            {
                set.insert(clip(v, 120));
            }
        };
        add(&mut s.content_types, &h.content_type);
        add(&mut s.content_encodings, &h.content_encoding);
        add(&mut s.user_agents, &h.user_agent);
        add(&mut s.accepts, &h.accept);
        s.header_names.extend(h.names.iter().cloned());
        for x in &h.extra {
            if s.extra_headers.len() < 20 {
                s.extra_headers.insert(x.clone());
            }
        }
    }

    /// Saves one capture as `<n>-<label>.<ext>`. Returns false when nothing was saved.
    pub fn save_fixture(&mut self, label: &str, ext: &str, data: &[u8]) -> bool {
        if self.leaks_secret(data) {
            self.anomaly(format!(
                "a {label} body contained a bridge token; it was not saved"
            ));
            return false;
        }
        let Some(dir) = self.fixtures.clone() else {
            return false;
        };
        let n = self.next_fixture;
        self.next_fixture += 1;
        let path = dir.join(format!("{n:04}-{label}.{ext}"));
        match fs::write(&path, data) {
            Ok(()) => {
                self.fixture_files += 1;
                true
            }
            Err(e) => {
                self.anomaly(format!("could not write fixture {}: {e}", path.display()));
                false
            }
        }
    }

    fn note_session(&mut self, src: Source, body: &Value) {
        if let Some(id) = body.get("session_id").and_then(Value::as_str) {
            self.session_ids
                .entry(src)
                .or_default()
                .insert(clip(id, 80));
        }
    }

    /// A hook body from an HTTP hook or the relay.
    pub fn note_hook(&mut self, event: &str, body: &Value, src: Source) {
        let key = match src {
            Source::Relay => format!("{event} (relay)"),
            _ => event.to_string(),
        };
        *self.hook_events.entry(key).or_default() += 1;
        self.note_session(src, body);
        match body.get("hook_event_name").and_then(Value::as_str) {
            Some(name) if name == event => {}
            Some(name) => self.anomaly(format!(
                "{event}: body says hook_event_name {}",
                clip(name, 40)
            )),
            None => self.anomaly(format!("{event}: body has no hook_event_name")),
        }
        if event == "Notification" {
            let t = body
                .get("notification_type")
                .and_then(Value::as_str)
                .unwrap_or("<none>");
            *self.notifications.entry(clip(t, 60)).or_default() += 1;
        }
    }

    pub fn note_statusline(&mut self, body: &Value) {
        self.statusline.count += 1;
        self.note_session(Source::Statusline, body);
        if let Some(v) = body.get("version").and_then(Value::as_str) {
            self.statusline.versions.insert(clip(v, 40));
        }
        if let Some(o) = body.as_object() {
            self.statusline
                .top_keys
                .extend(o.keys().map(|k| clip(k, 40)));
        }
    }

    pub fn note_mod_batch(&mut self, body: &Value) {
        let now = self.elapsed_ms();
        let m = &mut self.mod_stats;
        m.batches += 1;
        let instance = body
            .get("instance")
            .and_then(Value::as_str)
            .map(|s| clip(s, 40))
            .unwrap_or_default();
        let seq = body.get("seq").and_then(Value::as_u64).unwrap_or(0);
        if let Some(last) = m.last_seq.get(&instance) {
            if seq != last + 1 {
                m.seq_gaps += 1;
            }
        } else if seq != 1 {
            m.seq_gaps += 1;
        }
        m.last_seq.insert(instance.clone(), seq);
        m.instances.insert(instance);
        m.max_dropped = m
            .max_dropped
            .max(body.get("dropped").and_then(Value::as_u64).unwrap_or(0));
        m.max_failures = m
            .max_failures
            .max(body.get("failures").and_then(Value::as_u64).unwrap_or(0));
        if let Some(events) = body.get("events").and_then(Value::as_array) {
            if !events.is_empty() && m.first_event_ms.is_none() {
                m.first_event_ms = Some(now);
            }
            for ev in events {
                let name = ev
                    .get("name")
                    .and_then(Value::as_str)
                    .unwrap_or("<unnamed>");
                *m.events.entry(clip(name, 60)).or_default() += 1;
                if name == "turn.step" && ev.pointer("/extra/usage").is_some_and(|u| u.is_object())
                {
                    m.turn_step_with_usage += 1;
                }
            }
        }
    }

    pub fn note_otlp(&mut self, logs: bool, d: &Digest) {
        let o = &mut self.otlp;
        if logs {
            o.logs_requests += 1;
            o.log_names.extend(d.names.iter().cloned());
        } else {
            o.metrics_requests += 1;
            o.metric_names.extend(d.names.iter().cloned());
        }
        o.records += d.records;
        for (k, vs) in &d.kept {
            let set = o.kept.entry(k.clone()).or_default();
            for v in vs {
                if set.len() < 20 {
                    set.insert(v.clone());
                }
            }
        }
        for (k, n) in &d.identity {
            *o.identity.entry(k.clone()).or_default() += n;
        }
        o.dropped_keys.extend(d.dropped_keys.iter().cloned());
        if let Some(ids) = d.kept.get("session.id") {
            self.session_ids
                .entry(Source::Otlp)
                .or_default()
                .extend(ids.iter().cloned());
        }
    }

    pub fn note_permission(&mut self, n: u32, tool_name: &str, decision: &'static str) {
        let at_ms = self.elapsed_ms();
        self.permissions.push(PermissionRecord {
            n,
            at_ms,
            tool_name: clip(tool_name, 60),
            decision,
        });
    }

    /// The end-of-run table. Contains no token (checked by the selftest).
    pub fn summary(&self, expected_hooks: &[&str]) -> String {
        let mut s = String::new();
        let _ = writeln!(s, "== S2 bridge summary ({} ms) ==", self.elapsed_ms());

        let _ = writeln!(
            s,
            "\nAccepted requests by route (count, max bytes, total bytes, first..last ms):"
        );
        if self.routes.is_empty() {
            let _ = writeln!(s, "  none");
        }
        for (route, r) in &self.routes {
            let _ = writeln!(
                s,
                "  {route:<34} {:>5} {:>10} {:>11}  {}..{}",
                r.count, r.max_bytes, r.total_bytes, r.first_ms, r.last_ms
            );
        }

        let _ = writeln!(s, "\nHook events (HTTP hooks and relay):");
        for (k, n) in &self.hook_events {
            let _ = writeln!(s, "  {k:<34} {n:>5}");
        }
        let missing: Vec<&str> = expected_hooks
            .iter()
            .copied()
            .filter(|e| {
                !self.hook_events.contains_key(*e)
                    && !self.hook_events.contains_key(&format!("{e} (relay)"))
            })
            .collect();
        let _ = writeln!(
            s,
            "  not seen: {}",
            if missing.is_empty() {
                "none".into()
            } else {
                missing.join(", ")
            }
        );
        if !self.notifications.is_empty() {
            let list: Vec<String> = self
                .notifications
                .iter()
                .map(|(k, n)| format!("{k} x{n}"))
                .collect();
            let _ = writeln!(s, "  Notification types: {}", list.join(", "));
        }

        let _ = writeln!(
            s,
            "\nRequest headers on accepted requests (never Authorization values):"
        );
        for (route, r) in &self.routes {
            let _ = writeln!(
                s,
                "  {route}: content-type {:?}; user-agent {:?}; content-encoding {:?}; accept {:?}",
                r.content_types, r.user_agents, r.content_encodings, r.accepts
            );
            let _ = writeln!(s, "    header names {:?}", r.header_names);
            if !r.extra_headers.is_empty() {
                let _ = writeln!(s, "    x-* headers {:?}", r.extra_headers);
            }
        }

        let _ = writeln!(
            s,
            "\nRejected requests (all answered 404/413/415, nothing processed):"
        );
        if self.rejections.is_empty() {
            let _ = writeln!(s, "  none");
        }
        for (k, n) in &self.rejections {
            let _ = writeln!(s, "  {k:<20} {n:>5}");
        }
        for line in self.rejection_samples.iter().take(20) {
            let _ = writeln!(s, "    {line}");
        }
        let _ = writeln!(
            s,
            "  Origin headers seen: {}",
            if self.origins.is_empty() {
                "none".to_string()
            } else {
                format!("{:?}", self.origins)
            }
        );
        let _ = writeln!(
            s,
            "  Host anomalies: {}",
            if self.rejected_hosts.is_empty() {
                "none".to_string()
            } else {
                format!("{:?}", self.rejected_hosts)
            }
        );

        let _ = writeln!(s, "\nsession_id by source:");
        let mut all = BTreeSet::new();
        for (src, ids) in &self.session_ids {
            let _ = writeln!(s, "  {:<16} {:?}", src.label(), ids);
            all.extend(ids.iter().cloned());
        }
        let _ = writeln!(
            s,
            "  consistency: {}",
            match all.len() {
                0 => "no session_id seen".to_string(),
                1 => "one session_id across all sources".to_string(),
                n => format!("{n} distinct session ids (check /clear, resume, fork or subagents)"),
            }
        );

        let _ = writeln!(s, "\nPermissionRequest decisions:");
        if self.permissions.is_empty() {
            let _ = writeln!(s, "  none (no PermissionRequest arrived)");
        }
        for p in &self.permissions {
            let _ = writeln!(
                s,
                "  #{} at {} ms  tool {:<20} -> {}",
                p.n, p.at_ms, p.tool_name, p.decision
            );
        }

        let m = &self.mod_stats;
        let _ = writeln!(s, "\nMod (POST /mod/batch):");
        let _ = writeln!(
            s,
            "  batches {}, load instances {}, sequence gaps {}, max dropped {}, max failed POSTs {}, first event at {:?} ms",
            m.batches,
            m.instances.len(),
            m.seq_gaps,
            m.max_dropped,
            m.max_failures,
            m.first_event_ms
        );
        for (k, n) in &m.events {
            let _ = writeln!(s, "  {k:<34} {n:>5}");
        }
        let _ = writeln!(
            s,
            "  turn.step results with usage: {}",
            m.turn_step_with_usage
        );

        let o = &self.otlp;
        let _ = writeln!(s, "\nOTLP (identity values are never stored):");
        let _ = writeln!(
            s,
            "  metrics requests {}, logs requests {}, data points + log records {}",
            o.metrics_requests, o.logs_requests, o.records
        );
        for key in [
            "app.entrypoint",
            "terminal.type",
            "service.name",
            "service.version",
            "os.type",
            "anthropic.plan",
        ] {
            let _ = writeln!(
                s,
                "  {key:<18} {:?}",
                o.kept.get(key).cloned().unwrap_or_default()
            );
        }
        let _ = writeln!(s, "  identity keys present (count): {:?}", o.identity);
        let _ = writeln!(s, "  metric names {:?}", o.metric_names);
        let _ = writeln!(s, "  log event names {:?}", o.log_names);
        if !o.dropped_keys.is_empty() {
            let _ = writeln!(s, "  keys recorded without values {:?}", o.dropped_keys);
        }

        let st = &self.statusline;
        let _ = writeln!(
            s,
            "\nStatusline relay: {} calls, versions {:?}, top-level keys {:?}",
            st.count, st.versions, st.top_keys
        );

        let _ = writeln!(s, "\nAnomalies:");
        if self.anomalies.is_empty() {
            let _ = writeln!(s, "  none");
        }
        for a in &self.anomalies {
            let _ = writeln!(s, "  {}", clip(a, 300));
        }
        match &self.fixtures {
            Some(dir) => {
                let _ = writeln!(
                    s,
                    "\nFixtures: {} files in {}",
                    self.fixture_files,
                    dir.display()
                );
            }
            None => {
                let _ = writeln!(s, "\nFixtures: not saved");
            }
        }
        s
    }
}
