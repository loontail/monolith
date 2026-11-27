//! Interaction cards from Claude Code's decision payloads: the stdio permission host's
//! `can_use_tool` requests (in the `PermissionRequest` hook's shape) and the `Elicitation`
//! hook and control request (brief §8.4, A.2, corrected by B2 hooks.md). Input is tolerant
//! `serde_json::Value`: missing or mistyped fields become absent, unknown fields are ignored.
//!
//! Interaction answers echo only what the vendor offered: an "always" option is exactly
//! one `permission_suggestions` entry with its own destination as the scope; nothing is
//! synthesized; the only change ever made to a suggestion is the destination of a rule
//! the user re-scoped on the card themselves (docs/design/chat-structured.md §3, user decision
//! 2026-11-23); `updatedInput` only carries the user's own AskUserQuestion
//! answers or the unchanged ExitPlanMode input; no answer ever carries `displayContent`,
//! `additionalContext` or rewritten tool arguments (hard constraint 9).

use monolith_core::{
    AnswerRecord, ChosenAnswer, ElicitationOutcome, Event, EventKind, EventSource, InteractionAnswer, InteractionKind,
    InteractionOption, InteractionRequest, OptionKind, PermissionOutcome, QuestionAnswer, RequestId, SessionId,
    Timestamp,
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
}

/// The longest answer to a question in the user's own words ("Other…", spike-v1.md,
/// b1-main:67), in characters.
pub const MAX_FREE_TEXT: usize = 4000;

#[derive(Clone, Debug, PartialEq)]
struct QuestionSpec {
    question: String,
    header: Option<String>,
    labels: Vec<String>,
    multi: bool,
}

#[derive(Clone, Debug, PartialEq)]
enum Origin {
    Permission { suggestions: Vec<(String, Value)> },
    Question { questions_raw: Value, questions: Vec<QuestionSpec> },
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
        "default" => "Ask first",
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
            match (kind, dest) {
                // A chat keeps it in its Folders list and passes it as `--add-dir` from the
                // next start on (docs/design/chat-structured.md §3); the card shows the path.
                ("addDirectories", "session") if dirs.len() == 1 => "Allow, and add this folder to the chat".into(),
                ("addDirectories", "session") => "Allow, and add these folders to the chat".into(),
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
    // Where an "allow" rule is saved is the user's pick: the suggested scope first, then the
    // others (docs/design/chat-structured.md §3).
    if is_allow_rule(sugg) {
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
                header: s(q, "header").map(str::to_string),
                labels,
                multi: q.get("multiSelect").and_then(Value::as_bool).unwrap_or(false),
            })
        })
        .collect()
}

/// The JSON Schema form of an AskUserQuestion card: one property `q<i>` per question, one of
/// the offered labels or the user's own words (`anyOf` of the label enum and a bounded string).
/// None is required: the user may skip a question (its answer is left out).
fn question_form(input: &Value, questions: &[QuestionSpec]) -> Value {
    let raw = input.get("questions").and_then(Value::as_array);
    let mut props = Map::new();
    for (i, q) in questions.iter().enumerate() {
        let raw_q = raw.and_then(|r| r.get(i));
        let descriptions: Vec<Value> = raw_q
            .and_then(|r| r.get("options"))
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .map(|o| Value::String(s(o, "description").unwrap_or("").to_string()))
            .collect();
        let choice = json!({ "anyOf": [
            { "type": "string", "enum": q.labels },
            { "type": "string", "minLength": 1, "maxLength": MAX_FREE_TEXT },
        ] });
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
    }
    json!({ "type": "object", "properties": props, "additionalProperties": false })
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

/// What a permission card asks for, the word its title and body go by (chat.md 2.13): `bash`,
/// `edit`, `write`, `read`, `search`, `web`, `mcp`, `task`, `skill`, `workflow`; `None` for any
/// other tool (the card names it).
fn tool_kind(tool: &str, mcp: bool) -> Option<&'static str> {
    if mcp || tool.starts_with("mcp__") {
        return Some("mcp");
    }
    Some(match tool {
        "Bash" | "PowerShell" => "bash",
        "Edit" | "MultiEdit" | "NotebookEdit" => "edit",
        "Write" => "write",
        "Read" => "read",
        "Grep" | "Glob" => "search",
        "WebFetch" | "WebSearch" => "web",
        "Task" | "Agent" => "task",
        "Skill" => "skill",
        "Workflow" => "workflow",
        _ => return None,
    })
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
                req.form = Some(question_form(&input, q));
                req.options.push(option("submit", "Submit answers".into(), OptionKind::AllowOnce, None, None));
            }
            req.options.push(option("decline", "Decline".into(), OptionKind::Deny, None, None));
            Some(PendingInteraction {
                request: req,
                origin: Origin::Question {
                    questions_raw: input.get("questions").cloned().unwrap_or(Value::Null),
                    questions: questions.unwrap_or_default(),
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
            if let Some(kind) = tool_kind(&tool, payload.contains_key("mcpServer")) {
                payload.insert("toolKind".into(), Value::String(kind.into()));
            }
            let mut req = request(ctx, InteractionKind::Permission, tool, Value::Object(payload));
            req.options.push(option("allow-once", "Allow once".into(), OptionKind::AllowOnce, None, None));
            let mut offered: Vec<(String, Value)> = Vec::new();
            for (i, sugg) in suggestions.iter().enumerate() {
                // One option per rule set: the same rules suggested for another destination
                // are a scope the picker already offers.
                let same_rules = |o: &Value| {
                    is_allow_rule(o) && o.get("rules") == sugg.get("rules") && o.get("behavior") == sugg.get("behavior")
                };
                if is_allow_rule(sugg) && offered.iter().any(|(_, o)| same_rules(o)) {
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
    if answer.is_unanswered() {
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
        Origin::Question { questions_raw, questions } => match option_id {
            "submit" => {
                let values =
                    answer.form_values.as_ref().and_then(Value::as_object).ok_or(AnswerError::MissingFormValues)?;
                let mut answers = Map::new();
                for (i, q) in questions.iter().enumerate() {
                    let chosen = chosen_answers(q, values.get(&format!("q{i}")))
                        .map_err(|why| AnswerError::Invalid(format!("q{i} {why}")))?;
                    // A skipped question has no answer; at least one is answered.
                    if chosen.is_empty() {
                        continue;
                    }
                    // Multi-select answers join labels with commas (hooks.md AskUserQuestion).
                    answers.insert(q.question.clone(), Value::String(chosen.join(", ")));
                }
                if answers.is_empty() {
                    return Err(AnswerError::Invalid("no question was answered".into()));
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

/// What the user chose for one question: none (skipped), one label or own words, or several of
/// them where the question takes several. An own answer is not empty and at most
/// [`MAX_FREE_TEXT`] characters.
fn chosen_answers<'v>(q: &QuestionSpec, v: Option<&'v Value>) -> Result<Vec<&'v str>, &'static str> {
    let chosen: Vec<&str> = match (q.multi, v) {
        (_, None | Some(Value::Null)) => Vec::new(),
        (false, Some(Value::String(one))) => vec![one.as_str()],
        (true, Some(Value::Array(many))) => many.iter().filter_map(Value::as_str).collect(),
        (true, Some(Value::String(one))) => vec![one.as_str()],
        _ => return Err("has the wrong type"),
    };
    for c in chosen.iter().filter(|c| !q.labels.iter().any(|l| l == **c)) {
        if c.trim().is_empty() || c.chars().count() > MAX_FREE_TEXT {
            return Err("is empty or too long");
        }
    }
    Ok(chosen)
}

/// A record keeps this many characters of a text, this many questions, this many answers each.
pub const RECORD_TEXT: usize = 2000;
const RECORD_QUESTIONS: usize = 10;
const RECORD_CHOSEN: usize = 20;
/// The longest server name a record keeps.
const RECORD_SERVER: usize = 200;

/// A text of the CLI's or the user's for a record: controls removed, trimmed, capped in characters.
fn record_text(text: &str, max: usize) -> String {
    let cleaned = crate::stream::clean_text(text);
    let trimmed = cleaned.trim();
    match trimmed.char_indices().nth(max) {
        Some((end, _)) => trimmed[..end].trim_end().to_string(),
        None => trimmed.to_string(),
    }
}

fn record_note(message: Option<&str>) -> Option<String> {
    message.map(|m| record_text(m, RECORD_TEXT)).filter(|m| !m.is_empty())
}

/// What a suggestion saves, in a few words: its rules (`Bash(npm test:*)`) or its folders; a mode
/// is [`suggestion_mode`].
fn suggestion_text(sugg: &Value) -> Option<String> {
    let text = match s(sugg, "type")? {
        "addRules" | "replaceRules" | "removeRules" => rules_text(sugg),
        "addDirectories" | "removeDirectories" => sugg
            .get("directories")
            .and_then(Value::as_array)?
            .iter()
            .filter_map(Value::as_str)
            .collect::<Vec<_>>()
            .join(", "),
        _ => return None,
    };
    Some(record_text(&text, RECORD_TEXT)).filter(|t| !t.is_empty())
}

/// The permission mode a `setMode` suggestion switches to (`acceptEdits`), for the record to say in
/// the words the card used.
fn suggestion_mode(sugg: &Value) -> Option<String> {
    if s(sugg, "type")? != "setMode" {
        return None;
    }
    Some(record_text(s(sugg, "mode")?, RECORD_SERVER)).filter(|m| !m.is_empty())
}

/// What the user answered on `pending`, for the conversation (docs/design/redesign/chat.md 6.1):
/// built only from the card and the answer the user's click sent. Texts are cleaned and capped
/// ([`RECORD_TEXT`] characters, 10 questions, 20 answers each); an elicitation's form values are
/// never in it. `None` for an answer the card could not have taken.
pub fn answer_record(pending: &PendingInteraction, answer: &InteractionAnswer) -> Option<AnswerRecord> {
    let option = answer.option_id.as_deref();
    if let Some(id) = option
        && !pending.request.options.iter().any(|o| o.id == id)
    {
        return None;
    }
    let note = record_note(answer.message.as_deref());
    match &pending.origin {
        Origin::Permission { suggestions } => {
            let (outcome, rule, mode, scope) = match option {
                None | Some("deny") => (PermissionOutcome::Deny, None, None, None),
                Some("allow-once") => (PermissionOutcome::AllowOnce, None, None, None),
                Some(id) => {
                    let sugg = suggestions.iter().find(|(o, _)| o == id).map(|(_, s)| s)?;
                    let offered = pending.request.options.iter().find(|o| o.id == id);
                    let scope = answer
                        .destination
                        .as_deref()
                        .filter(|d| offered.is_some_and(|o| o.scopes.iter().any(|x| x == d)))
                        .or_else(|| s(sugg, "destination"))
                        .map(str::to_string);
                    let outcome = if scope.as_deref() == Some("session") {
                        PermissionOutcome::AllowSession
                    } else {
                        PermissionOutcome::AllowAlways
                    };
                    (outcome, suggestion_text(sugg), suggestion_mode(sugg), scope)
                }
            };
            let note = if outcome == PermissionOutcome::Deny { note } else { None };
            Some(AnswerRecord::Permission { outcome, rule, mode, scope, note })
        }
        Origin::Question { questions, .. } => {
            let values = answer.form_values.as_ref().and_then(Value::as_object);
            let submitted = option == Some("submit") && values.is_some();
            let answers: Vec<QuestionAnswer> = questions
                .iter()
                .enumerate()
                .take(RECORD_QUESTIONS)
                .map(|(i, q)| {
                    let chosen = if submitted {
                        chosen_answers(q, values.and_then(|v| v.get(&format!("q{i}")))).unwrap_or_default()
                    } else {
                        Vec::new()
                    };
                    QuestionAnswer {
                        question: record_text(&q.question, RECORD_TEXT),
                        header: q.header.as_deref().map(|h| record_text(h, RECORD_TEXT)).filter(|h| !h.is_empty()),
                        chosen: chosen
                            .into_iter()
                            .take(RECORD_CHOSEN)
                            .map(|c| ChosenAnswer {
                                text: record_text(c, RECORD_TEXT),
                                own: !q.labels.iter().any(|l| l == c),
                            })
                            .collect(),
                    }
                })
                .collect();
            let skipped = answers.iter().all(|a| a.chosen.is_empty());
            Some(AnswerRecord::Question { answers, skipped, note: if submitted { None } else { note } })
        }
        Origin::Plan { mode_options, .. } => match option {
            Some("approve") => Some(AnswerRecord::Plan { approved: true, mode: None, note: None }),
            None | Some("keep-planning") => Some(AnswerRecord::Plan { approved: false, mode: None, note }),
            Some(id) => {
                let sugg = mode_options.iter().find(|(o, _)| o == id).map(|(_, s)| s)?;
                let mode = s(sugg, "mode").map(|m| record_text(m, RECORD_SERVER));
                Some(AnswerRecord::Plan { approved: true, mode, note: None })
            }
        },
        Origin::Elicitation { .. } => {
            let outcome = match option {
                Some("accept") => ElicitationOutcome::Accepted,
                Some("open-url") => ElicitationOutcome::Opened,
                Some("decline") => ElicitationOutcome::Declined,
                _ => ElicitationOutcome::Cancelled,
            };
            Some(AnswerRecord::Elicitation { outcome, server: record_text(&pending.request.title, RECORD_SERVER) })
        }
    }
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
        };
        let p =
            map_decision("PermissionRequest", &json!({ "tool_name": "Bash", "tool_input": { "command": "ls" } }), &d)
                .unwrap();
        assert_eq!(answer_body(&p, &InteractionAnswer::default()), Ok(None));
        assert!(map_decision("Stop", &json!({}), &d).is_none());
        assert!(map_decision("PermissionRequest", &json!({}), &d).is_none());
    }

    fn card(event: &str, body: Value) -> PendingInteraction {
        let sid = SessionId::new("s1");
        let rid = RequestId::new("r1");
        let d = DecisionContext {
            map: ctx(&sid),
            request: &rid,
            expires_at: None,
            managed_rules_only: false,
            bypass_available: false,
        };
        map_decision(event, &body, &d).unwrap()
    }

    fn pick(id: &str) -> InteractionAnswer {
        InteractionAnswer { option_id: Some(id.into()), ..Default::default() }
    }

    #[test]
    fn a_permission_card_says_what_kind_of_thing_it_asks_for() {
        let kind = |tool: &str, server: Option<Value>| {
            let mut body = json!({ "tool_name": tool, "tool_input": {} });
            if let Some(s) = server {
                body["mcp_server"] = s;
            }
            card("PermissionRequest", body).request.payload.get("toolKind").cloned()
        };
        assert_eq!(kind("Bash", None), Some(json!("bash")));
        assert_eq!(kind("PowerShell", None), Some(json!("bash")));
        assert_eq!(kind("MultiEdit", None), Some(json!("edit")));
        assert_eq!(kind("Write", None), Some(json!("write")));
        assert_eq!(kind("Glob", None), Some(json!("search")));
        assert_eq!(kind("WebSearch", None), Some(json!("web")));
        assert_eq!(kind("Agent", None), Some(json!("task")));
        assert_eq!(kind("mcp__tracker__create", None), Some(json!("mcp")));
        assert_eq!(kind("create_issue", Some(json!({ "name": "tracker" }))), Some(json!("mcp")));
        assert_eq!(kind("Workflow", None), Some(json!("workflow")));
        assert_eq!(kind("SomethingNew", None), None);
        // Questions and plans are cards of their own kind.
        let q = card("PermissionRequest", json!({ "tool_name": "ExitPlanMode", "tool_input": {} }));
        assert!(q.request.payload.get("toolKind").is_none());
    }

    fn questions() -> PendingInteraction {
        card(
            "PermissionRequest",
            json!({ "tool_name": "AskUserQuestion", "tool_input": { "questions": [
                { "question": "Which color?", "header": "Color", "options": [{ "label": "Blue" }, { "label": "Red" }], "multiSelect": false },
                { "question": "Which sizes?", "options": [{ "label": "S" }, { "label": "M" }, { "label": "L" }], "multiSelect": true },
                { "question": "Anything else?", "options": [{ "label": "No" }], "multiSelect": false }
            ] } }),
        )
    }

    #[test]
    fn a_permission_record_says_how_it_was_answered_and_what_an_always_answer_saved() {
        let sugg = json!([
            { "type": "addRules", "rules": [{ "toolName": "Bash", "ruleContent": "npm test:*" }], "behavior": "allow", "destination": "localSettings" },
            { "type": "addDirectories", "directories": ["C:\\notes"], "destination": "session" },
            { "type": "setMode", "mode": "acceptEdits", "destination": "session" }
        ]);
        let p = card(
            "PermissionRequest",
            json!({ "tool_name": "Bash", "tool_input": { "command": "npm test" }, "permission_suggestions": sugg }),
        );
        let record = |a: &InteractionAnswer| serde_json::to_value(answer_record(&p, a).unwrap()).unwrap();
        assert_eq!(
            record(&pick("allow-once")),
            json!({ "kind": "permission", "outcome": "allowOnce", "rule": null, "mode": null, "scope": null, "note": null })
        );
        assert_eq!(
            record(&pick("always-0")),
            json!({ "kind": "permission", "outcome": "allowAlways", "rule": "Bash(npm test:*)", "mode": null, "scope": "localSettings", "note": null })
        );
        // The scope the user picked, when the card offered it; another one is not believed.
        let to = |d: &str| InteractionAnswer { destination: Some(d.into()), ..pick("always-0") };
        assert_eq!(record(&to("session"))["outcome"], "allowSession");
        assert_eq!(record(&to("session"))["scope"], "session");
        assert_eq!(record(&to("cliArg"))["scope"], "localSettings");
        assert_eq!(record(&pick("always-1"))["rule"], "C:\\notes");
        assert_eq!(record(&pick("always-1"))["outcome"], "allowSession");
        // A mode is the mode, for the step to say in the card's words; it saved no rule.
        assert_eq!(
            record(&pick("always-2")),
            json!({ "kind": "permission", "outcome": "allowSession", "rule": null, "mode": "acceptEdits", "scope": "session", "note": null })
        );
        // A deny keeps its reason; an allow never carries one.
        let deny = InteractionAnswer { message: Some("  run only the unit tests\u{7} ".into()), ..pick("deny") };
        assert_eq!(record(&deny)["note"], "run only the unit tests");
        assert_eq!(record(&InteractionAnswer { message: Some("x".into()), ..pick("allow-once") })["note"], json!(null));
        assert_eq!(record(&InteractionAnswer::default())["outcome"], "deny");
        assert!(answer_record(&p, &pick("nope")).is_none());
    }

    #[test]
    fn a_question_record_keeps_every_answer_with_the_users_own_words_and_skips() {
        let p = questions();
        let answer = InteractionAnswer {
            form_values: Some(json!({ "q0": "Teal, the logo's", "q1": ["S", "L"] })),
            ..pick("submit")
        };
        let r = serde_json::to_value(answer_record(&p, &answer).unwrap()).unwrap();
        assert_eq!(r["kind"], "question");
        assert_eq!(r["skipped"], false);
        assert_eq!(
            r["answers"][0],
            json!({ "question": "Which color?", "header": "Color", "chosen": [{ "text": "Teal, the logo's", "own": true }] })
        );
        assert_eq!(r["answers"][1]["chosen"], json!([{ "text": "S", "own": false }, { "text": "L", "own": false }]));
        assert_eq!(r["answers"][2]["chosen"], json!([]), "a skipped question has no answer");
        // What reaches the CLI leaves the skipped one out.
        let body = answer_body(&p, &answer).unwrap().unwrap();
        assert_eq!(
            body["hookSpecificOutput"]["decision"]["updatedInput"]["answers"],
            json!({ "Which color?": "Teal, the logo's", "Which sizes?": "S, L" })
        );
        // Nothing answered is no answer; the card's Skip declines.
        assert!(answer_body(&p, &InteractionAnswer { form_values: Some(json!({})), ..pick("submit") }).is_err());
        let declined = answer_record(&p, &pick("decline")).unwrap();
        let AnswerRecord::Question { answers, skipped, .. } = declined else { panic!("a question record") };
        assert!(skipped && answers.len() == 3 && answers.iter().all(|a| a.chosen.is_empty()));
    }

    #[test]
    fn records_are_capped() {
        let long = "a".repeat(RECORD_TEXT + 50);
        let many: Vec<Value> = (0..14)
            .map(|i| json!({ "question": format!("Q{i}"), "options": [{ "label": "x" }], "multiSelect": true }))
            .collect();
        let p =
            card("PermissionRequest", json!({ "tool_name": "AskUserQuestion", "tool_input": { "questions": many } }));
        let own: Vec<String> = (0..30).map(|i| format!("own {i}")).collect();
        let answer = InteractionAnswer { form_values: Some(json!({ "q0": own })), ..pick("submit") };
        let AnswerRecord::Question { answers, .. } = answer_record(&p, &answer).unwrap() else { panic!() };
        assert_eq!(answers.len(), 10);
        assert_eq!(answers[0].chosen.len(), 20);
        let deny = InteractionAnswer { message: Some(long), ..pick("deny") };
        let bash = card("PermissionRequest", json!({ "tool_name": "Bash", "tool_input": {} }));
        let AnswerRecord::Permission { note, .. } = answer_record(&bash, &deny).unwrap() else { panic!() };
        assert_eq!(note.unwrap().chars().count(), RECORD_TEXT);
    }

    #[test]
    fn a_plan_record_says_approved_or_kept_with_the_feedback() {
        let p = card(
            "PermissionRequest",
            json!({ "tool_name": "ExitPlanMode", "tool_input": { "plan": "# Plan" }, "permission_suggestions": [
                { "type": "setMode", "mode": "acceptEdits", "destination": "session" }
            ] }),
        );
        let record = |a: &InteractionAnswer| serde_json::to_value(answer_record(&p, a).unwrap()).unwrap();
        assert_eq!(record(&pick("approve")), json!({ "kind": "plan", "approved": true, "mode": null, "note": null }));
        assert_eq!(record(&pick("approve-mode-0"))["mode"], "acceptEdits");
        let keep = InteractionAnswer { message: Some("Split the second step.".into()), ..pick("keep-planning") };
        assert_eq!(
            record(&keep),
            json!({ "kind": "plan", "approved": false, "mode": null, "note": "Split the second step." })
        );
    }

    #[test]
    fn an_elicitation_record_never_holds_what_was_typed() {
        let p = card(
            "Elicitation",
            json!({ "mcp_server_name": "tracker", "mode": "form", "requested_schema": { "type": "object", "properties": { "token": { "type": "string" } } } }),
        );
        let answer = InteractionAnswer { form_values: Some(json!({ "token": "s3cret-value" })), ..pick("accept") };
        let r = answer_record(&p, &answer).unwrap();
        assert_eq!(
            serde_json::to_value(&r).unwrap(),
            json!({ "kind": "elicitation", "outcome": "accepted", "server": "tracker" })
        );
        assert!(!serde_json::to_string(&r).unwrap().contains("s3cret"));
        let outcome = |a: &InteractionAnswer| match answer_record(&p, a).unwrap() {
            AnswerRecord::Elicitation { outcome, .. } => outcome,
            _ => panic!(),
        };
        assert_eq!(outcome(&pick("decline")), ElicitationOutcome::Declined);
        assert_eq!(outcome(&pick("cancel")), ElicitationOutcome::Cancelled);
        assert_eq!(outcome(&InteractionAnswer::default()), ElicitationOutcome::Cancelled);
        let url =
            card("Elicitation", json!({ "mcp_server_name": "tracker", "mode": "url", "url": "https://x.example" }));
        assert!(matches!(
            answer_record(&url, &pick("open-url")),
            Some(AnswerRecord::Elicitation { outcome: ElicitationOutcome::Opened, .. })
        ));
    }
}
