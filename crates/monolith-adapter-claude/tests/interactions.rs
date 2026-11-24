//! Interaction cards from decision-hook fixtures and the exact response bodies of each
//! answer (brief §8.4, A.2; B2 HOOK-34, HOOK-37, HOOK-40, HOOK-101, CLN-49, CLN-53).

#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::path::Path;

use monolith_adapter_claude::mapper::{
    AnswerError, DecisionContext, MAX_FREE_TEXT, MapContext, PendingInteraction, answer_body, check_response_body,
    decision_response, map_decision,
};
use monolith_bridge::DecisionResponse;
use monolith_core::{EventKind, InteractionAnswer, InteractionKind, OptionKind, RequestId, SessionId, Timestamp};
use serde_json::{Value, json};

fn load(name: &str) -> Value {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/2.1.330/hooks").join(format!("{name}.json"));
    serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
}

struct Ctx {
    session: SessionId,
    request: RequestId,
}

impl Ctx {
    fn new() -> Ctx {
        Ctx { session: SessionId::new("s1"), request: RequestId::new("r1") }
    }

    fn decision(&self, managed_rules_only: bool, bypass_available: bool) -> DecisionContext<'_> {
        DecisionContext {
            map: MapContext { session: &self.session, ts: Timestamp(1_000), cli_version: Some("2.1.330") },
            request: &self.request,
            expires_at: Some(Timestamp(601_000)),
            managed_rules_only,
            bypass_available,
            choose_scope: false,
            question_free_text: false,
        }
    }

    /// A structured chat's card: "allow" rules carry the scope picker.
    fn chat_decision(&self) -> DecisionContext<'_> {
        DecisionContext { choose_scope: true, ..self.decision(false, false) }
    }
}

fn card(name: &str, ctx: &DecisionContext<'_>) -> PendingInteraction {
    let body = load(name);
    map_decision(body["hook_event_name"].as_str().unwrap(), &body, ctx).unwrap()
}

fn pick(id: &str) -> InteractionAnswer {
    InteractionAnswer {
        option_id: Some(id.into()),
        form_values: None,
        message: None,
        destination: None,
        interrupt: false,
    }
}

fn answer(p: &PendingInteraction, a: &InteractionAnswer) -> Value {
    let body = answer_body(p, a).unwrap().unwrap();
    assert_eq!(check_response_body(&body), Vec::<String>::new(), "{body}");
    body
}

#[test]
fn tool_approval_offers_exactly_the_suggestions_it_can_echo() {
    let c = Ctx::new();
    let p = card("PermissionRequest-bash", &c.decision(false, false));
    let r = &p.request;
    assert_eq!(r.kind, InteractionKind::Permission);
    assert_eq!(r.title, "Bash");
    assert_eq!(r.id, RequestId::new("r1"));
    assert_eq!(r.expires_at, Some(Timestamp(601_000)));
    assert_eq!(r.payload["toolInput"]["command"], "rm -rf node_modules", "the full input is shown");
    let ids: Vec<&str> = r.options.iter().map(|o| o.id.as_str()).collect();
    // bypassPermissions (not enabled), the unknown type and the unknown destination are left out.
    assert_eq!(ids, vec!["allow-once", "always-0", "always-1", "always-2", "always-4", "deny"]);
    let o = |id: &str| r.options.iter().find(|o| o.id == id).unwrap();
    assert_eq!(o("always-0").kind, OptionKind::AllowAlways);
    assert_eq!(o("always-0").scope.as_deref(), Some("localSettings"));
    assert_eq!(o("always-0").label, "Always allow Bash(rm -rf node_modules) in this project (for you)");
    assert_eq!(o("always-1").label, "Always allow Bash(rm -rf node_modules) in this project, for everyone");
    assert_eq!(o("always-2").kind, OptionKind::AllowSession);
    assert_eq!(o("always-2").scope.as_deref(), Some("session"));
    assert_eq!(o("always-2").label, "Allow, and switch to Accept edits for this chat");
    assert_eq!(o("always-4").label, "Allow, and add C:\\work\\other for this chat");
    assert!(r.options.iter().all(|o| o.scopes.is_empty()), "no scope picker outside structured chats");
    assert_eq!(o("allow-once").kind, OptionKind::AllowOnce);
    assert_eq!(o("deny").kind, OptionKind::Deny);

    assert_eq!(
        answer(&p, &pick("allow-once")),
        json!({ "hookSpecificOutput": { "hookEventName": "PermissionRequest", "decision": { "behavior": "allow" } } })
    );
    let suggestions = load("PermissionRequest-bash")["permission_suggestions"].clone();
    assert_eq!(
        answer(&p, &pick("always-1")),
        json!({ "hookSpecificOutput": { "hookEventName": "PermissionRequest", "decision": {
            "behavior": "allow", "updatedPermissions": [suggestions[1].clone()] } } }),
        "echoes exactly the chosen suggestion"
    );
    assert_eq!(
        answer(
            &p,
            &InteractionAnswer {
                option_id: Some("deny".into()),
                form_values: None,
                message: Some("use npm ci".into()),
                destination: None,
                interrupt: false,
            }
        ),
        json!({ "hookSpecificOutput": { "hookEventName": "PermissionRequest", "decision": {
            "behavior": "deny", "message": "use npm ci", "interrupt": false } } })
    );
    // Never updatedInput for tool arguments, whatever the form values say.
    let sneaky = InteractionAnswer {
        option_id: Some("allow-once".into()),
        form_values: Some(json!({ "command": "rm -rf /" })),
        message: None,
        destination: None,
        interrupt: false,
    };
    assert!(answer(&p, &sneaky)["hookSpecificOutput"]["decision"].get("updatedInput").is_none());
    assert_eq!(answer_body(&p, &pick("always-3")), Err(AnswerError::UnknownOption("always-3".into())));
    assert_eq!(answer_body(&p, &InteractionAnswer::hand_back()), Ok(None));
    assert_eq!(
        decision_response(answer_body(&p, &InteractionAnswer::hand_back()).unwrap()),
        DecisionResponse::HandBack
    );

    // Bypass is offered only when the user enabled it for the session and policy allows it.
    let with_bypass = card("PermissionRequest-bash", &c.decision(false, true));
    assert!(with_bypass.request.options.iter().any(|o| o.id == "always-3"));
    // Under allowManagedPermissionRulesOnly no rule-saving option is offered.
    let managed = card("PermissionRequest-bash", &c.decision(true, false));
    let ids: Vec<&str> = managed.request.options.iter().map(|o| o.id.as_str()).collect();
    assert_eq!(ids, vec!["allow-once", "always-2", "always-4", "deny"]);

    let opened = p.opened_event(&c.decision(false, false).map);
    assert_eq!(opened.kind, EventKind::InteractionOpened);
    assert_eq!(opened.payload["request"]["id"], "r1");
}

#[test]
fn structured_cards_let_the_user_pick_where_an_allow_rule_is_saved() {
    let c = Ctx::new();
    let p = card("PermissionRequest-bash", &c.chat_decision());
    let r = &p.request;
    let ids: Vec<&str> = r.options.iter().map(|o| o.id.as_str()).collect();
    // The projectSettings suggestion has the same rule: one option, its scope in the picker.
    assert_eq!(ids, vec!["allow-once", "always-0", "always-2", "always-4", "deny"]);
    let o = |id: &str| r.options.iter().find(|o| o.id == id).unwrap();
    assert_eq!(o("always-0").scope.as_deref(), Some("localSettings"), "the CLI's suggestion is the default");
    assert_eq!(o("always-0").scopes, vec!["localSettings", "session", "projectSettings", "userSettings"]);
    assert!(o("always-2").scopes.is_empty(), "setMode keeps its own scope");
    assert!(o("always-4").scopes.is_empty(), "directories keep their own scope");
    // A chat keeps an added folder in its Folders list (W2-06, cli-features B10).
    assert_eq!(o("always-4").label, "Allow, and add this folder to the chat");
    assert_eq!(o("always-4").kind, OptionKind::AllowSession);
    let two = json!({ "hook_event_name": "PermissionRequest", "tool_name": "Read", "tool_input": { "file_path": "C:\\a\\x" },
        "permission_suggestions": [{ "type": "addDirectories", "directories": ["C:\\a", "C:\\b"], "destination": "session" },
            { "type": "addDirectories", "directories": ["C:\\a"], "destination": "localSettings" }] });
    let dirs = map_decision("PermissionRequest", &two, &c.chat_decision()).unwrap();
    let labels: Vec<&str> = dirs.request.options.iter().map(|o| o.label.as_str()).collect();
    assert_eq!(
        labels,
        vec![
            "Allow once",
            "Allow, and add these folders to the chat",
            "Allow, and add C:\\a in this project (for you)",
            "Deny"
        ]
    );

    let suggestion = load("PermissionRequest-bash")["permission_suggestions"][0].clone();
    let with = |dest: Option<&str>| InteractionAnswer { destination: dest.map(str::to_string), ..pick("always-0") };
    let updated = |a: &InteractionAnswer| answer(&p, a)["hookSpecificOutput"]["decision"]["updatedPermissions"].clone();
    assert_eq!(updated(&with(None)), json!([suggestion.clone()]), "no pick: the CLI's own suggestion");
    let mut user = suggestion.clone();
    user["destination"] = json!("userSettings");
    assert_eq!(updated(&with(Some("userSettings"))), json!([user]), "only the destination changes");
    let mut session = suggestion.clone();
    session["destination"] = json!("session");
    assert_eq!(updated(&with(Some("session"))), json!([session]));
    assert!(matches!(answer_body(&p, &with(Some("cliArg"))), Err(AnswerError::Invalid(_))));
    assert!(
        matches!(
            answer_body(&p, &InteractionAnswer { destination: Some("userSettings".into()), ..pick("always-2") }),
            Err(AnswerError::Invalid(_))
        ),
        "no re-scoping where the card offered no picker"
    );
    // Outside structured chats a destination is never taken.
    let pty = card("PermissionRequest-bash", &c.decision(false, false));
    assert!(matches!(answer_body(&pty, &with(Some("userSettings"))), Err(AnswerError::Invalid(_))));

    // A session-only suggestion (the user's real Read card) can be saved for the project.
    let read = json!({ "hook_event_name": "PermissionRequest", "tool_name": "Read", "tool_input": { "file_path": "C:\\x\\a.txt" },
        "permission_suggestions": [{ "type": "addRules", "rules": [{ "toolName": "Read", "ruleContent": "//c/x/**" }], "behavior": "allow", "destination": "session" }] });
    let p = map_decision("PermissionRequest", &read, &c.chat_decision()).unwrap();
    let always = p.request.options.iter().find(|o| o.id == "always-0").unwrap();
    assert_eq!(always.label, "Allow Read(//c/x/**) for this chat");
    assert_eq!(always.kind, OptionKind::AllowSession);
    assert_eq!(always.scopes, vec!["session", "localSettings", "projectSettings", "userSettings"]);
    let a = InteractionAnswer { destination: Some("localSettings".into()), ..pick("always-0") };
    assert_eq!(
        answer(&p, &a)["hookSpecificOutput"]["decision"]["updatedPermissions"][0]["destination"],
        "localSettings"
    );
    // Managed rules only: no rule option, so nothing to re-scope.
    let managed =
        map_decision("PermissionRequest", &read, &DecisionContext { choose_scope: true, ..c.decision(true, false) })
            .unwrap();
    assert!(managed.request.options.iter().all(|o| o.id != "always-0"));
}

#[test]
fn ask_user_question_becomes_a_form_and_echoes_the_questions() {
    let c = Ctx::new();
    let p = card("PermissionRequest-askuserquestion", &c.decision(false, false));
    assert_eq!(p.request.kind, InteractionKind::Question);
    let form = p.request.form.clone().unwrap();
    assert_eq!(form["type"], "object");
    assert_eq!(form["properties"]["q0"]["enum"], json!(["React", "Vue"]));
    assert_eq!(form["properties"]["q0"]["title"], "Which framework?");
    assert_eq!(form["properties"]["q1"]["type"], "array");
    assert_eq!(form["properties"]["q1"]["items"]["enum"], json!(["Windows", "macOS", "Linux"]));
    assert_eq!(form["required"], json!(["q0", "q1"]));
    let ids: Vec<&str> = p.request.options.iter().map(|o| o.id.as_str()).collect();
    assert_eq!(ids, vec!["submit", "decline"]);

    let submit = InteractionAnswer {
        option_id: Some("submit".into()),
        form_values: Some(json!({ "q0": "React", "q1": ["Windows", "Linux"] })),
        message: None,
        destination: None,
        interrupt: false,
    };
    let questions = load("PermissionRequest-askuserquestion")["tool_input"]["questions"].clone();
    assert_eq!(
        answer(&p, &submit),
        json!({ "hookSpecificOutput": { "hookEventName": "PermissionRequest", "decision": {
            "behavior": "allow",
            "updatedInput": { "questions": questions, "answers": { "Which framework?": "React", "Which targets?": "Windows, Linux" } }
        } } })
    );
    let invented = InteractionAnswer {
        option_id: Some("submit".into()),
        form_values: Some(json!({ "q0": "Svelte", "q1": ["Windows"] })),
        message: None,
        destination: None,
        interrupt: false,
    };
    assert!(matches!(answer_body(&p, &invented), Err(AnswerError::Invalid(_))));
    let missing = InteractionAnswer {
        option_id: Some("submit".into()),
        form_values: Some(json!({ "q0": "React" })),
        message: None,
        destination: None,
        interrupt: false,
    };
    assert_eq!(answer_body(&p, &missing), Err(AnswerError::MissingFormValues));
    assert_eq!(answer(&p, &pick("decline"))["hookSpecificOutput"]["decision"]["behavior"], "deny");
}

/// V1 (spike-v1.md Constants, b1-main:67): on the stdio host the answer "Green" to a Red/Blue
/// question reached Claude as given, so a question may be answered in the user's own words.
#[test]
fn a_question_on_the_stdio_host_takes_the_users_own_words() {
    let c = Ctx::new();
    let ctx = DecisionContext { question_free_text: true, ..c.decision(false, false) };
    let p = card("PermissionRequest-askuserquestion", &ctx);
    let form = p.request.form.clone().unwrap();
    let own = json!({ "type": "string", "minLength": 1, "maxLength": MAX_FREE_TEXT });
    assert_eq!(
        form["properties"]["q0"]["anyOf"],
        json!([{ "type": "string", "enum": ["React", "Vue"] }, own]),
        "a label or the user's own words"
    );
    assert!(form["properties"]["q0"].get("enum").is_none());
    assert_eq!(form["properties"]["q1"]["items"]["anyOf"][1], own);
    let submit = |values: serde_json::Value| InteractionAnswer {
        option_id: Some("submit".into()),
        form_values: Some(values),
        message: None,
        destination: None,
        interrupt: false,
    };
    let body = answer(&p, &submit(json!({ "q0": "Svelte", "q1": ["Windows", "BeOS"] })));
    assert_eq!(
        body["hookSpecificOutput"]["decision"]["updatedInput"]["answers"],
        json!({ "Which framework?": "Svelte", "Which targets?": "Windows, BeOS" })
    );
    for bad in [json!("  "), json!("x".repeat(MAX_FREE_TEXT + 1))] {
        let e = answer_body(&p, &submit(json!({ "q0": bad, "q1": ["Windows"] })));
        assert!(matches!(e, Err(AnswerError::Invalid(_))), "{e:?}");
    }
}

#[test]
fn plan_approval_options_and_answers() {
    let c = Ctx::new();
    let p = card("PermissionRequest-exitplanmode", &c.decision(false, false));
    assert_eq!(p.request.kind, InteractionKind::PlanApproval);
    assert!(p.request.payload["toolInput"]["plan"].as_str().unwrap().starts_with("## Refactor auth"));
    let ids: Vec<&str> = p.request.options.iter().map(|o| o.id.as_str()).collect();
    // Only the setMode suggestion with destination session becomes an option.
    assert_eq!(ids, vec!["approve", "approve-mode-0", "keep-planning"]);
    assert_eq!(p.request.options[1].label, "Approve and accept edits");
    let input = load("PermissionRequest-exitplanmode")["tool_input"].clone();
    let sugg = load("PermissionRequest-exitplanmode")["permission_suggestions"][0].clone();
    assert_eq!(
        answer(&p, &pick("approve")),
        json!({ "hookSpecificOutput": { "hookEventName": "PermissionRequest", "decision": { "behavior": "allow", "updatedInput": input } } })
    );
    assert_eq!(
        answer(&p, &pick("approve-mode-0")),
        json!({ "hookSpecificOutput": { "hookEventName": "PermissionRequest", "decision": {
            "behavior": "allow", "updatedInput": input, "updatedPermissions": [sugg] } } })
    );
    let feedback = InteractionAnswer {
        option_id: Some("keep-planning".into()),
        form_values: None,
        message: Some("Add a migration step".into()),
        destination: None,
        interrupt: false,
    };
    assert_eq!(
        answer(&p, &feedback),
        json!({ "hookSpecificOutput": { "hookEventName": "PermissionRequest", "decision": {
            "behavior": "deny", "message": "Add a migration step", "interrupt": false } } })
    );

    // Without a setMode suggestion there is no "accept edits" option (nothing is synthesized).
    let mut body = load("PermissionRequest-exitplanmode");
    body.as_object_mut().unwrap().remove("permission_suggestions");
    let plain = map_decision("PermissionRequest", &body, &c.decision(false, false)).unwrap();
    let ids: Vec<&str> = plain.request.options.iter().map(|o| o.id.as_str()).collect();
    assert_eq!(ids, vec!["approve", "keep-planning"]);
}

#[test]
fn elicitations_form_and_url() {
    let c = Ctx::new();
    let p = card("Elicitation-form", &c.decision(false, false));
    assert_eq!(p.request.kind, InteractionKind::Elicitation);
    assert_eq!(p.request.form.clone().unwrap()["properties"]["username"]["type"], "string");
    let accept = InteractionAnswer {
        option_id: Some("accept".into()),
        form_values: Some(json!({ "username": "alice", "extra": "dropped" })),
        message: None,
        destination: None,
        interrupt: false,
    };
    assert_eq!(
        answer(&p, &accept),
        json!({ "hookSpecificOutput": { "hookEventName": "Elicitation", "action": "accept", "content": { "username": "alice" } } })
    );
    assert_eq!(
        answer(&p, &pick("decline")),
        json!({ "hookSpecificOutput": { "hookEventName": "Elicitation", "action": "decline" } })
    );
    assert_eq!(
        answer(&p, &pick("cancel")),
        json!({ "hookSpecificOutput": { "hookEventName": "Elicitation", "action": "cancel" } })
    );
    assert_eq!(p.url_to_open(), None);

    let u = card("Elicitation-url", &c.decision(false, false));
    assert_eq!(u.url_to_open(), Some("https://auth.example.com/login"));
    assert!(u.request.form.is_none());
    let ids: Vec<&str> = u.request.options.iter().map(|o| o.id.as_str()).collect();
    assert_eq!(ids, vec!["open-url", "decline", "cancel"]);
    assert_eq!(
        answer(&u, &pick("open-url")),
        json!({ "hookSpecificOutput": { "hookEventName": "Elicitation", "action": "accept" } })
    );
}

#[test]
fn response_bodies_never_carry_forbidden_fields() {
    let bad = json!({ "hookSpecificOutput": { "hookEventName": "PermissionRequest", "additionalContext": "x", "decision": { "behavior": "allow" } } });
    assert!(!check_response_body(&bad).is_empty());
    let bad = json!({ "hookSpecificOutput": { "hookEventName": "PermissionRequest", "decision": { "behavior": "deny", "updatedPermissions": [] , "interrupt": false} } });
    assert!(!check_response_body(&bad).is_empty());
    let bad =
        json!({ "systemMessage": "hi", "hookSpecificOutput": { "hookEventName": "Elicitation", "action": "accept" } });
    assert!(!check_response_body(&bad).is_empty());
    let bad = json!({ "hookSpecificOutput": { "hookEventName": "PreToolUse", "permissionDecision": "allow" } });
    assert!(!check_response_body(&bad).is_empty());
}
