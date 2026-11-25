//! Interaction cards from Claude Code's decision payloads: the stdio permission host's
//! `can_use_tool` requests (in the `PermissionRequest` hook's shape) and the `Elicitation`
//! hook and control request (brief §8.4, A.2, corrected by B2 hooks.md). Input is tolerant
//! `serde_json::Value`: missing or mistyped fields become absent, unknown fields are ignored.
//!
//! Interaction answers echo only what the vendor offered: an "always" option is exactly
//! one `permission_suggestions` entry with its own destination as the scope; nothing is
//! synthesized; the only change ever made to a suggestion is the destination of a rule
//! the user re-scoped on the card themselves ([`DecisionContext::choose_scope`], structured
//! chats, user decision 2026-11-23); `updatedInput` only carries the user's own AskUserQuestion
//! answers or the unchanged ExitPlanMode input; no answer ever carries `displayContent`,
//! `additionalContext` or rewritten tool arguments (hard constraint 9).

use monolith_core::{
    Event, EventKind, EventSource, InteractionAnswer, InteractionKind, InteractionOption, InteractionRequest,
    OptionKind, RequestId, SessionId, Timestamp,
};
use serde_json::{Map, Value, json};

/// Where and when a payload arrived.
#[derive(Clone, Copy, Debug)]
pub struct MapContext<'a> {
    pub session: &'a SessionId,
    pub ts: Timestamp,
    /// The CLI version of the session, when known (events are tagged with it).
    pub cli_version: Option<&'a str>,
}

fn s<'v>(v: &'v Value, key: &str) -> Option<&'v str> {
    v.get(key).and_then(Value::as_str)
}

fn put(m: &mut Map<String, Value>, key: &str, value: Option<Value>) {
    if let Some(v) = value
        && !v.is_null()
    {
        m.insert(key.to_string(), v);
    }
}

fn put_str(m: &mut Map<String, Value>, key: &str, value: Option<&str>) {
    put(m, key, value.map(|v| Value::String(v.to_string())));
}

/// The universal and conditional input fields every event carries (hooks.md common fields;
/// B2 HOOK-70: `permission_mode` `default` means Manual, `effort` is an object).
fn common(body: &Value, event: &str, ctx: &MapContext<'_>) -> Map<String, Value> {
    let mut m = Map::new();
    m.insert("hookEvent".into(), Value::String(event.to_string()));
    put_str(&mut m, "vendorSessionId", s(body, "session_id"));
    put_str(&mut m, "transcriptPath", s(body, "transcript_path"));
    put_str(&mut m, "cwd", s(body, "cwd"));
    put_str(&mut m, "agentId", s(body, "agent_id"));
    put_str(&mut m, "agentType", s(body, "agent_type"));
    put_str(&mut m, "permissionMode", s(body, "permission_mode"));
    put_str(&mut m, "promptId", s(body, "prompt_id"));
    put_str(&mut m, "effort", body.get("effort").and_then(|e| e.get("level")).and_then(Value::as_str));
    put_str(&mut m, "cliVersion", ctx.cli_version);
    m
}

fn event(ctx: &MapContext<'_>, kind: EventKind, source: EventSource, payload: Map<String, Value>) -> Event {
    Event::new(ctx.session.clone(), ctx.ts, kind, source, Value::Object(payload))
}

/// Inputs for turning a decision hook into a card.
#[derive(Clone, Copy, Debug)]
pub struct DecisionContext<'a> {
    pub map: MapContext<'a>,
    /// The card's id.
    pub request: &'a RequestId,
    /// When the request times out (the card turns read-only).
    pub expires_at: Option<Timestamp>,
    /// Managed `allowManagedPermissionRulesOnly`: no rule-saving "always" options (B2 HOOK-37).
    pub managed_rules_only: bool,
    /// The user enabled bypass for this session and policy allows it (brief A.2).
    pub bypass_available: bool,
    /// The card lets the user pick where an "allow" rule suggestion is saved
    /// (docs/design/chat-structured.md §3): such options list the other rule destinations in
    /// `scopes`, and an answer may name one of them.
    pub choose_scope: bool,
    /// A question may be answered in the user's own words ("Other…"). V1 saw it on the stdio
    /// permission host (spike-v1.md, b1-main:67).
    pub question_free_text: bool,
}

/// The longest answer in the user's own words (characters).
pub const MAX_FREE_TEXT: usize = 4000;

#[derive(Clone, Debug, PartialEq)]
struct QuestionSpec {
    question: String,
    labels: Vec<String>,
    multi: bool,
}

#[derive(Clone, Debug, PartialEq)]
enum Origin {
    Permission { suggestions: Vec<(String, Value)> },
    Question { questions_raw: Value, questions: Vec<QuestionSpec>, free_text: bool },
    Plan { tool_input: Value, mode_options: Vec<(String, Value)> },
    Elicitation { url: Option<String>, keys: Option<Vec<String>> },
}

/// An open card and what is needed to answer it.
#[derive(Clone, Debug, PartialEq)]
pub struct PendingInteraction {
    pub request: InteractionRequest,
    origin: Origin,
}

impl PendingInteraction {
    /// For a URL-mode elicitation: the URL the app opens in the system browser after the
    /// user's click, before answering (B2 HOOK-101).
    pub fn url_to_open(&self) -> Option<&str> {
        match &self.origin {
            Origin::Elicitation { url, .. } => url.as_deref(),
            _ => None,
        }
    }

    /// The `InteractionOpened` event for the timeline.
    pub fn opened_event(&self, ctx: &MapContext<'_>) -> Event {
        let mut p = Map::new();
        p.insert("request".into(), serde_json::to_value(&self.request).unwrap_or(Value::Null));
        event(ctx, EventKind::InteractionOpened, EventSource::Hook, p)
    }
}

fn option(id: &str, label: String, kind: OptionKind, scope: Option<&str>, detail: Option<String>) -> InteractionOption {
    InteractionOption { id: id.to_string(), label, kind, scope: scope.map(str::to_string), detail, scopes: vec![] }
}

/// The rule destinations a user may pick on a card, in the order the picker lists them.
pub const RULE_DESTINATIONS: &[&str] = &["session", "localSettings", "projectSettings", "userSettings"];

/// Where a rule saved to `dest` applies, as the end of an option label. `cliArg` and
/// unknown destinations are not offered.
fn destination_phrase(dest: &str) -> Option<&'static str> {
    match dest {
        "session" => Some("for this chat"),
        "localSettings" => Some("in this project (for you)"),
        "projectSettings" => Some("in this project, for everyone"),
        "userSettings" => Some("in all your projects"),
        _ => None,
    }
}

/// A permission mode as the UI names it.
fn mode_label(mode: &str) -> &str {
    match mode {
        "default" => "Manual",
        "acceptEdits" => "Accept edits",
        "plan" => "Plan",
        "auto" => "Auto",
        "dontAsk" => "Don't ask",
        "bypassPermissions" => "Bypass permissions",
        other => other,
    }
}

fn rules_text(sugg: &Value) -> String {
    sugg.get("rules")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|r| {
            let tool = s(r, "toolName")?;
            Some(match s(r, "ruleContent") {
                Some(c) => format!("{tool}({c})"),
                None => tool.to_string(),
            })
        })
        .collect::<Vec<_>>()
        .join(", ")
}

/// An "allow" rule suggestion the user may re-scope on the card.
fn is_allow_rule(sugg: &Value) -> bool {
    s(sugg, "type") == Some("addRules") && s(sugg, "behavior") == Some("allow")
}

/// A label for one permission suggestion, or `None` when it must not be offered. The label
/// names where the CLI suggested to save it (the card's picker may change that).
fn suggestion_option(index: usize, sugg: &Value, ctx: &DecisionContext<'_>) -> Option<InteractionOption> {
    let kind = s(sugg, "type")?;
    let dest = s(sugg, "destination")?;
    let phrase = destination_phrase(dest)?;
    let text = match kind {
        "addRules" | "replaceRules" | "removeRules" => {
            if ctx.managed_rules_only {
                return None;
            }
            let rules = rules_text(sugg);
            if rules.is_empty() {
                return None;
            }
            match (kind, s(sugg, "behavior")) {
                ("addRules", Some("allow")) if dest == "session" => format!("Allow {rules} {phrase}"),
                ("addRules", Some("allow")) => format!("Always allow {rules} {phrase}"),
                (_, Some(behavior)) => {
                    format!("Allow, and {} {behavior} rules {rules} {phrase}", &kind[..kind.len() - 5].to_lowercase())
                }
                _ => return None,
            }
        }
        "setMode" => {
            let mode = s(sugg, "mode")?;
            if mode == "bypassPermissions" && !ctx.bypass_available {
                return None;
            }
            format!("Allow, and switch to {} {phrase}", mode_label(mode))
        }
        "addDirectories" | "removeDirectories" => {
            let dirs: Vec<&str> =
                sugg.get("directories").and_then(Value::as_array)?.iter().filter_map(Value::as_str).collect();
            if dirs.is_empty() {
                return None;
            }
            match (kind, dest, ctx.choose_scope) {
                // A chat keeps it in its Folders list and passes it as `--add-dir` from the
                // next start on (docs/design/chat-structured.md §3); the card shows the path.
                ("addDirectories", "session", true) if dirs.len() == 1 => {
                    "Allow, and add this folder to the chat".into()
                }
                ("addDirectories", "session", true) => "Allow, and add these folders to the chat".into(),
                _ => {
                    let verb = if kind == "addDirectories" { "add" } else { "remove" };
                    format!("Allow, and {verb} {} {phrase}", dirs.join(", "))
                }
            }
        }
        _ => return None,
    };
    let option_kind = if dest == "session" { OptionKind::AllowSession } else { OptionKind::AllowAlways };
    let mut opt = option(
        &format!("always-{index}"),
        text,
        option_kind,
        Some(dest),
        Some(serde_json::to_string(sugg).unwrap_or_default()),
    );
    if ctx.choose_scope && is_allow_rule(sugg) {
        opt.scopes = std::iter::once(dest)
            .chain(RULE_DESTINATIONS.iter().copied().filter(|d| *d != dest))
            .map(str::to_string)
            .collect();
    }
    Some(opt)
}

fn parse_questions(input: &Value) -> Option<Vec<QuestionSpec>> {
    let list = input.get("questions")?.as_array()?;
    if list.is_empty() {
        return None;
    }
    list.iter()
        .map(|q| {
            let labels: Vec<String> =
                q.get("options")?.as_array()?.iter().filter_map(|o| s(o, "label").map(str::to_string)).collect();
            if labels.is_empty() {
                return None;
            }
            Some(QuestionSpec {
                question: s(q, "question")?.to_string(),
                labels,
                multi: q.get("multiSelect").and_then(Value::as_bool).unwrap_or(false),
            })
        })
        .collect()
}

/// The JSON Schema form of an AskUserQuestion card: one property `q<i>` per question,
/// restricted to the offered labels, or, with `free_text`, one of them or the user's own
/// words (`anyOf` of the label enum and a bounded string).
fn question_form(input: &Value, questions: &[QuestionSpec], free_text: bool) -> Value {
    let raw = input.get("questions").and_then(Value::as_array);
    let mut props = Map::new();
    let mut required = Vec::new();
    for (i, q) in questions.iter().enumerate() {
        let raw_q = raw.and_then(|r| r.get(i));
        let descriptions: Vec<Value> = raw_q
            .and_then(|r| r.get("options"))
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .map(|o| Value::String(s(o, "description").unwrap_or("").to_string()))
            .collect();
        let labels = json!({ "type": "string", "enum": q.labels });
        let choice = if free_text {
            json!({ "anyOf": [labels, { "type": "string", "minLength": 1, "maxLength": MAX_FREE_TEXT }] })
        } else {
            labels
        };
        let mut prop = if q.multi {
            json!({ "type": "array", "items": choice, "uniqueItems": true, "minItems": 1 })
        } else {
            choice
        };
        prop["title"] = Value::String(q.question.clone());
        if let Some(header) = raw_q.and_then(|r| s(r, "header")) {
            prop["description"] = Value::String(header.to_string());
        }
        prop["x-optionDescriptions"] = Value::Array(descriptions);
        props.insert(format!("q{i}"), prop);
        required.push(Value::String(format!("q{i}")));
    }
    json!({ "type": "object", "properties": props, "required": required, "additionalProperties": false })
}

/// Maps a decision hook (`PermissionRequest`, `Elicitation`) to a card. Returns `None`
/// for other events or payloads too broken to show in full.
pub fn map_decision(event_name: &str, body: &Value, ctx: &DecisionContext<'_>) -> Option<PendingInteraction> {
    match event_name {
        "PermissionRequest" => map_permission(body, ctx),
        "Elicitation" => map_elicitation(body, ctx),
        _ => None,
    }
}

fn request(ctx: &DecisionContext<'_>, kind: InteractionKind, title: String, payload: Value) -> InteractionRequest {
    InteractionRequest {
        id: ctx.request.clone(),
        session_id: ctx.map.session.clone(),
        item_id: None,
        kind,
        title,
        payload,
        options: Vec::new(),
        form: None,
        expires_at: ctx.expires_at,
    }
}

fn map_permission(body: &Value, ctx: &DecisionContext<'_>) -> Option<PendingInteraction> {
    let tool = s(body, "tool_name")?.to_string();
    let input = body.get("tool_input").cloned().unwrap_or_else(|| json!({}));
    let suggestions: Vec<Value> =
        body.get("permission_suggestions").and_then(Value::as_array).cloned().unwrap_or_default();
    let mut payload = common(body, "PermissionRequest", &ctx.map);
    payload.insert("toolName".into(), Value::String(tool.clone()));
    payload.insert("toolInput".into(), input.clone());
    put(&mut payload, "mcpServer", body.get("mcp_server").filter(|v| v.is_object()).cloned());
    payload.insert("permissionSuggestions".into(), Value::Array(suggestions.clone()));

    match tool.as_str() {
        "AskUserQuestion" => {
            let questions = parse_questions(&input);
            let mut req = request(ctx, InteractionKind::Question, tool, Value::Object(payload));
            if let Some(q) = &questions {
                req.form = Some(question_form(&input, q, ctx.question_free_text));
                req.options.push(option("submit", "Submit answers".into(), OptionKind::AllowOnce, None, None));
            }
            req.options.push(option("decline", "Decline".into(), OptionKind::Deny, None, None));
            Some(PendingInteraction {
                request: req,
                origin: Origin::Question {
                    questions_raw: input.get("questions").cloned().unwrap_or(Value::Null),
                    questions: questions.unwrap_or_default(),
                    free_text: ctx.question_free_text,
                },
            })
        }
        "ExitPlanMode" => {
            let mut req = request(ctx, InteractionKind::PlanApproval, tool, Value::Object(payload));
            req.options.push(option(
                "approve",
                "Approve".into(),
                OptionKind::AllowOnce,
                None,
                Some("Leaves plan mode for the mode that was active before it".into()),
            ));
            let mut mode_options = Vec::new();
            for (i, sugg) in suggestions.iter().enumerate() {
                let (Some("setMode"), Some("session"), Some(mode)) =
                    (s(sugg, "type"), s(sugg, "destination"), s(sugg, "mode"))
                else {
                    continue;
                };
                if mode == "plan" || (mode == "bypassPermissions" && !ctx.bypass_available) {
                    continue;
                }
                let id = format!("approve-mode-{i}");
                let label = match mode {
                    "acceptEdits" => "Approve and accept edits".to_string(),
                    "auto" => "Approve and switch to Auto".to_string(),
                    _ => format!("Approve and switch to {}", mode_label(mode)),
                };
                req.options.push(option(
                    &id,
                    label,
                    OptionKind::AllowSession,
                    Some("session"),
                    Some(serde_json::to_string(sugg).unwrap_or_default()),
                ));
                mode_options.push((id, sugg.clone()));
            }
            req.options.push(option(
                "keep-planning",
                "Keep planning".into(),
                OptionKind::Deny,
                None,
                Some("Sends your feedback to Claude and stays in plan mode".into()),
            ));
            Some(PendingInteraction { request: req, origin: Origin::Plan { tool_input: input, mode_options } })
        }
        _ => {
            let mut req = request(ctx, InteractionKind::Permission, tool, Value::Object(payload));
            req.options.push(option("allow-once", "Allow once".into(), OptionKind::AllowOnce, None, None));
            let mut offered: Vec<(String, Value)> = Vec::new();
            for (i, sugg) in suggestions.iter().enumerate() {
                // With the scope picker, one option per rule set: the same rules suggested
                // for another destination are a scope the picker already offers.
                let same_rules = |o: &Value| {
                    is_allow_rule(o) && o.get("rules") == sugg.get("rules") && o.get("behavior") == sugg.get("behavior")
                };
                if ctx.choose_scope && is_allow_rule(sugg) && offered.iter().any(|(_, o)| same_rules(o)) {
                    continue;
                }
                if let Some(opt) = suggestion_option(i, sugg, ctx) {
                    offered.push((opt.id.clone(), sugg.clone()));
                    req.options.push(opt);
                }
            }
            req.options.push(option("deny", "Deny".into(), OptionKind::Deny, None, None));
            Some(PendingInteraction { request: req, origin: Origin::Permission { suggestions: offered } })
        }
    }
}

fn map_elicitation(body: &Value, ctx: &DecisionContext<'_>) -> Option<PendingInteraction> {
    let server = s(body, "mcp_server_name").unwrap_or("").to_string();
    let mode = s(body, "mode").unwrap_or("form");
    let mut payload = common(body, "Elicitation", &ctx.map);
    payload.insert("mcpServerName".into(), Value::String(server.clone()));
    put_str(&mut payload, "message", s(body, "message"));
    payload.insert("mode".into(), Value::String(mode.to_string()));
    put_str(&mut payload, "url", s(body, "url"));
    put_str(&mut payload, "elicitationId", s(body, "elicitation_id"));
    let mut req = request(ctx, InteractionKind::Elicitation, server, Value::Object(payload));
    let url = if mode == "url" { s(body, "url").map(str::to_string) } else { None };
    let mut keys = None;
    if let Some(u) = &url {
        req.options.push(option(
            "open-url",
            "Open in browser".into(),
            OptionKind::Custom,
            None,
            Some(format!("Opens {u} in the system browser, then continues")),
        ));
    } else if mode == "url" {
        // A URL-mode request without a URL cannot be shown in full: no accept option.
    } else {
        let schema = body
            .get("requested_schema")
            .filter(|v| v.is_object())
            .cloned()
            .unwrap_or_else(|| json!({ "type": "object" }));
        keys = schema.get("properties").and_then(Value::as_object).map(|p| p.keys().cloned().collect());
        req.form = Some(schema);
        req.options.push(option("accept", "Submit".into(), OptionKind::AllowOnce, None, None));
    }
    req.options.push(option("decline", "Decline".into(), OptionKind::Deny, None, None));
    req.options.push(option("cancel", "Cancel".into(), OptionKind::Cancel, None, None));
    Some(PendingInteraction { request: req, origin: Origin::Elicitation { url, keys } })
}

#[derive(Clone, Debug, PartialEq, Eq, thiserror::Error)]
pub enum AnswerError {
    #[error("the card has no option {0:?}")]
    UnknownOption(String),
    #[error("this answer needs form values")]
    MissingFormValues,
    #[error("invalid answer: {0}")]
    Invalid(String),
}

fn permission_output(decision: Value) -> Value {
    json!({ "hookSpecificOutput": { "hookEventName": "PermissionRequest", "decision": decision } })
}

fn deny_decision(message: Option<&str>, fallback: &str) -> Value {
    let message = message.map(str::trim).filter(|m| !m.is_empty()).unwrap_or(fallback);
    permission_output(json!({ "behavior": "deny", "message": message, "interrupt": false }))
}

fn elicitation_output(action: &str, content: Option<Value>) -> Value {
    let mut out = json!({ "hookEventName": "Elicitation", "action": action });
    if let Some(c) = content {
        out["content"] = c;
    }
    json!({ "hookSpecificOutput": out })
}

/// The response body for the user's answer, or `None` for an answer without an option.
pub fn answer_body(pending: &PendingInteraction, answer: &InteractionAnswer) -> Result<Option<Value>, AnswerError> {
    if answer.is_hand_back() {
        return Ok(None);
    }
    let option_id = answer.option_id.as_deref().ok_or(AnswerError::UnknownOption(String::new()))?;
    if !pending.request.options.iter().any(|o| o.id == option_id) {
        return Err(AnswerError::UnknownOption(option_id.to_string()));
    }
    let body = match &pending.origin {
        Origin::Permission { suggestions } => match option_id {
            "allow-once" => permission_output(json!({ "behavior": "allow" })),
            "deny" => deny_decision(answer.message.as_deref(), "Denied by the user in Monolith."),
            id => {
                let mut sugg = suggestions
                    .iter()
                    .find(|(o, _)| o == id)
                    .map(|(_, s)| s.clone())
                    .ok_or_else(|| AnswerError::UnknownOption(id.to_string()))?;
                if let Some(dest) = answer.destination.as_deref()
                    && Some(dest) != s(&sugg, "destination")
                {
                    // Only a scope the card offered for this option, picked by the user.
                    let offered = pending
                        .request
                        .options
                        .iter()
                        .find(|o| o.id == id)
                        .is_some_and(|o| o.scopes.iter().any(|d| d == dest));
                    if !offered {
                        return Err(AnswerError::Invalid(format!("{dest:?} is not a scope offered for {id}")));
                    }
                    sugg["destination"] = Value::String(dest.to_string());
                }
                permission_output(json!({ "behavior": "allow", "updatedPermissions": [sugg] }))
            }
        },
        Origin::Question { questions_raw, questions, free_text } => match option_id {
            "submit" => {
                let values =
                    answer.form_values.as_ref().and_then(Value::as_object).ok_or(AnswerError::MissingFormValues)?;
                let mut answers = Map::new();
                for (i, q) in questions.iter().enumerate() {
                    let v = values.get(&format!("q{i}")).ok_or(AnswerError::MissingFormValues)?;
                    let chosen: Vec<&str> = match (q.multi, v) {
                        (false, Value::String(one)) => vec![one.as_str()],
                        (true, Value::Array(many)) => many.iter().filter_map(Value::as_str).collect(),
                        (true, Value::String(one)) => vec![one.as_str()],
                        _ => return Err(AnswerError::Invalid(format!("q{i} has the wrong type"))),
                    };
                    if chosen.is_empty() {
                        return Err(AnswerError::Invalid(format!("q{i} has no answer")));
                    }
                    for c in chosen.iter().filter(|c| !q.labels.iter().any(|l| l == **c)) {
                        if !*free_text {
                            return Err(AnswerError::Invalid(format!("{c:?} is not an offered option of q{i}")));
                        }
                        if c.trim().is_empty() || c.chars().count() > MAX_FREE_TEXT {
                            return Err(AnswerError::Invalid(format!("the answer to q{i} is empty or too long")));
                        }
                    }
                    // Multi-select answers join labels with commas (hooks.md AskUserQuestion).
                    answers.insert(q.question.clone(), Value::String(chosen.join(", ")));
                }
                permission_output(json!({
                    "behavior": "allow",
                    "updatedInput": { "questions": questions_raw, "answers": answers }
                }))
            }
            _ => deny_decision(answer.message.as_deref(), "The user declined to answer."),
        },
        Origin::Plan { tool_input, mode_options } => match option_id {
            "approve" => permission_output(json!({ "behavior": "allow", "updatedInput": tool_input })),
            "keep-planning" => deny_decision(answer.message.as_deref(), "Keep planning."),
            id => {
                let sugg = mode_options
                    .iter()
                    .find(|(o, _)| o == id)
                    .map(|(_, s)| s.clone())
                    .ok_or_else(|| AnswerError::UnknownOption(id.to_string()))?;
                permission_output(
                    json!({ "behavior": "allow", "updatedInput": tool_input, "updatedPermissions": [sugg] }),
                )
            }
        },
        Origin::Elicitation { keys, .. } => match option_id {
            "accept" => {
                let values =
                    answer.form_values.as_ref().and_then(Value::as_object).ok_or(AnswerError::MissingFormValues)?;
                let content: Map<String, Value> = match keys {
                    Some(keys) => {
                        values.iter().filter(|(k, _)| keys.contains(k)).map(|(k, v)| (k.clone(), v.clone())).collect()
                    }
                    None => values.clone(),
                };
                elicitation_output("accept", Some(Value::Object(content)))
            }
            "open-url" => elicitation_output("accept", None),
            "decline" => elicitation_output("decline", None),
            _ => elicitation_output("cancel", None),
        },
    };
    Ok(Some(body))
}

/// Fields no Monolith hook response may ever contain (B2 CLN-53, CLO-13).
pub const FORBIDDEN_RESPONSE_FIELDS: &[&str] = &[
    "displayContent",
    "additionalContext",
    "updatedToolOutput",
    "updatedMCPToolOutput",
    "classifierContext",
    "initialUserMessage",
    "sessionTitle",
    "watchPaths",
    "reloadSkills",
    "systemMessage",
    "terminalSequence",
    "continue",
    "retry",
    "permissionDecision",
];

/// Problems in a response body: forbidden fields anywhere, or a shape other than the
/// documented PermissionRequest / Elicitation outputs.
pub fn check_response_body(body: &Value) -> Vec<String> {
    let mut problems = Vec::new();
    fn walk(v: &Value, path: &str, out: &mut Vec<String>) {
        match v {
            Value::Object(m) => {
                for (k, child) in m {
                    if FORBIDDEN_RESPONSE_FIELDS.contains(&k.as_str()) && !path.contains("updatedInput") {
                        out.push(format!("{path}.{k} is forbidden"));
                    }
                    if !path.contains("updatedInput")
                        && !path.contains("updatedPermissions")
                        && !path.contains("content")
                    {
                        walk(child, &format!("{path}.{k}"), out);
                    }
                }
            }
            Value::Array(a) => {
                for (i, child) in a.iter().enumerate() {
                    walk(child, &format!("{path}[{i}]"), out);
                }
            }
            _ => {}
        }
    }
    walk(body, "", &mut problems);
    let Some(out) = body.get("hookSpecificOutput").and_then(Value::as_object) else {
        problems.push("no hookSpecificOutput".into());
        return problems;
    };
    if body.as_object().is_some_and(|m| m.len() != 1) {
        problems.push("top-level keys other than hookSpecificOutput".into());
    }
    match out.get("hookEventName").and_then(Value::as_str) {
        Some("PermissionRequest") => {
            let Some(d) = out.get("decision").and_then(Value::as_object) else {
                problems.push("no decision".into());
                return problems;
            };
            match d.get("behavior").and_then(Value::as_str) {
                Some("allow") => {
                    if d.keys().any(|k| !["behavior", "updatedInput", "updatedPermissions"].contains(&k.as_str())) {
                        problems.push("allow carries deny-only or unknown fields".into());
                    }
                }
                Some("deny") => {
                    if d.keys().any(|k| !["behavior", "message", "interrupt"].contains(&k.as_str())) {
                        problems.push("deny carries allow-only or unknown fields".into());
                    }
                    if d.get("interrupt") != Some(&Value::Bool(false)) {
                        problems.push("deny must set interrupt false".into());
                    }
                }
                _ => problems.push("unknown behavior".into()),
            }
        }
        Some("Elicitation") => {
            if !matches!(out.get("action").and_then(Value::as_str), Some("accept" | "decline" | "cancel")) {
                problems.push("unknown elicitation action".into());
            }
        }
        _ => problems.push("unknown hookEventName".into()),
    }
    problems
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    fn ctx(session: &SessionId) -> MapContext<'_> {
        MapContext { session, ts: Timestamp(1000), cli_version: Some("2.1.330") }
    }

    #[test]
    fn an_answer_without_an_option_has_no_body() {
        let sid = SessionId::new("s1");
        let rid = RequestId::new("r1");
        let d = DecisionContext {
            map: ctx(&sid),
            request: &rid,
            expires_at: None,
            managed_rules_only: false,
            bypass_available: false,
            choose_scope: false,
            question_free_text: false,
        };
        let p =
            map_decision("PermissionRequest", &json!({ "tool_name": "Bash", "tool_input": { "command": "ls" } }), &d)
                .unwrap();
        assert_eq!(answer_body(&p, &InteractionAnswer::hand_back()), Ok(None));
        assert!(map_decision("Stop", &json!({}), &d).is_none());
        assert!(map_decision("PermissionRequest", &json!({}), &d).is_none());
    }
}
