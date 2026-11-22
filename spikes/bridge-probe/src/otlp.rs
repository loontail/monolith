//! Minimal OTLP/HTTP protobuf receiver logic (brief A.6, §10.2 S2).
//!
//! Requests are decoded with `opentelemetry-proto` + `prost` and reduced to a filtered
//! digest before anything is stored. The raw body is never written to disk, because it
//! carries identity attributes on every record (monitoring-usage.md:621-638:
//! `organization.id`, `user.account_uuid`, `user.account_id`, `user.id`, `user.email`).
//! Brief A.6 bullet 6 and B2 OTEL-49: those values are never stored; B2 turned the
//! deny-list into an allowlist, so only the keys in `KEEP` keep their values, identity
//! keys are recorded as present, and every other key is recorded by name only.

use std::collections::{BTreeMap, BTreeSet};

use opentelemetry_proto::tonic::collector::logs::v1::ExportLogsServiceRequest;
use opentelemetry_proto::tonic::collector::metrics::v1::ExportMetricsServiceRequest;
use opentelemetry_proto::tonic::common::v1::{AnyValue, KeyValue, any_value};
use opentelemetry_proto::tonic::metrics::v1::{metric, number_data_point};
use serde_json::{Map, Value, json};

/// Attribute keys whose values are kept (B2 OTEL-49 allowlist, plus fields S2 needs to
/// answer its questions: `terminal.type`, `app.entrypoint`, plan labels per OTEL-57,
/// plugin inventory per OTEL-45, permission-mode events per OTEL-44).
const KEEP: &[&str] = &[
    "session.id",
    "prompt.id",
    "agent_id",
    "parent_agent_id",
    "workflow.run_id",
    "workflow.name",
    "event.name",
    "event.timestamp",
    "event.sequence",
    "model",
    "type",
    "query_source",
    "speed",
    "decision",
    "source",
    "tool_name",
    "tool_use_id",
    "request_id",
    "duration_ms",
    "status_code",
    "attempt",
    "success",
    "cost_usd",
    "input_tokens",
    "output_tokens",
    "cache_read_tokens",
    "cache_creation_tokens",
    "start_type",
    "error.type",
    "app.entrypoint",
    "app.version",
    "terminal.type",
    "service.name",
    "service.version",
    "os.type",
    "os.version",
    "host.arch",
    "telemetry.sdk.name",
    "telemetry.sdk.language",
    "telemetry.sdk.version",
    "managed_settings.trigger",
    "managed_settings.sources",
    "managed_settings.settings_truncated",
    "plugin.scope",
    "enabled_via",
    "plugin_id_hash",
    "has_hooks",
    "hook_source",
    "hook_event",
    "hook_type",
    "anthropic.plan",
    "anthropic.seat_type",
    "anthropic.provider",
    "delivery.mode",
    "permission_mode",
    "from_mode",
    "to_mode",
    "trigger",
    "result",
    "period_days",
    "skip_reason",
];

/// Identity keys: recorded as present, never with their value (brief A.6 bullet 6; B2
/// OTEL-49 adds groups, gateway identity, host identity, workspace paths, cloud session
/// ids and the custom base URL).
const IDENTITY: &[&str] = &[
    "user.email",
    "user.account_uuid",
    "user.account_id",
    "user.id",
    "user.groups",
    "organization.id",
    "identity.source",
    "host.name",
    "host.id",
    "workspace.host_paths",
    "ccr.session.id",
    "anthropic.custom_base_url",
];

pub const PRESENT: &str = "<present>";
pub const DROPPED: &str = "<dropped>";

/// The stored form of one OTLP request plus the aggregates the summary needs.
#[derive(Debug, Default)]
pub struct Digest {
    /// Filtered JSON written to the fixture file.
    pub json: Value,
    /// Kept values per key (for `app.entrypoint`, `terminal.type`, `session.id`, ...).
    pub kept: BTreeMap<String, BTreeSet<String>>,
    /// Identity keys seen, with the number of records or resources that carried them.
    pub identity: BTreeMap<String, u64>,
    /// Keys whose values were dropped.
    pub dropped_keys: BTreeSet<String>,
    /// Metric names or log event names.
    pub names: BTreeSet<String>,
    /// Number of data points or log records.
    pub records: u64,
}

enum Class {
    Keep,
    Identity,
    Drop,
}

fn classify(key: &str) -> Class {
    if IDENTITY.contains(&key) || key.starts_with("vcs.") {
        Class::Identity
    } else if KEEP.contains(&key) {
        Class::Keep
    } else {
        Class::Drop
    }
}

fn scalar(v: Option<&AnyValue>) -> Value {
    match v.and_then(|a| a.value.as_ref()) {
        Some(any_value::Value::StringValue(s)) => Value::String(s.chars().take(200).collect()),
        Some(any_value::Value::BoolValue(b)) => Value::Bool(*b),
        Some(any_value::Value::IntValue(i)) => json!(i),
        Some(any_value::Value::DoubleValue(d)) => json!(d),
        Some(_) => Value::String("<complex>".into()),
        None => Value::Null,
    }
}

fn display(v: &Value) -> String {
    match v {
        Value::String(s) => s.clone(),
        other => other.to_string(),
    }
}

impl Digest {
    /// Filters a list of attributes into a JSON object and updates the aggregates.
    fn attrs(&mut self, list: &[KeyValue]) -> Value {
        let mut out = Map::new();
        for kv in list {
            let key = kv.key.as_str();
            let stored = match classify(key) {
                Class::Keep => {
                    let v = scalar(kv.value.as_ref());
                    self.kept
                        .entry(key.to_string())
                        .or_default()
                        .insert(display(&v));
                    v
                }
                Class::Identity => {
                    *self.identity.entry(key.to_string()).or_default() += 1;
                    Value::String(PRESENT.into())
                }
                Class::Drop => {
                    self.dropped_keys.insert(key.to_string());
                    Value::String(DROPPED.into())
                }
            };
            out.insert(key.to_string(), stored);
        }
        Value::Object(out)
    }
}

/// Digest of an `ExportMetricsServiceRequest`.
pub fn digest_metrics(req: &ExportMetricsServiceRequest) -> Digest {
    let mut d = Digest::default();
    let mut resources = Vec::new();
    for rm in &req.resource_metrics {
        let resource = d.attrs(
            rm.resource
                .as_ref()
                .map(|r| r.attributes.as_slice())
                .unwrap_or_default(),
        );
        let mut metrics = Vec::new();
        for sm in &rm.scope_metrics {
            let scope = sm
                .scope
                .as_ref()
                .map(|s| s.name.clone())
                .unwrap_or_default();
            for m in &sm.metrics {
                d.names.insert(m.name.clone());
                let mut points = Vec::new();
                let (kind, temporality) = match &m.data {
                    Some(metric::Data::Sum(s)) => {
                        for p in &s.data_points {
                            let value = match p.value {
                                Some(number_data_point::Value::AsDouble(x)) => json!(x),
                                Some(number_data_point::Value::AsInt(x)) => json!(x),
                                None => Value::Null,
                            };
                            points.push(json!({ "attrs": d.attrs(&p.attributes), "value": value }));
                        }
                        ("sum", s.aggregation_temporality)
                    }
                    Some(metric::Data::Gauge(g)) => {
                        for p in &g.data_points {
                            let value = match p.value {
                                Some(number_data_point::Value::AsDouble(x)) => json!(x),
                                Some(number_data_point::Value::AsInt(x)) => json!(x),
                                None => Value::Null,
                            };
                            points.push(json!({ "attrs": d.attrs(&p.attributes), "value": value }));
                        }
                        ("gauge", 0)
                    }
                    Some(metric::Data::Histogram(h)) => {
                        for p in &h.data_points {
                            points.push(json!({ "attrs": d.attrs(&p.attributes), "count": p.count, "sum": p.sum }));
                        }
                        ("histogram", h.aggregation_temporality)
                    }
                    Some(metric::Data::ExponentialHistogram(h)) => {
                        for p in &h.data_points {
                            points
                                .push(json!({ "attrs": d.attrs(&p.attributes), "count": p.count }));
                        }
                        ("exponential_histogram", h.aggregation_temporality)
                    }
                    Some(metric::Data::Summary(s)) => {
                        for p in &s.data_points {
                            points
                                .push(json!({ "attrs": d.attrs(&p.attributes), "count": p.count }));
                        }
                        ("summary", 0)
                    }
                    None => ("none", 0),
                };
                d.records += points.len() as u64;
                metrics.push(json!({
                    "scope": scope, "name": m.name, "unit": m.unit, "kind": kind,
                    "temporality": temporality, "points": points
                }));
            }
        }
        resources.push(json!({ "resource": resource, "metrics": metrics }));
    }
    d.json = json!({ "signal": "metrics", "resource_metrics": resources });
    d
}

/// Digest of an `ExportLogsServiceRequest`. Claude Code events are log records whose
/// event name is in `event.name` (monitoring-usage.md event tables) or in the
/// record's `event_name` field; the body is kept only when it is such a name.
pub fn digest_logs(req: &ExportLogsServiceRequest) -> Digest {
    let mut d = Digest::default();
    let mut resources = Vec::new();
    for rl in &req.resource_logs {
        let resource = d.attrs(
            rl.resource
                .as_ref()
                .map(|r| r.attributes.as_slice())
                .unwrap_or_default(),
        );
        let mut records = Vec::new();
        for sl in &rl.scope_logs {
            let scope = sl
                .scope
                .as_ref()
                .map(|s| s.name.clone())
                .unwrap_or_default();
            for r in &sl.log_records {
                let attrs = d.attrs(&r.attributes);
                let attr_name = r
                    .attributes
                    .iter()
                    .find(|kv| kv.key == "event.name")
                    .map(|kv| display(&scalar(kv.value.as_ref())));
                let body = match scalar(r.body.as_ref()) {
                    Value::String(s) if s.starts_with("claude_code.") => Value::String(s),
                    Value::Null => Value::Null,
                    _ => Value::String(DROPPED.into()),
                };
                let name = attr_name
                    .or_else(|| (!r.event_name.is_empty()).then(|| r.event_name.clone()))
                    .or_else(|| {
                        body.as_str()
                            .filter(|s| s.starts_with("claude_code."))
                            .map(str::to_string)
                    })
                    .unwrap_or_else(|| "<unnamed>".into());
                d.names.insert(name.clone());
                d.records += 1;
                records.push(json!({
                    "scope": scope, "name": name, "event_name_field": r.event_name,
                    "time_unix_nano": r.time_unix_nano, "body": body, "attrs": attrs
                }));
            }
        }
        resources.push(json!({ "resource": resource, "records": records }));
    }
    d.json = json!({ "signal": "logs", "resource_logs": resources });
    d
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use opentelemetry_proto::tonic::logs::v1::{LogRecord, ResourceLogs, ScopeLogs};
    use opentelemetry_proto::tonic::metrics::v1::{
        Metric, NumberDataPoint, ResourceMetrics, ScopeMetrics, Sum,
    };
    use opentelemetry_proto::tonic::resource::v1::Resource;

    pub fn kv(k: &str, v: &str) -> KeyValue {
        KeyValue {
            key: k.into(),
            value: Some(AnyValue {
                value: Some(any_value::Value::StringValue(v.into())),
            }),
            ..Default::default()
        }
    }

    #[test]
    fn identity_values_never_reach_the_digest() {
        let req = ExportMetricsServiceRequest {
            resource_metrics: vec![ResourceMetrics {
                resource: Some(Resource {
                    attributes: vec![
                        kv("service.name", "claude-code"),
                        kv("user.email", "x@example.invalid"),
                    ],
                    ..Default::default()
                }),
                scope_metrics: vec![ScopeMetrics {
                    metrics: vec![Metric {
                        name: "claude_code.session.count".into(),
                        data: Some(metric::Data::Sum(Sum {
                            data_points: vec![NumberDataPoint {
                                attributes: vec![
                                    kv("app.entrypoint", "cli"),
                                    kv("organization.id", "11111111-2222-3333-4444-555555555555"),
                                    kv("custom.key", "secret-ish"),
                                ],
                                value: Some(number_data_point::Value::AsInt(1)),
                                ..Default::default()
                            }],
                            ..Default::default()
                        })),
                        ..Default::default()
                    }],
                    ..Default::default()
                }],
                ..Default::default()
            }],
        };
        let d = digest_metrics(&req);
        let text = d.json.to_string();
        assert!(
            !text.contains("x@example.invalid")
                && !text.contains("11111111-2222")
                && !text.contains("secret-ish")
        );
        assert!(d.kept["app.entrypoint"].contains("cli"));
        assert_eq!(d.identity["organization.id"], 1);
        assert!(d.dropped_keys.contains("custom.key"));
    }

    #[test]
    fn log_records_are_named_and_filtered() {
        let req = ExportLogsServiceRequest {
            resource_logs: vec![ResourceLogs {
                scope_logs: vec![ScopeLogs {
                    log_records: vec![LogRecord {
                        body: Some(AnyValue {
                            value: Some(any_value::Value::StringValue(
                                "claude_code.user_prompt".into(),
                            )),
                        }),
                        attributes: vec![
                            kv("event.name", "user_prompt"),
                            kv("prompt", "do the thing"),
                        ],
                        ..Default::default()
                    }],
                    ..Default::default()
                }],
                ..Default::default()
            }],
        };
        let d = digest_logs(&req);
        assert!(d.names.contains("user_prompt"));
        assert!(!d.json.to_string().contains("do the thing"));
    }
}
