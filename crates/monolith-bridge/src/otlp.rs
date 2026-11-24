//! OTLP/HTTP protobuf digests (brief A.6, B2 OTEL-49, ADR 0003 T11).
//!
//! Export requests are read straight off the protobuf wire format and reduced to a JSON
//! digest; nothing else of them is kept. Decoding is bounded by construction:
//!
//! - nothing is materialized except what the digest keeps: attribute lists are filtered
//!   one key-value at a time, values of dropped keys are skipped unread, arrays stop after
//!   [`MAX_ARRAY`] items, and scope attributes, exemplars, bucket counts, descriptions and
//!   metadata are never read;
//! - every resource, scope, metric, data point and log record is an item, and at most
//!   [`OTLP_MAX_ITEMS`] items per export enter the digest; the rest are walked only to be
//!   counted in `dropped_items`;
//! - the body cap (`BridgeConfig::max_otlp_body`, 2 MiB) bounds the walk itself.
//!
//! So the digest stays within a small multiple of the request size, and an export of
//! empty records costs at most `OTLP_MAX_ITEMS` small JSON objects. Malformed wire data in
//! anything read (a truncated varint or length, a wrong wire type for a known field,
//! invalid UTF-8 in a string read, groups) makes the request a 400; item bodies past the
//! cap are skipped by length and not validated. A field repeated where protobuf would
//! merge or replace keeps its last occurrence (strings, the metric data kind, an
//! attribute's value), except attribute lists, which accumulate.
//!
//! The allowlist:
//!
//! - attributes whose key is in [`KEEP`] keep their value (strings clipped to
//!   [`MAX_STRING`] characters, control characters removed, arrays of scalars kept up to
//!   [`MAX_ARRAY`] items; bytes, key-value lists and non-scalar array items are dropped).
//!   A key that repeats keeps its first usable value; the repeats are dropped and counted;
//! - `event.name` is kept only when it is an event name (see [`is_event_name`]);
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
//! Digest format (`signal` is `"metrics"` or `"logs"`):
//!
//! ```text
//! { "signal", "records": <points or log records kept>, "dropped_items", "dropped_attributes",
//!   "resources": [ { "attributes": {..}, "scopes": [ { "name": <scope name>,
//!       "metrics": [ { "name", "unit", "kind": "sum" | "gauge" | "histogram"
//!                      | "exponential_histogram" | "summary" | "none",
//!                      "temporality"? ("delta" | "cumulative" | "unspecified"),
//!                      "monotonic"? (sums), "points": [ { "attributes", "time_unix_nano",
//!                      "value" (sum, gauge) | "count", "sum", "min"?, "max"? } ] } ]
//!     | "records": [ { "name", "time_unix_nano", "observed_time_unix_nano",
//!                      "attributes" } ] } ] } ] }
//! ```
//!
//! Metric names, units, scope names and numeric point values are kept; log records keep
//! their event name and timestamps but never their body.

use serde_json::{Map, Value, json};

/// The value that stands for an attribute reported as present only.
pub const PRESENT: &str = "<present>";

/// Most resources, scopes, metrics, data points and log records (together) that one
/// export contributes to its digest.
pub const OTLP_MAX_ITEMS: usize = 10_000;

/// Longest string value kept, in characters.
pub(crate) const MAX_STRING: usize = 256;
/// Most items kept from an array value or a key-name list.
pub(crate) const MAX_ARRAY: usize = 64;
/// Most key names collected from managed settings before sorting and clipping.
const MAX_KEY_SCAN: usize = 1024;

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
const MANAGED_KEYS: &str = "managed_settings.keys";
const MANAGED_ENV_KEYS: &str = "managed_settings.env_keys";

const EVENT_PREFIX: &str = "claude_code.";
const EVENT_NAME: &str = "event.name";

/// The request is not a protobuf message of the expected shape.
#[derive(Debug, PartialEq, Eq)]
pub(crate) struct Malformed;

type Parsed<T> = Result<T, Malformed>;

/// True for an OTLP event name: `^(claude_code\.)?[a-z0-9_.]{1,64}$`.
pub(crate) fn is_event_name(s: &str) -> bool {
    is_bare_event_name(s) || s.strip_prefix(EVENT_PREFIX).is_some_and(is_bare_event_name)
}

fn is_bare_event_name(s: &str) -> bool {
    (1..=64).contains(&s.len())
        && s.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_' || b == b'.')
}

// ---------------------------------------------------------------------------------------
// The protobuf wire format (https://protobuf.dev/programming-guides/encoding/).

/// One field value as it appears on the wire.
#[derive(Clone, Copy, Debug)]
enum Wire<'a> {
    Varint(u64),
    Fixed64(u64),
    Len(&'a [u8]),
    Fixed32,
}

fn varint(buf: &mut &[u8]) -> Parsed<u64> {
    let mut value = 0u64;
    for i in 0..10 {
        let (&b, rest) = buf.split_first().ok_or(Malformed)?;
        *buf = rest;
        if i == 9 && b > 1 {
            return Err(Malformed);
        }
        value |= u64::from(b & 0x7f) << (7 * i);
        if b < 0x80 {
            return Ok(value);
        }
    }
    Err(Malformed)
}

fn take<'a>(buf: &mut &'a [u8], n: usize) -> Parsed<&'a [u8]> {
    if buf.len() < n {
        return Err(Malformed);
    }
    let (head, rest) = buf.split_at(n);
    *buf = rest;
    Ok(head)
}

/// The fields of one message, in wire order. Stops at the first malformed field.
struct Fields<'a> {
    buf: &'a [u8],
}

fn fields(buf: &[u8]) -> Fields<'_> {
    Fields { buf }
}

impl<'a> Fields<'a> {
    fn field(&mut self) -> Parsed<(u32, Wire<'a>)> {
        let key = varint(&mut self.buf)?;
        let number = u32::try_from(key >> 3).map_err(|_| Malformed)?;
        if number == 0 {
            return Err(Malformed);
        }
        let wire = match key & 7 {
            0 => Wire::Varint(varint(&mut self.buf)?),
            1 => {
                let b = take(&mut self.buf, 8)?;
                Wire::Fixed64(u64::from_le_bytes(b.try_into().map_err(|_| Malformed)?))
            }
            2 => {
                let n = usize::try_from(varint(&mut self.buf)?).map_err(|_| Malformed)?;
                Wire::Len(take(&mut self.buf, n)?)
            }
            5 => {
                take(&mut self.buf, 4)?;
                Wire::Fixed32
            }
            // Groups (3, 4) are not used by OTLP.
            _ => return Err(Malformed),
        };
        Ok((number, wire))
    }
}

impl<'a> Iterator for Fields<'a> {
    type Item = Parsed<(u32, Wire<'a>)>;

    fn next(&mut self) -> Option<Self::Item> {
        if self.buf.is_empty() {
            return None;
        }
        let field = self.field();
        if field.is_err() {
            self.buf = &[];
        }
        Some(field)
    }
}

fn len_of(w: Wire<'_>) -> Parsed<&[u8]> {
    match w {
        Wire::Len(b) => Ok(b),
        _ => Err(Malformed),
    }
}

fn str_of(w: Wire<'_>) -> Parsed<&str> {
    std::str::from_utf8(len_of(w)?).map_err(|_| Malformed)
}

fn varint_of(w: Wire<'_>) -> Parsed<u64> {
    match w {
        Wire::Varint(v) => Ok(v),
        _ => Err(Malformed),
    }
}

fn fixed64_of(w: Wire<'_>) -> Parsed<u64> {
    match w {
        Wire::Fixed64(v) => Ok(v),
        _ => Err(Malformed),
    }
}

fn double_of(w: Wire<'_>) -> Parsed<f64> {
    fixed64_of(w).map(f64::from_bits)
}

/// An `AnyValue`, decoded one level deep.
enum Any<'a> {
    Str(&'a str),
    Bool(bool),
    Int(i64),
    Double(f64),
    /// `ArrayValue` (repeated AnyValue values = 1), undecoded.
    Array(&'a [u8]),
    /// `KeyValueList` (repeated KeyValue values = 1), undecoded.
    Kvlist(&'a [u8]),
    /// Bytes or a profiling string-table index: never kept.
    Other,
}

/// `AnyValue`: string 1, bool 2, int64 3, double 4, array 5, kvlist 6, bytes 7,
/// strindex 8. `None` when empty; the last value field wins (a oneof).
fn any(buf: &[u8]) -> Parsed<Option<Any<'_>>> {
    let mut value = None;
    for f in fields(buf) {
        value = Some(match f? {
            (1, w) => Any::Str(str_of(w)?),
            (2, w) => Any::Bool(varint_of(w)? != 0),
            // int64: two's complement in a varint.
            (3, w) => Any::Int(varint_of(w)? as i64),
            (4, w) => Any::Double(double_of(w)?),
            (5, w) => Any::Array(len_of(w)?),
            (6, w) => Any::Kvlist(len_of(w)?),
            (7, w) => {
                len_of(w)?;
                Any::Other
            }
            (8, w) => {
                varint_of(w)?;
                Any::Other
            }
            _ => continue,
        });
    }
    Ok(value)
}

/// `KeyValue`: key 1, value 2 (undecoded). The last occurrence of each wins.
fn key_value(buf: &[u8]) -> Parsed<(&str, Option<&[u8]>)> {
    let mut key = "";
    let mut value = None;
    for f in fields(buf) {
        match f? {
            (1, w) => key = str_of(w)?,
            (2, w) => value = Some(len_of(w)?),
            _ => {}
        }
    }
    Ok((key, value))
}

// ---------------------------------------------------------------------------------------
// Values.

fn clip(s: &str) -> String {
    s.chars().filter(|c| !c.is_control()).take(MAX_STRING).collect()
}

fn leaf(v: Any<'_>) -> Option<Value> {
    match v {
        Any::Str(s) => Some(Value::String(clip(s))),
        Any::Bool(b) => Some(Value::Bool(b)),
        Any::Int(i) => Some(json!(i)),
        Any::Double(d) => Some(json!(d)),
        Any::Array(_) | Any::Kvlist(_) | Any::Other => None,
    }
}

/// A kept value: a scalar, or an array of up to `MAX_ARRAY` scalars (other items are left
/// out). Key-value lists and bytes are dropped.
fn kept_value(value: Option<&[u8]>) -> Parsed<Option<Value>> {
    let Some(buf) = value else {
        return Ok(None);
    };
    Ok(match any(buf)? {
        Some(Any::Array(items)) => {
            let mut out = Vec::new();
            for f in fields(items) {
                if out.len() >= MAX_ARRAY {
                    break;
                }
                if let (1, w) = f? {
                    out.extend(any(len_of(w)?)?.and_then(leaf));
                }
            }
            Some(Value::Array(out))
        }
        Some(other) => leaf(other),
        None => None,
    })
}

fn key_names(mut names: Vec<String>) -> Value {
    names.sort();
    names.dedup();
    names.truncate(MAX_ARRAY);
    Value::Array(names.into_iter().map(Value::String).collect())
}

/// Top-level key names and `env` key names of the resolved managed settings, from a JSON
/// string or a key-value list. Values are never read past their keys.
fn managed_keys(value: Option<&[u8]>) -> Parsed<Option<(Value, Value)>> {
    let Some(buf) = value else {
        return Ok(None);
    };
    match any(buf)? {
        Some(Any::Str(s)) => {
            let Ok(Value::Object(obj)) = serde_json::from_str::<Value>(s) else {
                return Ok(None);
            };
            let env = obj.get("env").and_then(Value::as_object);
            let keys = obj.keys().take(MAX_KEY_SCAN).map(|k| clip(k)).collect();
            let env_keys = env.into_iter().flat_map(|e| e.keys()).take(MAX_KEY_SCAN).map(|k| clip(k)).collect();
            Ok(Some((key_names(keys), key_names(env_keys))))
        }
        Some(Any::Kvlist(list)) => {
            let mut keys = Vec::new();
            let mut env_keys = Vec::new();
            for f in fields(list) {
                let (1, w) = f? else { continue };
                let (key, value) = key_value(len_of(w)?)?;
                if keys.len() < MAX_KEY_SCAN {
                    keys.push(clip(key));
                }
                if key != "env" {
                    continue;
                }
                if let Some(Any::Kvlist(env)) = value.map(any).transpose()?.flatten() {
                    for f in fields(env) {
                        let (1, w) = f? else { continue };
                        if env_keys.len() < MAX_KEY_SCAN {
                            env_keys.push(clip(key_value(len_of(w)?)?.0));
                        }
                    }
                }
            }
            Ok(Some((key_names(keys), key_names(env_keys))))
        }
        _ => Ok(None),
    }
}

// ---------------------------------------------------------------------------------------
// The digest.

#[derive(Default)]
struct Digest {
    items: usize,
    dropped_items: u64,
    dropped_attributes: u64,
    records: u64,
}

impl Digest {
    /// Takes one more item into the digest, or counts it as dropped past the cap. Once the
    /// cap is reached nothing else is admitted, so everything nested in a dropped item is
    /// dropped too.
    fn admit(&mut self) -> bool {
        if self.items < OTLP_MAX_ITEMS {
            self.items += 1;
            true
        } else {
            self.dropped_items += 1;
            false
        }
    }

    fn drop_attribute(&mut self) {
        self.dropped_attributes += 1;
    }

    /// Filters one encoded `KeyValue` into `out`.
    fn attribute(&mut self, out: &mut Map<String, Value>, kv: &[u8]) -> Parsed<()> {
        let (key, value) = key_value(kv)?;
        let seen = if key == MANAGED_SETTINGS { out.contains_key(MANAGED_KEYS) } else { out.contains_key(key) };
        if seen {
            self.drop_attribute();
        } else if key == EVENT_NAME {
            // Checked on the raw value: clipping must not turn free text into a name.
            match value.map(any).transpose()?.flatten() {
                Some(Any::Str(raw)) if is_event_name(raw) => {
                    out.insert(key.to_string(), Value::String(raw.to_string()));
                }
                _ => self.drop_attribute(),
            }
        } else if KEEP.contains(&key) {
            match kept_value(value)? {
                Some(v) => {
                    out.insert(key.to_string(), v);
                }
                None => self.drop_attribute(),
            }
        } else if PRESENCE_ONLY.contains(&key) {
            out.insert(key.to_string(), Value::String(PRESENT.into()));
        } else if key == MANAGED_SETTINGS {
            match managed_keys(value)? {
                Some((keys, env_keys)) => {
                    out.insert(MANAGED_KEYS.into(), keys);
                    out.insert(MANAGED_ENV_KEYS.into(), env_keys);
                }
                None => self.drop_attribute(),
            }
        } else {
            self.drop_attribute();
        }
        Ok(())
    }

    /// Filters every `KeyValue` in field `number` of `buf` into `out`.
    fn attributes_into(&mut self, out: &mut Map<String, Value>, buf: &[u8], number: u32) -> Parsed<()> {
        for f in fields(buf) {
            let (n, w) = f?;
            if n == number {
                self.attribute(out, len_of(w)?)?;
            }
        }
        Ok(())
    }

    fn finish(self, signal: &str, resources: Vec<Value>) -> (Value, usize) {
        let digest = json!({
            "signal": signal,
            "resources": resources,
            "records": self.records,
            "dropped_items": self.dropped_items,
            "dropped_attributes": self.dropped_attributes,
        });
        (digest, self.items)
    }
}

/// `InstrumentationScope`: name 1 (version, attributes and counts are never read).
fn scope_name(buf: &[u8]) -> Parsed<String> {
    let mut name = "";
    for f in fields(buf) {
        if let (1, w) = f? {
            name = str_of(w)?;
        }
    }
    Ok(clip(name))
}

/// `ResourceMetrics` / `ResourceLogs`: resource 1 (`Resource`: attributes 1), scopes 2.
fn resource(
    d: &mut Digest,
    buf: &[u8],
    scope: fn(&mut Digest, &[u8]) -> Parsed<Option<Value>>,
) -> Parsed<Option<Value>> {
    let keep = d.admit();
    let mut attributes = Map::new();
    let mut scopes = Vec::new();
    for f in fields(buf) {
        match f? {
            (1, w) => {
                let r = len_of(w)?;
                if keep {
                    d.attributes_into(&mut attributes, r, 1)?;
                }
            }
            (2, w) => scopes.extend(scope(d, len_of(w)?)?),
            _ => {}
        }
    }
    Ok(keep.then(|| json!({ "attributes": attributes, "scopes": scopes })))
}

/// `ScopeMetrics` / `ScopeLogs`: scope 1, items 2 (metrics or log records).
fn scope(
    d: &mut Digest,
    buf: &[u8],
    label: &str,
    item: fn(&mut Digest, &[u8]) -> Parsed<Option<Value>>,
) -> Parsed<Option<Value>> {
    let keep = d.admit();
    let mut name = String::new();
    let mut items = Vec::new();
    for f in fields(buf) {
        match f? {
            (1, w) => {
                let s = len_of(w)?;
                if keep {
                    name = scope_name(s)?;
                }
            }
            (2, w) => items.extend(item(d, len_of(w)?)?),
            _ => {}
        }
    }
    let mut out = Map::new();
    out.insert("name".into(), Value::String(name));
    out.insert(label.into(), Value::Array(items));
    Ok(keep.then_some(Value::Object(out)))
}

/// The digest of an encoded `ExportMetricsServiceRequest`, and the number of items in it.
pub(crate) fn digest_metrics(body: &[u8]) -> Parsed<(Value, usize)> {
    let mut d = Digest::default();
    let mut resources = Vec::new();
    for f in fields(body) {
        if let (1, w) = f? {
            resources.extend(resource(&mut d, len_of(w)?, |d, b| scope(d, b, "metrics", metric))?);
        }
    }
    Ok(d.finish("metrics", resources))
}

/// The digest of an encoded `ExportLogsServiceRequest`, and the number of items in it.
pub(crate) fn digest_logs(body: &[u8]) -> Parsed<(Value, usize)> {
    let mut d = Digest::default();
    let mut resources = Vec::new();
    for f in fields(body) {
        if let (1, w) = f? {
            resources.extend(resource(&mut d, len_of(w)?, |d, b| scope(d, b, "records", log_record))?);
        }
    }
    Ok(d.finish("logs", resources))
}

// ---------------------------------------------------------------------------------------
// Metrics.

fn temporality(t: u64) -> &'static str {
    match t {
        1 => "delta",
        2 => "cumulative",
        _ => "unspecified",
    }
}

/// A point decoder: field numbers of one data point type.
struct PointShape {
    attributes: u32,
    /// Fields read as `fixed64` / `double` values: (field, json key, kind).
    scalars: &'static [(u32, &'static str, Scalar)],
}

#[derive(Clone, Copy)]
enum Scalar {
    /// fixed64
    U64,
    /// double, `null` when absent
    OptionalF64,
    /// double, 0 when absent
    F64,
    /// sfixed64 or double into one `value` key (the NumberDataPoint oneof)
    IntValue,
    DoubleValue,
}

const NUMBER_POINT: PointShape = PointShape {
    attributes: 7,
    scalars: &[(3, "time_unix_nano", Scalar::U64), (4, "value", Scalar::DoubleValue), (6, "value", Scalar::IntValue)],
};
const HISTOGRAM_POINT: PointShape = PointShape {
    attributes: 9,
    scalars: &[
        (3, "time_unix_nano", Scalar::U64),
        (4, "count", Scalar::U64),
        (5, "sum", Scalar::OptionalF64),
        (11, "min", Scalar::OptionalF64),
        (12, "max", Scalar::OptionalF64),
    ],
};
const EXPONENTIAL_POINT: PointShape = PointShape {
    attributes: 1,
    scalars: &[
        (3, "time_unix_nano", Scalar::U64),
        (4, "count", Scalar::U64),
        (5, "sum", Scalar::OptionalF64),
        (12, "min", Scalar::OptionalF64),
        (13, "max", Scalar::OptionalF64),
    ],
};
const SUMMARY_POINT: PointShape = PointShape {
    attributes: 7,
    scalars: &[(3, "time_unix_nano", Scalar::U64), (4, "count", Scalar::U64), (5, "sum", Scalar::F64)],
};

fn point(d: &mut Digest, buf: &[u8], shape: &PointShape) -> Parsed<Value> {
    let mut out = Map::new();
    let mut attributes = Map::new();
    for (_, key, kind) in shape.scalars {
        let default = match kind {
            Scalar::U64 => json!(0),
            Scalar::F64 => json!(0.0),
            Scalar::OptionalF64 | Scalar::IntValue | Scalar::DoubleValue => Value::Null,
        };
        out.insert((*key).to_string(), default);
    }
    for f in fields(buf) {
        let (n, w) = f?;
        if n == shape.attributes {
            d.attribute(&mut attributes, len_of(w)?)?;
            continue;
        }
        let Some((_, key, kind)) = shape.scalars.iter().find(|(number, ..)| *number == n) else {
            continue;
        };
        let raw = fixed64_of(w)?;
        let v = match kind {
            Scalar::U64 => json!(raw),
            Scalar::IntValue => json!(raw as i64),
            Scalar::F64 | Scalar::OptionalF64 | Scalar::DoubleValue => json!(f64::from_bits(raw)),
        };
        out.insert((*key).to_string(), v);
    }
    out.insert("attributes".into(), Value::Object(attributes));
    Ok(Value::Object(out))
}

/// The data of one metric (`Gauge`, `Sum`, `Histogram`, `ExponentialHistogram`,
/// `Summary`): points 1, aggregation temporality 2 (not for gauges and summaries),
/// monotonic 3 (sums only).
fn metric_data(d: &mut Digest, out: &mut Map<String, Value>, buf: &[u8], number: u32) -> Parsed<&'static str> {
    let (kind, shape, has_temporality) = match number {
        5 => ("gauge", &NUMBER_POINT, false),
        7 => ("sum", &NUMBER_POINT, true),
        9 => ("histogram", &HISTOGRAM_POINT, true),
        10 => ("exponential_histogram", &EXPONENTIAL_POINT, true),
        _ => ("summary", &SUMMARY_POINT, false),
    };
    let mut points = Vec::new();
    let mut temporality_value = 0;
    let mut monotonic = false;
    for f in fields(buf) {
        match f? {
            (1, w) => {
                let p = len_of(w)?;
                if d.admit() {
                    points.push(point(d, p, shape)?);
                    d.records += 1;
                }
            }
            (2, w) if has_temporality => temporality_value = varint_of(w)?,
            (3, w) if number == 7 => monotonic = varint_of(w)? != 0,
            _ => {}
        }
    }
    if has_temporality {
        out.insert("temporality".into(), json!(temporality(temporality_value)));
    }
    if number == 7 {
        out.insert("monotonic".into(), json!(monotonic));
    }
    out.insert("points".into(), Value::Array(points));
    Ok(kind)
}

/// `Metric`: name 1, unit 3, data 5 | 7 | 9 | 10 | 11 (a oneof; description 2 and
/// metadata 12 are never read).
fn metric(d: &mut Digest, buf: &[u8]) -> Parsed<Option<Value>> {
    let keep = d.admit();
    let mut name = "";
    let mut unit = "";
    let mut data = None;
    for f in fields(buf) {
        match f? {
            (1, w) => name = str_of(w)?,
            (3, w) => unit = str_of(w)?,
            (n @ (5 | 7 | 9 | 10 | 11), w) => data = Some((n, len_of(w)?)),
            _ => {}
        }
    }
    let mut out = Map::new();
    out.insert("name".into(), Value::String(clip(name)));
    out.insert("unit".into(), Value::String(clip(unit)));
    let kind = match data {
        Some((n, b)) => metric_data(d, &mut out, b, n)?,
        None => {
            out.insert("points".into(), Value::Array(Vec::new()));
            "none"
        }
    };
    out.insert("kind".into(), json!(kind));
    Ok(keep.then_some(Value::Object(out)))
}

// ---------------------------------------------------------------------------------------
// Logs.

/// The event name of a Claude Code log record: the `event.name` attribute, else the
/// record's `event_name` field, else a body of the form `claude_code.<name>`; each only
/// when it passes [`is_event_name`]. Any other body is never read.
fn record_name(attributes: &Map<String, Value>, field: Option<&str>, body: Option<&[u8]>) -> Parsed<Value> {
    if let Some(name) = attributes.get(EVENT_NAME) {
        // Kept only when valid (Digest::attribute).
        return Ok(name.clone());
    }
    if let Some(name) = field.filter(|f| is_event_name(f)) {
        return Ok(Value::String(name.to_string()));
    }
    if let Some(Some(Any::Str(s))) = body.map(any).transpose()?
        && s.strip_prefix(EVENT_PREFIX).is_some_and(is_bare_event_name)
    {
        return Ok(Value::String(s.to_string()));
    }
    Ok(Value::Null)
}

/// `LogRecord`: time 1, observed time 11, body 5, attributes 6, event name 12 (severity,
/// flags, trace and span ids are never read).
fn log_record(d: &mut Digest, buf: &[u8]) -> Parsed<Option<Value>> {
    if !d.admit() {
        return Ok(None);
    }
    d.records += 1;
    let mut time = 0;
    let mut observed = 0;
    let mut event_name = None;
    let mut body = None;
    let mut attributes = Map::new();
    for f in fields(buf) {
        match f? {
            (1, w) => time = fixed64_of(w)?,
            (11, w) => observed = fixed64_of(w)?,
            (5, w) => body = Some(len_of(w)?),
            (6, w) => d.attribute(&mut attributes, len_of(w)?)?,
            (12, w) => event_name = Some(str_of(w)?),
            _ => {}
        }
    }
    let name = record_name(&attributes, event_name, body)?;
    Ok(Some(json!({
        "name": name,
        "time_unix_nano": time,
        "observed_time_unix_nano": observed,
        "attributes": attributes,
    })))
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;
    use opentelemetry_proto::tonic::collector::logs::v1::ExportLogsServiceRequest;
    use opentelemetry_proto::tonic::collector::metrics::v1::ExportMetricsServiceRequest;
    use opentelemetry_proto::tonic::common::v1::{AnyValue, ArrayValue, KeyValue, KeyValueList, any_value};
    use opentelemetry_proto::tonic::logs::v1::{LogRecord, ResourceLogs, ScopeLogs};
    use opentelemetry_proto::tonic::metrics::v1::{
        Metric, NumberDataPoint, ResourceMetrics, ScopeMetrics, Sum, metric, number_data_point,
    };
    use opentelemetry_proto::tonic::resource::v1::Resource;
    use prost::Message;

    fn s(v: &str) -> AnyValue {
        AnyValue { value: Some(any_value::Value::StringValue(v.into())) }
    }

    fn kv(k: &str, v: AnyValue) -> KeyValue {
        KeyValue { key: k.into(), value: Some(v), ..Default::default() }
    }

    /// Filters an attribute list the way the digest does, through the wire format.
    fn filter(f: &mut Digest, list: Vec<KeyValue>) -> Value {
        let resource = Resource { attributes: list, ..Default::default() }.encode_to_vec();
        let mut out = Map::new();
        f.attributes_into(&mut out, &resource, 1).unwrap();
        Value::Object(out)
    }

    #[test]
    fn varints_and_fields() {
        assert_eq!(varint(&mut &[0x96, 0x01][..]), Ok(150));
        assert_eq!(varint(&mut &[0xff; 9][..]), Err(Malformed));
        assert_eq!(varint(&mut &[0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x02][..]), Err(Malformed));
        assert_eq!(varint(&mut &[0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x01][..]), Ok(u64::MAX));
        // Field 0, a group, a length past the end, a truncated fixed64.
        for bad in [&[0x00, 0x00][..], &[0x0b][..], &[0x0a, 0x05, 0x01][..], &[0x09, 0x01, 0x02][..]] {
            assert!(fields(bad).any(|f| f.is_err()), "{bad:?}");
        }
        assert!(digest_logs(&[0xff, 0xff, 0xff, 0xff]).is_err());
        // A known field with the wrong wire type.
        assert!(digest_logs(&[0x08, 0x01]).is_err());
        assert_eq!(digest_logs(&[]).unwrap().0["records"], 0);
    }

    #[test]
    fn only_allowlisted_values_survive() {
        let mut f = Digest::default();
        let out = filter(
            &mut f,
            vec![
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
            ],
        );
        assert_eq!(
            out,
            json!({
                "session.id": "s-1",
                "organization.id": PRESENT,
                "managed_settings.sources": ["remote", "hkcu"],
                "terminal.type": "Dar[31mdanus",
            })
        );
        assert_eq!(f.dropped_attributes, 5);
        assert!(!out.to_string().contains("canary"));
    }

    #[test]
    fn bytes_lists_nested_arrays_and_repeats_under_kept_keys_are_dropped() {
        let mut f = Digest::default();
        let bytes = AnyValue { value: Some(any_value::Value::BytesValue(b"canary-bytes".to_vec())) };
        let kvlist = AnyValue {
            value: Some(any_value::Value::KvlistValue(KeyValueList { values: vec![kv("canary", s("canary-kv"))] })),
        };
        let mixed = AnyValue {
            value: Some(any_value::Value::ArrayValue(ArrayValue {
                values: vec![
                    s("kept"),
                    bytes.clone(),
                    kvlist.clone(),
                    AnyValue {
                        value: Some(any_value::Value::ArrayValue(ArrayValue { values: vec![s("canary-nested")] })),
                    },
                    AnyValue { value: Some(any_value::Value::IntValue(7)) },
                ],
            })),
        };
        let long = AnyValue {
            value: Some(any_value::Value::ArrayValue(ArrayValue {
                values: (0..1000).map(|i| AnyValue { value: Some(any_value::Value::IntValue(i)) }).collect(),
            })),
        };
        let out = filter(
            &mut f,
            vec![
                kv("model", bytes),
                kv("tool_name", kvlist),
                kv("source", mixed),
                kv("attempt", long),
                kv("type", s("input")),
                kv("type", s("canary-repeat")),
                kv("organization.id", s("canary-org")),
                kv("organization.id", s("canary-org-2")),
            ],
        );
        assert_eq!(out["source"], json!(["kept", 7]));
        assert_eq!(out["attempt"].as_array().map(Vec::len), Some(MAX_ARRAY));
        assert_eq!(out["type"], "input");
        assert!(out.get("model").is_none() && out.get("tool_name").is_none());
        assert_eq!(f.dropped_attributes, 4);
        assert!(!out.to_string().contains("canary"));
    }

    #[test]
    fn managed_settings_keep_key_names_only() {
        let mut f = Digest::default();
        let settings = r#"{"env":{"OTEL_EXPORTER_OTLP_ENDPOINT":"canary-endpoint"},"permissions":{"deny":["canary"]}}"#;
        let out = filter(&mut f, vec![kv("managed_settings.settings", s(settings))]);
        assert_eq!(out["managed_settings.keys"], json!(["env", "permissions"]));
        assert_eq!(out["managed_settings.env_keys"], json!(["OTEL_EXPORTER_OTLP_ENDPOINT"]));
        assert!(!out.to_string().contains("canary"));
        let out = filter(&mut f, vec![kv("managed_settings.settings", s("not json canary"))]);
        assert_eq!(out, json!({}));
        let env = KeyValueList { values: vec![kv("ANTHROPIC_BASE_URL", s("canary-url"))] };
        let list = KeyValueList {
            values: vec![
                kv("env", AnyValue { value: Some(any_value::Value::KvlistValue(env)) }),
                kv("model", s("canary-model")),
            ],
        };
        let out = filter(
            &mut f,
            vec![kv("managed_settings.settings", AnyValue { value: Some(any_value::Value::KvlistValue(list)) })],
        );
        assert_eq!(out["managed_settings.keys"], json!(["env", "model"]));
        assert_eq!(out["managed_settings.env_keys"], json!(["ANTHROPIC_BASE_URL"]));
        assert!(!out.to_string().contains("canary"));
    }

    #[test]
    fn long_strings_are_clipped() {
        let mut f = Digest::default();
        let out = filter(&mut f, vec![kv("model", s(&"m".repeat(1000)))]);
        assert_eq!(out["model"].as_str().map(str::len), Some(MAX_STRING));
    }

    #[test]
    fn event_names_follow_the_pattern() {
        for good in ["user_prompt", "claude_code.api_error", "a", "claude_code.x.y_1", &"a".repeat(64)] {
            assert!(is_event_name(good), "{good}");
        }
        for bad in ["", "User_Prompt", "user prompt", "a-b", &"a".repeat(65), "claude_code.canary text", "x\u{1b}y"] {
            assert!(!is_event_name(bad), "{bad}");
        }
        // `claude_code.` alone matches the unprefixed form of the pattern.
        assert!(is_event_name("claude_code."));
        let mut f = Digest::default();
        let out = filter(&mut f, vec![kv("event.name", s("canary free text"))]);
        assert_eq!(out, json!({}));
        let out = filter(&mut f, vec![kv("event.name", AnyValue { value: Some(any_value::Value::IntValue(1)) })]);
        assert_eq!(out, json!({}));
        // Control characters are not clipped away into a valid name.
        let out = filter(&mut f, vec![kv("event.name", s("user\u{1b}_prompt"))]);
        assert_eq!(out, json!({}));
        let out = filter(&mut f, vec![kv("event.name", s("claude_code.user_prompt"))]);
        assert_eq!(out, json!({ "event.name": "claude_code.user_prompt" }));
        assert_eq!(f.dropped_attributes, 3);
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
                                value: Some(number_data_point::Value::AsInt(-42)),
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
        let (d, items) = digest_metrics(&req.encode_to_vec()).unwrap();
        assert_eq!(items, 4);
        assert_eq!(d["signal"], "metrics");
        assert_eq!(d["records"], 1);
        assert_eq!(d["dropped_attributes"], 1);
        assert_eq!(d["dropped_items"], 0);
        let m = &d["resources"][0]["scopes"][0]["metrics"][0];
        assert_eq!(m["name"], "claude_code.token.usage");
        assert_eq!(m["kind"], "sum");
        assert_eq!(m["temporality"], "delta");
        assert_eq!(m["monotonic"], true);
        assert_eq!(m["points"][0]["value"], -42);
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
                        LogRecord { body: Some(s("claude_code.canary free text")), ..Default::default() },
                        LogRecord { event_name: "Canary Name".into(), ..Default::default() },
                    ],
                    ..Default::default()
                }],
                ..Default::default()
            }],
        };
        let (d, _) = digest_logs(&req.encode_to_vec()).unwrap();
        let records = &d["resources"][0]["scopes"][0]["records"];
        assert_eq!(records[0]["name"], "user_prompt");
        assert_eq!(records[1]["name"], Value::Null);
        assert_eq!(records[2]["name"], "claude_code.api_error");
        assert_eq!(records[3]["name"], Value::Null);
        assert_eq!(records[4]["name"], Value::Null);
        assert_eq!(d["records"], 5);
        assert!(!d.to_string().contains("canary") && !d.to_string().contains("Canary"));
    }

    #[test]
    fn empty_records_are_capped_and_counted() {
        let n = OTLP_MAX_ITEMS + 5000;
        let req = ExportLogsServiceRequest {
            resource_logs: vec![ResourceLogs {
                scope_logs: vec![ScopeLogs { log_records: vec![LogRecord::default(); n], ..Default::default() }],
                ..Default::default()
            }],
        };
        let body = req.encode_to_vec();
        let (d, items) = digest_logs(&body).unwrap();
        assert_eq!(items, OTLP_MAX_ITEMS);
        let kept = d["resources"][0]["scopes"][0]["records"].as_array().map(Vec::len).unwrap();
        assert_eq!(kept, OTLP_MAX_ITEMS - 2);
        assert_eq!(d["records"], kept);
        assert_eq!(d["dropped_items"], n - kept);
        assert!(d.to_string().len() < OTLP_MAX_ITEMS * 128, "{} bytes", d.to_string().len());
        // A second resource past the cap is walked and counted, not kept.
        let mut two = req.clone();
        two.resource_logs.push(two.resource_logs[0].clone());
        let (d, _) = digest_logs(&two.encode_to_vec()).unwrap();
        assert_eq!(d["resources"].as_array().map(Vec::len), Some(1));
        assert_eq!(d["dropped_items"], (2 * n + 4 - OTLP_MAX_ITEMS) as u64);
    }
}
