//! OTLP/HTTP protobuf digests (brief A.6, B2 OTEL-49, ADR 0003 T11).
//!
//! Export requests are decoded with `opentelemetry-proto` + `prost` and reduced to a JSON
//! digest before anything leaves this module. The digest is built from an allowlist:
//!
//! - attributes whose key is in [`KEEP`] keep their value (strings clipped to
//!   [`MAX_STRING`] characters, control characters removed, arrays of scalars kept up to
//!   [`MAX_ARRAY`] items);
//! - `organization.id` is reported only as present ([`PRESENT`]); its value never leaves
//!   (brief A.6: used transiently for the 5.3 identity check, never stored);
//! - `managed_settings.settings` is reduced to its key names (brief A.6: "store key names
//!   only, never values"), reported as `managed_settings.keys` and
//!   `managed_settings.env_keys`;
//! - every other attribute is dropped, key and value, and only counted. That covers
//!   `user.*`, `host.*` (on Windows `host.id` is the unhashed MachineGuid), `os.*`,
//!   `process.*`, `vcs.*`, `workspace.host_paths`, gateway identity, any
//!   `OTEL_RESOURCE_ATTRIBUTES` key, prompts, tool content and the free-text `error`.
//!
//! Metric names, units, scope names and numeric point values are kept; log records keep
//! their event name and timestamps but never their body.

use opentelemetry_proto::tonic::collector::logs::v1::ExportLogsServiceRequest;
use opentelemetry_proto::tonic::collector::metrics::v1::ExportMetricsServiceRequest;
use opentelemetry_proto::tonic::common::v1::{AnyValue, InstrumentationScope, KeyValue, any_value};
use opentelemetry_proto::tonic::logs::v1::LogRecord;
use opentelemetry_proto::tonic::metrics::v1::{Metric, NumberDataPoint, metric, number_data_point};
use serde_json::{Map, Value, json};

/// The value that stands for an attribute reported as present only.
pub const PRESENT: &str = "<present>";

/// Longest string value kept, in characters.
pub(crate) const MAX_STRING: usize = 256;
/// Most items kept from an array value or a key-name list.
pub(crate) const MAX_ARRAY: usize = 64;

/// Attribute keys whose values are kept: the B2 OTEL-49 allowlist (event name, timestamp
/// and sequence; session, prompt, agent and workflow ids; model, token counts, cost,
/// duration, status code, attempt; tool name, decision, source; entrypoint, terminal type,
/// service name and version) plus enum-valued keys documented features need:
/// `query_source` (A.6), token `type` and `speed` (OTEL-30), permission-mode changes
/// (OTEL-44), plugin and hook inventory (OTEL-45), managed-settings resolution (A.10).
pub(crate) const KEEP: &[&str] = &[
    // event identity
    "event.name",
    "event.timestamp",
    "event.sequence",
    // correlation ids
    "session.id",
    "prompt.id",
    "agent_id",
    "parent_agent_id",
    "workflow.run_id",
    "workflow.name",
    "tool_use_id",
    // client identity (honest-identity and version checks, OTEL-51, OTEL-59, OTEL-60)
    "service.name",
    "service.version",
    "app.version",
    "app.entrypoint",
    "terminal.type",
    // requests, tokens and cost
    "model",
    "query_source",
    "speed",
    "type",
    "cost_usd",
    "input_tokens",
    "output_tokens",
    "cache_read_tokens",
    "cache_creation_tokens",
    "duration_ms",
    "status_code",
    "attempt",
    "success",
    "error.type",
    // tools and permissions
    "tool_name",
    "decision",
    "source",
    "permission_mode",
    "from_mode",
    "to_mode",
    "trigger",
    "start_type",
    // plugin and hook inventory
    "plugin.scope",
    "enabled_via",
    "plugin_id_hash",
    "has_hooks",
    "hook_source",
    "hook_event",
    "hook_type",
    // managed settings resolution
    "managed_settings.trigger",
    "managed_settings.sources",
    "managed_settings.settings_truncated",
    "managed_settings.resolved_sha256",
];

/// Reported as present, never with a value.
const PRESENCE_ONLY: &[&str] = &["organization.id"];

/// Holds the resolved managed settings; only its key names are kept.
const MANAGED_SETTINGS: &str = "managed_settings.settings";

fn clip(s: &str) -> String {
    s.chars().filter(|c| !c.is_control()).take(MAX_STRING).collect()
}

fn leaf(v: &any_value::Value) -> Option<Value> {
    match v {
        any_value::Value::StringValue(s) => Some(Value::String(clip(s))),
        any_value::Value::BoolValue(b) => Some(Value::Bool(*b)),
        any_value::Value::IntValue(i) => Some(json!(i)),
        any_value::Value::DoubleValue(d) => Some(json!(d)),
        _ => None,
    }
}

/// A kept value: a scalar, or an array of scalars. Maps and bytes are dropped.
fn kept_value(v: Option<&AnyValue>) -> Option<Value> {
    match v?.value.as_ref()? {
        any_value::Value::ArrayValue(a) => Some(Value::Array(
            a.values.iter().filter_map(|x| x.value.as_ref().and_then(leaf)).take(MAX_ARRAY).collect(),
        )),
        other => leaf(other),
    }
}

fn key_names<'a>(keys: impl Iterator<Item = &'a str>) -> Value {
    let mut names: Vec<String> = keys.map(clip).collect();
    names.sort();
    names.dedup();
    names.truncate(MAX_ARRAY);
    Value::Array(names.into_iter().map(Value::String).collect())
}

/// Top-level key names and `env` key names of the resolved managed settings, from a JSON
/// string or a key-value list. Values are never read past their keys.
fn managed_keys(v: Option<&AnyValue>) -> Option<(Value, Value)> {
    match v?.value.as_ref()? {
        any_value::Value::StringValue(s) => {
            let parsed: Value = serde_json::from_str(s).ok()?;
            let obj = parsed.as_object()?;
            let env = obj.get("env").and_then(Value::as_object);
            Some((
                key_names(obj.keys().map(String::as_str)),
                key_names(env.into_iter().flat_map(|e| e.keys().map(String::as_str))),
            ))
        }
        any_value::Value::KvlistValue(list) => {
            let env = list.values.iter().find(|kv| kv.key == "env").and_then(|kv| {
                match kv.value.as_ref()?.value.as_ref()? {
                    any_value::Value::KvlistValue(e) => Some(e),
                    _ => None,
                }
            });
            Some((
                key_names(list.values.iter().map(|kv| kv.key.as_str())),
                key_names(env.into_iter().flat_map(|e| e.values.iter().map(|kv| kv.key.as_str()))),
            ))
        }
        _ => None,
    }
}

#[derive(Default)]
struct Filter {
    dropped: u64,
    records: u64,
}

impl Filter {
    fn attrs(&mut self, list: &[KeyValue]) -> Value {
        let mut out = Map::new();
        for kv in list {
            let key = kv.key.as_str();
            if KEEP.contains(&key) {
                match kept_value(kv.value.as_ref()) {
                    Some(v) => {
                        out.insert(key.to_string(), v);
                    }
                    None => self.dropped += 1,
                }
            } else if PRESENCE_ONLY.contains(&key) {
                out.insert(key.to_string(), Value::String(PRESENT.into()));
            } else if key == MANAGED_SETTINGS {
                match managed_keys(kv.value.as_ref()) {
                    Some((keys, env_keys)) => {
                        out.insert("managed_settings.keys".into(), keys);
                        out.insert("managed_settings.env_keys".into(), env_keys);
                    }
                    None => self.dropped += 1,
                }
            } else {
                self.dropped += 1;
            }
        }
        Value::Object(out)
    }

    fn finish(self, signal: &str, resources: Vec<Value>) -> Value {
        json!({
            "signal": signal,
            "resources": resources,
            "records": self.records,
            "dropped_attributes": self.dropped,
        })
    }
}

fn scope_name(scope: Option<&InstrumentationScope>) -> String {
    scope.map(|s| clip(&s.name)).unwrap_or_default()
}

fn temporality(t: i32) -> &'static str {
    match t {
        1 => "delta",
        2 => "cumulative",
        _ => "unspecified",
    }
}

fn number_point(f: &mut Filter, p: &NumberDataPoint) -> Value {
    let value = match p.value {
        Some(number_data_point::Value::AsDouble(x)) => json!(x),
        Some(number_data_point::Value::AsInt(x)) => json!(x),
        None => Value::Null,
    };
    json!({ "attributes": f.attrs(&p.attributes), "time_unix_nano": p.time_unix_nano, "value": value })
}

fn metric_digest(f: &mut Filter, scope: &str, m: &Metric) -> Value {
    let mut out = json!({ "scope": scope, "name": clip(&m.name), "unit": clip(&m.unit) });
    let (kind, points): (&str, Vec<Value>) = match &m.data {
        Some(metric::Data::Sum(s)) => {
            out["temporality"] = json!(temporality(s.aggregation_temporality));
            out["monotonic"] = json!(s.is_monotonic);
            ("sum", s.data_points.iter().map(|p| number_point(f, p)).collect())
        }
        Some(metric::Data::Gauge(g)) => ("gauge", g.data_points.iter().map(|p| number_point(f, p)).collect()),
        Some(metric::Data::Histogram(h)) => {
            out["temporality"] = json!(temporality(h.aggregation_temporality));
            let points = h
                .data_points
                .iter()
                .map(|p| {
                    json!({
                        "attributes": f.attrs(&p.attributes), "time_unix_nano": p.time_unix_nano,
                        "count": p.count, "sum": p.sum, "min": p.min, "max": p.max,
                    })
                })
                .collect();
            ("histogram", points)
        }
        Some(metric::Data::ExponentialHistogram(h)) => {
            out["temporality"] = json!(temporality(h.aggregation_temporality));
            let points = h
                .data_points
                .iter()
                .map(|p| {
                    json!({
                        "attributes": f.attrs(&p.attributes), "time_unix_nano": p.time_unix_nano,
                        "count": p.count, "sum": p.sum, "min": p.min, "max": p.max,
                    })
                })
                .collect();
            ("exponential_histogram", points)
        }
        Some(metric::Data::Summary(s)) => {
            let points = s
                .data_points
                .iter()
                .map(|p| {
                    json!({
                        "attributes": f.attrs(&p.attributes), "time_unix_nano": p.time_unix_nano,
                        "count": p.count, "sum": p.sum,
                    })
                })
                .collect();
            ("summary", points)
        }
        None => ("none", Vec::new()),
    };
    f.records += points.len() as u64;
    out["kind"] = json!(kind);
    out["points"] = Value::Array(points);
    out
}

/// The digest of an `ExportMetricsServiceRequest`.
pub(crate) fn digest_metrics(req: &ExportMetricsServiceRequest) -> Value {
    let mut f = Filter::default();
    let mut resources = Vec::new();
    for rm in &req.resource_metrics {
        let attributes = f.attrs(rm.resource.as_ref().map(|r| r.attributes.as_slice()).unwrap_or_default());
        let mut metrics = Vec::new();
        for sm in &rm.scope_metrics {
            let scope = scope_name(sm.scope.as_ref());
            for m in &sm.metrics {
                metrics.push(metric_digest(&mut f, &scope, m));
            }
        }
        resources.push(json!({ "attributes": attributes, "metrics": metrics }));
    }
    f.finish("metrics", resources)
}

/// The event name of a Claude Code log record: the `event.name` attribute, else the
/// record's `event_name` field, else a body of the form `claude_code.<name>`. Any other
/// body is never read.
fn event_name(r: &LogRecord) -> Option<String> {
    let attr = r.attributes.iter().find(|kv| kv.key == "event.name").and_then(|kv| {
        match kv.value.as_ref()?.value.as_ref()? {
            any_value::Value::StringValue(s) => Some(clip(s)),
            _ => None,
        }
    });
    attr.or_else(|| (!r.event_name.is_empty()).then(|| clip(&r.event_name))).or_else(|| {
        match r.body.as_ref()?.value.as_ref()? {
            any_value::Value::StringValue(s) if s.starts_with("claude_code.") => Some(clip(s)),
            _ => None,
        }
    })
}

/// The digest of an `ExportLogsServiceRequest`.
pub(crate) fn digest_logs(req: &ExportLogsServiceRequest) -> Value {
    let mut f = Filter::default();
    let mut resources = Vec::new();
    for rl in &req.resource_logs {
        let attributes = f.attrs(rl.resource.as_ref().map(|r| r.attributes.as_slice()).unwrap_or_default());
        let mut records = Vec::new();
        for sl in &rl.scope_logs {
            let scope = scope_name(sl.scope.as_ref());
            for r in &sl.log_records {
                f.records += 1;
                records.push(json!({
                    "scope": scope,
                    "name": event_name(r),
                    "time_unix_nano": r.time_unix_nano,
                    "observed_time_unix_nano": r.observed_time_unix_nano,
                    "attributes": f.attrs(&r.attributes),
                }));
            }
        }
        resources.push(json!({ "attributes": attributes, "records": records }));
    }
    f.finish("logs", resources)
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;
    use opentelemetry_proto::tonic::common::v1::{ArrayValue, KeyValueList};
    use opentelemetry_proto::tonic::logs::v1::{ResourceLogs, ScopeLogs};
    use opentelemetry_proto::tonic::metrics::v1::{ResourceMetrics, ScopeMetrics, Sum};
    use opentelemetry_proto::tonic::resource::v1::Resource;

    fn s(v: &str) -> AnyValue {
        AnyValue { value: Some(any_value::Value::StringValue(v.into())) }
    }

    fn kv(k: &str, v: AnyValue) -> KeyValue {
        KeyValue { key: k.into(), value: Some(v), ..Default::default() }
    }

    #[test]
    fn only_allowlisted_values_survive() {
        let mut f = Filter::default();
        let out = f.attrs(&[
            kv("session.id", s("s-1")),
            kv("organization.id", s("canary-org")),
            kv("user.email", s("canary@example.invalid")),
            kv("host.id", s("canary-guid")),
            kv("os.type", s("windows")),
            kv("custom.key", s("canary-custom")),
            kv("model", AnyValue { value: Some(any_value::Value::KvlistValue(KeyValueList::default())) }),
            kv(
                "managed_settings.sources",
                AnyValue {
                    value: Some(any_value::Value::ArrayValue(ArrayValue { values: vec![s("remote"), s("hkcu")] })),
                },
            ),
            kv("terminal.type", s("Dar\u{1b}[31mdanus")),
        ]);
        assert_eq!(
            out,
            json!({
                "session.id": "s-1",
                "organization.id": PRESENT,
                "managed_settings.sources": ["remote", "hkcu"],
                "terminal.type": "Dar[31mdanus",
            })
        );
        assert_eq!(f.dropped, 5);
        assert!(!out.to_string().contains("canary"));
    }

    #[test]
    fn managed_settings_keep_key_names_only() {
        let mut f = Filter::default();
        let settings = r#"{"env":{"OTEL_EXPORTER_OTLP_ENDPOINT":"canary-endpoint"},"permissions":{"deny":["canary"]}}"#;
        let out = f.attrs(&[kv("managed_settings.settings", s(settings))]);
        assert_eq!(out["managed_settings.keys"], json!(["env", "permissions"]));
        assert_eq!(out["managed_settings.env_keys"], json!(["OTEL_EXPORTER_OTLP_ENDPOINT"]));
        assert!(!out.to_string().contains("canary"));
        let out = f.attrs(&[kv("managed_settings.settings", s("not json canary"))]);
        assert_eq!(out, json!({}));
    }

    #[test]
    fn long_strings_are_clipped() {
        let mut f = Filter::default();
        let out = f.attrs(&[kv("model", s(&"m".repeat(1000)))]);
        assert_eq!(out["model"].as_str().map(str::len), Some(MAX_STRING));
    }

    #[test]
    fn metrics_and_logs_digest_shapes() {
        let req = ExportMetricsServiceRequest {
            resource_metrics: vec![ResourceMetrics {
                resource: Some(Resource {
                    attributes: vec![kv("service.name", s("claude-code")), kv("host.name", s("canary-host"))],
                    ..Default::default()
                }),
                scope_metrics: vec![ScopeMetrics {
                    metrics: vec![Metric {
                        name: "claude_code.token.usage".into(),
                        unit: "tokens".into(),
                        data: Some(metric::Data::Sum(Sum {
                            data_points: vec![NumberDataPoint {
                                attributes: vec![kv("type", s("input"))],
                                value: Some(number_data_point::Value::AsInt(42)),
                                ..Default::default()
                            }],
                            aggregation_temporality: 1,
                            is_monotonic: true,
                        })),
                        ..Default::default()
                    }],
                    ..Default::default()
                }],
                ..Default::default()
            }],
        };
        let d = digest_metrics(&req);
        assert_eq!(d["signal"], "metrics");
        assert_eq!(d["records"], 1);
        assert_eq!(d["dropped_attributes"], 1);
        let m = &d["resources"][0]["metrics"][0];
        assert_eq!(m["name"], "claude_code.token.usage");
        assert_eq!(m["kind"], "sum");
        assert_eq!(m["temporality"], "delta");
        assert_eq!(m["points"][0]["value"], 42);
        assert_eq!(m["points"][0]["attributes"]["type"], "input");
        assert!(!d.to_string().contains("canary"));

        let req = ExportLogsServiceRequest {
            resource_logs: vec![ResourceLogs {
                scope_logs: vec![ScopeLogs {
                    log_records: vec![
                        LogRecord {
                            body: Some(s("claude_code.user_prompt")),
                            attributes: vec![kv("event.name", s("user_prompt")), kv("prompt", s("canary prompt"))],
                            ..Default::default()
                        },
                        LogRecord { body: Some(s("canary free text body")), ..Default::default() },
                        LogRecord { body: Some(s("claude_code.api_error")), ..Default::default() },
                    ],
                    ..Default::default()
                }],
                ..Default::default()
            }],
        };
        let d = digest_logs(&req);
        let records = &d["resources"][0]["records"];
        assert_eq!(records[0]["name"], "user_prompt");
        assert_eq!(records[1]["name"], Value::Null);
        assert_eq!(records[2]["name"], "claude_code.api_error");
        assert_eq!(d["records"], 3);
        assert!(!d.to_string().contains("canary"));
    }
}
