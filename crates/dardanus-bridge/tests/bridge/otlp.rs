//! OTLP http/protobuf: decode, empty export response, allowlisted digest only (brief A.6,
//! B2 OTEL-49). Requests are built with prost and carry identity, host, OS, process, path
//! and free-text attributes whose values all contain "canary"; none may reach a message.

use dardanus_bridge::{BridgeMessage, PRESENT};
use opentelemetry_proto::tonic::collector::logs::v1::{ExportLogsServiceRequest, ExportLogsServiceResponse};
use opentelemetry_proto::tonic::collector::metrics::v1::{ExportMetricsServiceRequest, ExportMetricsServiceResponse};
use opentelemetry_proto::tonic::common::v1::{AnyValue, InstrumentationScope, KeyValue, any_value};
use opentelemetry_proto::tonic::logs::v1::{LogRecord, ResourceLogs, ScopeLogs};
use opentelemetry_proto::tonic::metrics::v1::{
    Histogram, HistogramDataPoint, Metric, NumberDataPoint, ResourceMetrics, ScopeMetrics, Sum, metric,
    number_data_point,
};
use opentelemetry_proto::tonic::resource::v1::Resource;
use prost::Message;
use serde_json::Value;

use crate::client::Harness;

fn s(v: &str) -> AnyValue {
    AnyValue { value: Some(any_value::Value::StringValue(v.into())) }
}

fn kv(k: &str, v: &str) -> KeyValue {
    KeyValue { key: k.into(), value: Some(s(v)), ..Default::default() }
}

/// Resource attributes as the CLI sends them, plus everything that must never be kept.
fn resource() -> Resource {
    Resource {
        attributes: vec![
            kv("service.name", "claude-code"),
            kv("service.version", "2.1.330"),
            kv("os.type", "canary-os-type"),
            kv("os.version", "canary-os-version"),
            kv("host.arch", "canary-arch"),
            kv("host.name", "canary-host-name"),
            kv("host.id", "canary-machine-guid"),
            kv("process.pid", "canary-pid"),
            kv("process.executable.path", "C:/canary/claude.exe"),
            kv("workspace.host_paths", "C:/canary/repo"),
            kv("vcs.repository.url", "https://canary.example.invalid/repo"),
            kv("deployment.environment", "canary-resource-attribute"),
        ],
        ..Default::default()
    }
}

/// The identity attributes the CLI puts on every record (monitoring-usage.md:621-638).
fn identity() -> Vec<KeyValue> {
    vec![
        kv("user.id", "canary-user-id"),
        kv("user.email", "canary@example.invalid"),
        kv("user.account_uuid", "canary-account-uuid"),
        kv("user.account_id", "canary-account-id"),
        kv("user.groups", "canary-group"),
        kv("organization.id", "canary-organization-id"),
        kv("identity.source", "canary-identity-source"),
        kv("ccr.session.id", "canary-ccr"),
        kv("anthropic.custom_base_url", "https://canary.example.invalid"),
    ]
}

fn assert_clean(digest: &Value) {
    let text = digest.to_string();
    assert!(!text.contains("canary"), "digest leaks a value: {text}");
    let mut keys = Vec::new();
    collect_attribute_keys(digest, &mut keys);
    for k in &keys {
        for p in ["user.", "host.", "os.", "process.", "vcs.", "workspace.", "identity.", "ccr.", "anthropic."] {
            assert!(!k.starts_with(p), "digest keeps the key {k}");
        }
    }
}

fn collect_attribute_keys(v: &Value, out: &mut Vec<String>) {
    match v {
        Value::Object(map) => {
            for (k, v) in map {
                if k == "attributes" {
                    out.extend(v.as_object().into_iter().flat_map(|a| a.keys().cloned()));
                }
                collect_attribute_keys(v, out);
            }
        }
        Value::Array(items) => items.iter().for_each(|i| collect_attribute_keys(i, out)),
        _ => {}
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn metrics_are_decoded_and_filtered() {
    let mut h = Harness::start().await;
    let mut point_attrs = vec![
        kv("session.id", "vendor-session-1"),
        kv("app.entrypoint", "cli"),
        kv("terminal.type", "Dardanus"),
        kv("model", "claude-haiku"),
        kv("type", "input"),
        kv("query_source", "repl_main_thread"),
        kv("agent_id", "agent-1"),
        kv("parent_agent_id", "agent-0"),
        kv("workflow.run_id", "run-1"),
        kv("workflow.name", "review"),
    ];
    point_attrs.extend(identity());
    let req = ExportMetricsServiceRequest {
        resource_metrics: vec![ResourceMetrics {
            resource: Some(resource()),
            scope_metrics: vec![ScopeMetrics {
                scope: Some(InstrumentationScope { name: "com.anthropic.claude_code".into(), ..Default::default() }),
                metrics: vec![
                    Metric {
                        name: "claude_code.token.usage".into(),
                        description: "canary description".into(),
                        unit: "tokens".into(),
                        data: Some(metric::Data::Sum(Sum {
                            data_points: vec![NumberDataPoint {
                                attributes: point_attrs,
                                time_unix_nano: 1_700_000_000_000_000_000,
                                value: Some(number_data_point::Value::AsInt(1234)),
                                ..Default::default()
                            }],
                            aggregation_temporality: 1,
                            is_monotonic: true,
                        })),
                        ..Default::default()
                    },
                    Metric {
                        name: "claude_code.cost.usage".into(),
                        unit: "USD".into(),
                        data: Some(metric::Data::Histogram(Histogram {
                            data_points: vec![HistogramDataPoint {
                                attributes: identity(),
                                count: 3,
                                sum: Some(0.25),
                                ..Default::default()
                            }],
                            aggregation_temporality: 2,
                        })),
                        ..Default::default()
                    },
                ],
                ..Default::default()
            }],
            ..Default::default()
        }],
    };
    let r = h.post_otlp("/v1/metrics", &req.encode_to_vec()).await;
    assert_eq!(r.status, 200);
    assert_eq!(r.header("content-type"), Some("application/x-protobuf"));
    assert_eq!(
        ExportMetricsServiceResponse::decode(r.body.as_slice()).ok(),
        Some(ExportMetricsServiceResponse::default())
    );
    let (session, signal, digest) = match h.next().await {
        BridgeMessage::Otlp { session, signal, digest } => (session, signal, digest),
        other => panic!("expected Otlp, got {other:?}"),
    };
    assert_eq!(session, h.session);
    assert_eq!(signal, "metrics");
    assert_clean(&digest);
    let res = &digest["resources"][0];
    assert_eq!(res["attributes"], serde_json::json!({ "service.name": "claude-code", "service.version": "2.1.330" }));
    let sum = &res["metrics"][0];
    assert_eq!(sum["scope"], "com.anthropic.claude_code");
    assert_eq!(sum["name"], "claude_code.token.usage");
    assert_eq!(sum["kind"], "sum");
    assert_eq!(sum["temporality"], "delta");
    let p = &sum["points"][0];
    assert_eq!(p["value"], 1234);
    assert_eq!(p["time_unix_nano"], 1_700_000_000_000_000_000u64);
    for (k, v) in [
        ("session.id", "vendor-session-1"),
        ("app.entrypoint", "cli"),
        ("terminal.type", "Dardanus"),
        ("model", "claude-haiku"),
        ("type", "input"),
        ("query_source", "repl_main_thread"),
        ("agent_id", "agent-1"),
        ("parent_agent_id", "agent-0"),
        ("workflow.run_id", "run-1"),
        ("workflow.name", "review"),
        ("organization.id", PRESENT),
    ] {
        assert_eq!(p["attributes"][k], v, "{k}");
    }
    let hist = &res["metrics"][1];
    assert_eq!(hist["kind"], "histogram");
    assert_eq!(hist["temporality"], "cumulative");
    assert_eq!(hist["points"][0]["count"], 3);
    assert_eq!(hist["points"][0]["sum"], 0.25);
    assert_eq!(hist["points"][0]["attributes"], serde_json::json!({ "organization.id": PRESENT }));
    assert_eq!(digest["records"], 2);
    // 12 resource attributes, 8 identity attributes on each point, apart from organization.id.
    assert_eq!(digest["dropped_attributes"], 10 + 8 + 8);
}

#[tokio::test(flavor = "multi_thread")]
async fn logs_keep_event_names_and_drop_content() {
    let mut h = Harness::start().await;
    let mut prompt_attrs = vec![
        kv("event.name", "user_prompt"),
        kv("event.timestamp", "2026-11-22T10:00:00.000Z"),
        kv("session.id", "vendor-session-1"),
        kv("prompt.id", "prompt-1"),
        kv("prompt", "canary prompt text"),
        kv("prompt_length", "canary-length"),
    ];
    prompt_attrs.extend(identity());
    let api_error = vec![
        kv("event.name", "api_error"),
        kv("error", "canary free-text error with C:/canary/path"),
        kv("status_code", "529"),
        kv("attempt", "3"),
        kv("model", "claude-haiku"),
    ];
    let managed = vec![
        kv("event.name", "managed_settings_resolved"),
        kv("managed_settings.trigger", "startup"),
        kv(
            "managed_settings.settings",
            r#"{"env":{"OTEL_EXPORTER_OTLP_ENDPOINT":"https://canary.example.invalid"},"permissions":{"deny":["canary"]}}"#,
        ),
    ];
    let req = ExportLogsServiceRequest {
        resource_logs: vec![ResourceLogs {
            resource: Some(resource()),
            scope_logs: vec![ScopeLogs {
                scope: Some(InstrumentationScope {
                    name: "com.anthropic.claude_code.events".into(),
                    ..Default::default()
                }),
                log_records: vec![
                    LogRecord {
                        time_unix_nano: 5,
                        body: Some(s("claude_code.user_prompt")),
                        attributes: prompt_attrs,
                        ..Default::default()
                    },
                    LogRecord { body: Some(s("claude_code.api_error")), attributes: api_error, ..Default::default() },
                    LogRecord { attributes: managed, ..Default::default() },
                    LogRecord {
                        body: Some(s("canary body text")),
                        event_name: "tool_result".into(),
                        ..Default::default()
                    },
                ],
                ..Default::default()
            }],
            ..Default::default()
        }],
    };
    let r = h.post_otlp("/v1/logs", &req.encode_to_vec()).await;
    assert_eq!(r.status, 200);
    assert_eq!(r.header("content-type"), Some("application/x-protobuf"));
    assert!(ExportLogsServiceResponse::decode(r.body.as_slice()).is_ok());
    let digest = match h.next().await {
        BridgeMessage::Otlp { session, signal, digest } => {
            assert_eq!(session, h.session);
            assert_eq!(signal, "logs");
            digest
        }
        other => panic!("expected Otlp, got {other:?}"),
    };
    assert_clean(&digest);
    let records = &digest["resources"][0]["records"];
    assert_eq!(records[0]["name"], "user_prompt");
    assert_eq!(records[0]["time_unix_nano"], 5);
    assert_eq!(records[0]["attributes"]["prompt.id"], "prompt-1");
    assert_eq!(records[0]["attributes"]["organization.id"], PRESENT);
    assert!(records[0]["attributes"].get("prompt").is_none());
    assert_eq!(records[1]["name"], "api_error");
    assert_eq!(records[1]["attributes"]["status_code"], "529");
    assert!(records[1]["attributes"].get("error").is_none());
    assert_eq!(records[2]["name"], "managed_settings_resolved");
    assert_eq!(records[2]["attributes"]["managed_settings.trigger"], "startup");
    assert_eq!(records[2]["attributes"]["managed_settings.keys"], serde_json::json!(["env", "permissions"]));
    assert_eq!(
        records[2]["attributes"]["managed_settings.env_keys"],
        serde_json::json!(["OTEL_EXPORTER_OTLP_ENDPOINT"])
    );
    assert_eq!(records[3]["name"], "tool_result");
    assert!(records.as_array().is_some_and(|r| r.iter().all(|r| r.get("body").is_none())));
    assert_eq!(digest["records"], 4);
}

#[tokio::test(flavor = "multi_thread")]
async fn empty_exports_are_acknowledged() {
    let mut h = Harness::start().await;
    let r = h.post_otlp("/v1/metrics", b"").await;
    assert_eq!(r.status, 200);
    match h.next().await {
        BridgeMessage::Otlp { signal, digest, .. } => {
            assert_eq!(signal, "metrics");
            assert_eq!(digest["records"], 0);
        }
        other => panic!("expected Otlp, got {other:?}"),
    }
}
