#![allow(clippy::unwrap_used, clippy::expect_used)]

use serde_json::json;

use super::*;
use crate::json_edit::quoted;

// ---------------------------------------------------------------------------------------
// Random files and operations
// ---------------------------------------------------------------------------------------

/// A small generator (xorshift): the same files every run.
struct Dice(u64);

impl Dice {
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0
    }

    fn below(&mut self, n: usize) -> usize {
        usize::try_from(self.next() % n as u64).unwrap()
    }

    fn one_in(&mut self, n: usize) -> bool {
        self.below(n) == 0
    }

    fn pick<'a, T>(&mut self, of: &'a [T]) -> &'a T {
        &of[self.below(of.len())]
    }
}

const TEXTS: &[&str] = &[
    "Bash(cargo test:*)",
    "Read(//c/src/notes/**)",
    "a \"quoted\" \\ text",
    "tab\there",
    "é😀\u{202e}x",
    "",
    "/",
    "}{][,:",
];

/// A JSON text with a layout of its own at every place.
struct Writer<'a> {
    dice: &'a mut Dice,
    newline: &'static str,
    step: &'static str,
    out: String,
}

impl Writer<'_> {
    fn gap(&mut self, depth: usize, lines: bool) {
        if lines {
            self.out.push_str(self.newline);
            if self.dice.one_in(12) {
                self.out.push_str(self.newline);
            }
            for _ in 0..depth {
                self.out.push_str(self.step);
            }
        } else if self.dice.one_in(3) {
            self.out.push(' ');
        }
    }

    fn string(&mut self, text: &str) {
        let plain = quoted(text);
        // Now and then in another spelling of the same text.
        let spelled = if self.dice.one_in(6) { plain.replace('/', "\\/").replace('B', "\\u0042") } else { plain };
        self.out.push_str(&spelled);
    }

    fn value(&mut self, value: &Value, depth: usize) {
        let lines = !self.dice.one_in(4);
        match value {
            Value::Array(items) => {
                self.out.push('[');
                for (i, item) in items.iter().enumerate() {
                    if i > 0 {
                        self.out.push(',');
                    }
                    self.gap(depth + 1, lines);
                    self.value(item, depth + 1);
                }
                self.gap(depth, lines && !items.is_empty());
                self.out.push(']');
            }
            Value::Object(members) => {
                let mut members: Vec<(&String, &Value)> = members.iter().collect();
                for i in (1..members.len()).rev() {
                    let j = self.dice.below(i + 1);
                    members.swap(i, j);
                }
                self.out.push('{');
                let n = members.len();
                for (i, (key, item)) in members.into_iter().enumerate() {
                    if i > 0 {
                        self.out.push(',');
                    }
                    self.gap(depth + 1, lines);
                    self.string(key);
                    self.out.push(':');
                    self.gap(0, false);
                    self.value(item, depth + 1);
                }
                self.gap(depth, lines && n > 0);
                self.out.push('}');
            }
            Value::String(text) => self.string(text),
            other => self.out.push_str(&other.to_string()),
        }
    }
}

fn rules(dice: &mut Dice) -> Value {
    let n = dice.below(5);
    Value::Array((0..n).map(|_| if dice.one_in(9) { json!(dice.below(9)) } else { json!(dice.pick(TEXTS)) }).collect())
}

fn handler(dice: &mut Dice) -> Value {
    json!({ "type": "command", "command": format!("node {}.js", dice.below(9)), "timeout": dice.below(60) })
}

fn group(dice: &mut Dice) -> Value {
    if dice.one_in(6) {
        return handler(dice);
    }
    let n = 1 + dice.below(3);
    let hooks: Vec<Value> = (0..n).map(|_| handler(dice)).collect();
    match dice.below(4) {
        0 => json!({ "hooks": hooks }),
        1 => json!({ "matcher": "", "hooks": hooks }),
        _ => json!({ "matcher": dice.pick(&["Write", "Edit|Write"]), "hooks": hooks, "x": [1, { "y": null }] }),
    }
}

fn hooks(dice: &mut Dice) -> Value {
    let mut out = Map::new();
    for event in ["PreToolUse", "Stop", "SessionStart"] {
        if dice.one_in(2) {
            let n = 1 + dice.below(3);
            out.insert(event.into(), Value::Array((0..n).map(|_| group(dice)).collect()));
        }
    }
    Value::Object(out)
}

fn settings(dice: &mut Dice) -> Value {
    let mut out = Map::new();
    if !dice.one_in(3) {
        let mut permissions = Map::new();
        for list in RuleBehavior::ALL {
            if !dice.one_in(3) {
                permissions.insert(list.key().into(), rules(dice));
            }
        }
        if dice.one_in(2) {
            permissions.insert("additionalDirectories".into(), json!(["..\\docs"]));
        }
        out.insert(PERMISSIONS.into(), Value::Object(permissions));
    }
    if dice.one_in(2) {
        let mut overrides = Map::new();
        for name in ["review", "a skill"] {
            if dice.one_in(2) {
                overrides.insert(name.into(), json!(dice.pick(&["off", "name-only"])));
            }
        }
        out.insert(SKILL_OVERRIDES.into(), Value::Object(overrides));
    }
    if dice.one_in(2) {
        let mut denied = Vec::new();
        for _ in 0..dice.below(4) {
            denied.push(match dice.below(4) {
                0 => json!({ "serverName": "tracker" }),
                1 => json!({ "serverName": "tracker", "note": 1 }),
                2 => json!({ "serverUrl": "https://x/*" }),
                _ => json!({ "serverCommand": ["node", "x"] }),
            });
        }
        out.insert(DENIED_SERVERS.into(), Value::Array(denied));
    }
    if dice.one_in(2) {
        let n = dice.below(4);
        let names: Vec<Value> = (0..n).map(|_| json!(dice.pick(&["tracker", "db"]))).collect();
        out.insert(DISABLED_PROJECT_SERVERS.into(), Value::Array(names));
    }
    if !dice.one_in(3) {
        out.insert(HOOKS.into(), hooks(dice));
    }
    for key in ["env", "model", "statusLine"] {
        if dice.one_in(2) {
            out.insert(key.into(), json!({ "A": dice.pick(TEXTS), "n": [1.5e-7, -0, true, null] }));
        }
    }
    Value::Object(out)
}

fn text_of(dice: &mut Dice, value: &Value) -> String {
    let newline = if dice.one_in(3) { "\r\n" } else { "\n" };
    let step = *dice.pick(&["  ", "    ", "\t"]);
    let mut w = Writer { dice, newline, step, out: String::new() };
    w.value(value, 0);
    let mut out = w.out;
    if dice.one_in(2) {
        out.push_str(newline);
    }
    out
}

/// Every handler there is.
fn all_hooks(value: &Value) -> Vec<HookRef> {
    let mut out = Vec::new();
    for (event, groups) in value.get(HOOKS).and_then(Value::as_object).into_iter().flatten() {
        for (group, g) in groups.as_array().into_iter().flatten().enumerate() {
            let list = g.get(HOOKS).and_then(Value::as_array).cloned().unwrap_or_else(|| vec![g.clone()]);
            for (handler, h) in list.iter().enumerate() {
                out.push(HookRef { event: event.clone(), group, handler, digest: hook_digest(h) });
            }
        }
    }
    out
}

fn op(dice: &mut Dice, value: &Value) -> Option<SettingsOp> {
    let off = dice.one_in(2);
    Some(match dice.below(8) {
        0 => {
            let list = *dice.pick(&RuleBehavior::ALL);
            let all = value.get(PERMISSIONS)?.get(list.key())?.as_array()?;
            let texts: Vec<usize> = (0..all.len()).filter(|i| all[*i].is_string()).collect();
            let index = *texts.get(dice.below(texts.len().max(1)))?;
            SettingsOp::RemoveRule { list, index, raw: all[index].as_str()?.to_string() }
        }
        1 => SettingsOp::InsertRule {
            list: *dice.pick(&RuleBehavior::ALL),
            index: dice.below(6),
            raw: (*dice.pick(TEXTS)).to_string(),
            cut: None,
        },
        2 => SettingsOp::SkillOverride { name: (*dice.pick(&["review", "new \"one\""])).into(), off },
        3 => SettingsOp::DenyServer { name: (*dice.pick(&["tracker", "x"])).into(), off },
        4 => SettingsOp::DisableProjectServer { name: (*dice.pick(&["tracker", "x"])).into(), off },
        5 => {
            let all = all_hooks(value);
            SettingsOp::TakeHook { hook: all.get(dice.below(all.len().max(1)))?.clone() }
        }
        6 => {
            let at = HookPlace {
                event: (*dice.pick(&["PreToolUse", "Notification"])).into(),
                matcher: if dice.one_in(2) { Some("Write".into()) } else { None },
                event_index: dice.below(4),
                group: dice.below(4),
                handler: dice.below(4),
            };
            let entry = HookEntry::new("{ \"type\": \"command\",\n  \"command\": \"x\" }")?;
            SettingsOp::PutHook { at, entry }
        }
        _ => {
            let all = all_hooks(value);
            let entry = HookEntry::new("{\"type\":\"http\",\"url\":\"https://x\"}")?;
            SettingsOp::ReplaceHook { hook: all.get(dice.below(all.len().max(1)))?.clone(), entry }
        }
    })
}

/// What an edit may leave behind when it is taken back: an empty object or list that was empty
/// before too is written without the space inside, and a key that becomes empty goes.
fn exact_undo(op: &SettingsOp, before: &Value) -> bool {
    match op {
        SettingsOp::RemoveRule { .. } | SettingsOp::TakeHook { .. } | SettingsOp::ReplaceHook { .. } => true,
        // Into a list that was there; the last entry of a list may have been two.
        SettingsOp::InsertRule { list, .. } => before
            .get(PERMISSIONS)
            .and_then(|p| p.get(list.key()))
            .and_then(Value::as_array)
            .is_some_and(|l| !l.is_empty()),
        SettingsOp::SkillOverride { off: true, .. } => {
            before.get(SKILL_OVERRIDES).is_none_or(|v| v.as_object().is_some_and(|o| !o.is_empty()))
        }
        SettingsOp::DenyServer { off: true, .. } => {
            before.get(DENIED_SERVERS).is_none_or(|v| v.as_array().is_some_and(|l| !l.is_empty()))
        }
        SettingsOp::DisableProjectServer { off: true, .. } => {
            before.get(DISABLED_PROJECT_SERVERS).is_none_or(|v| v.as_array().is_some_and(|l| !l.is_empty()))
        }
        _ => false,
    }
}

#[test]
fn any_operation_on_any_file_changes_the_value_as_it_should_and_comes_back() {
    let (mut done, mut undone, mut exact) = (0, 0, 0);
    for seed in 1..6_000u64 {
        let mut dice = Dice(seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1);
        let value = settings(&mut dice);
        let text = text_of(&mut dice, &value);
        assert_eq!(serde_json::from_str::<Value>(&text).unwrap(), value, "the writer writes what it was given");
        let Some(op) = op(&mut dice, &value) else { continue };
        let (next, undo) = match edit(&text, &op) {
            Ok(done) => done,
            // A new handler into an event whose groups are written loosely fits nowhere else.
            Err(e) => panic!("{}: {e} in\n{text}", op.kind()),
        };
        if next == text {
            assert!(undo.is_none(), "nothing to take back");
            continue;
        }
        done += 1;
        assert!(verified(&text, &next, &op), "{}\n{text}\n{next}", op.kind());
        let Some(undo) = undo else { continue };
        let (back, _) = edit(&next, &undo).unwrap();
        assert!(verified(&next, &back, &undo), "{}\n{next}\n{back}", undo.kind());
        undone += 1;
        if exact_undo(&op, &value) && !value.as_object().unwrap().is_empty() {
            exact += 1;
            assert_eq!(back, text, "{} is taken back byte for byte", op.kind());
        }
    }
    assert!(done > 3_000 && undone > 2_500 && exact > 1_500, "{done} {undone} {exact}");
}

#[test]
fn the_check_sees_an_edit_that_hit_something_else() {
    let mut seen = 0;
    for seed in 1..3_000u64 {
        let mut dice = Dice(seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1);
        let value = settings(&mut dice);
        let text = text_of(&mut dice, &value);
        let (Some(a), Some(b)) = (op(&mut dice, &value), op(&mut dice, &value)) else { continue };
        let (Ok((one, _)), Ok((other, _))) = (edit(&text, &a), edit(&text, &b)) else { continue };
        let same =
            |x: &str, y: &str| serde_json::from_str::<Value>(x).unwrap() == serde_json::from_str::<Value>(y).unwrap();
        if one == text || same(&one, &other) {
            continue;
        }
        seen += 1;
        assert!(!verified(&text, &other, &a), "{} taken for {}", b.kind(), a.kind());
    }
    assert!(seen > 1_000, "{seen}");
    let op = SettingsOp::DisableProjectServer { name: "a".into(), off: true };
    assert!(!verified("{}", "{\"disabledMcpjsonServers\": [\"a\"]", &op), "not JSON any more");
    assert!(!verified("{}", "{}", &op), "nothing done");
}

#[test]
fn several_removals_come_back_one_by_one() {
    for seed in 1..400u64 {
        let mut dice = Dice(seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1);
        let value = json!({ "permissions": { "allow": ["a", "b", "c", "d", "e"] }, "z": 1 });
        let text = text_of(&mut dice, &value);
        let mut now = text.clone();
        let mut undos = Vec::new();
        for left in (1..=5).rev() {
            let index = dice.below(left);
            let parsed: Value = serde_json::from_str(&now).unwrap();
            let raw = parsed["permissions"]["allow"][index].as_str().unwrap().to_string();
            let (next, undo) = edit(&now, &SettingsOp::RemoveRule { list: RuleBehavior::Allow, index, raw }).unwrap();
            now = next;
            undos.push(undo.unwrap());
        }
        assert_eq!(serde_json::from_str::<Value>(&now).unwrap()["permissions"]["allow"], json!([]), "the list stays");
        for undo in undos.into_iter().rev() {
            now = edit(&now, &undo).unwrap().0;
        }
        assert_eq!(now, text, "in the order they were taken out, the last first");
    }
}

// ---------------------------------------------------------------------------------------
// One line of four hundred
// ---------------------------------------------------------------------------------------

/// A file of 400 lines in a layout nobody would generate.
fn long_file() -> String {
    let mut out =
        String::from("{\r\n\t\"model\"  :  \"opus\" ,\r\n\r\n\t\"permissions\" : {\r\n\t\t\"allow\":\r\n\t\t[\r\n");
    for i in 0..300 {
        out.push_str(&format!("\t\t\t   \"Bash(task-{i}:*)\",\r\n"));
    }
    out.push_str("\t\t\t\"Read(~/notes/**)\"\r\n\t\t] , \"ask\": [ \"Bash(git push:*)\" ]\r\n\t},\r\n\t\"env\": {\r\n");
    for i in 0..87 {
        out.push_str(&format!("\t\t\"VAR_{i}\":   \"\\u0041{i}\",\r\n"));
    }
    out.push_str("\t\t\"LAST\": \"x\"\r\n\t}\r\n}\r\n");
    assert_eq!(out.lines().count(), 400);
    out
}

#[test]
fn one_rule_of_a_long_file_is_one_line() {
    let text = long_file();
    let op = SettingsOp::RemoveRule { list: RuleBehavior::Allow, index: 150, raw: "Bash(task-150:*)".into() };
    let (next, undo) = edit(&text, &op).unwrap();
    let before: Vec<&str> = text.split("\r\n").collect();
    let after: Vec<&str> = next.split("\r\n").collect();
    assert_eq!(after.len(), before.len() - 1);
    let at = before.iter().position(|l| l.contains("task-150:")).unwrap();
    assert_eq!(after[..at], before[..at]);
    assert_eq!(after[at..], before[at + 1..]);
    assert_eq!(edit(&next, &undo.unwrap()).unwrap().0, text);

    // The last of the list: its line, and the comma before it.
    let op = SettingsOp::RemoveRule { list: RuleBehavior::Allow, index: 300, raw: "Read(~/notes/**)".into() };
    let (next, undo) = edit(&text, &op).unwrap();
    assert_eq!(next.len() + ",\r\n\t\t\t\"Read(~/notes/**)\"".len(), text.len());
    assert!(next.contains("\"Bash(task-299:*)\"\r\n\t\t] , \"ask\""));
    assert_eq!(edit(&next, &undo.unwrap()).unwrap().0, text);

    // The only one: the list stays, empty.
    let op = SettingsOp::RemoveRule { list: RuleBehavior::Ask, index: 0, raw: "Bash(git push:*)".into() };
    let (next, undo) = edit(&text, &op).unwrap();
    assert!(next.contains("\"ask\": []\r\n"));
    assert_eq!(edit(&next, &undo.unwrap()).unwrap().0, text);
}

// ---------------------------------------------------------------------------------------
// What each operation writes
// ---------------------------------------------------------------------------------------

#[track_caller]
fn edited(text: &str, op: &SettingsOp) -> String {
    let (next, _) = edit(text, op).unwrap();
    assert!(next == text || verified(text, &next, op));
    next
}

#[test]
fn a_rule_is_found_by_its_place_and_its_text() {
    let text = r#"{ "permissions": { "allow": ["a", 1, "a"] } }"#;
    let remove = |index, raw: &str| {
        edit(text, &SettingsOp::RemoveRule { list: RuleBehavior::Allow, index, raw: raw.into() }).map(|(t, _)| t)
    };
    assert_eq!(remove(2, "a").unwrap(), r#"{ "permissions": { "allow": ["a", 1] } }"#);
    for (index, raw) in [(0, "b"), (1, "a"), (3, "a")] {
        assert_eq!(remove(index, raw), Err(SettingsError::NotFound), "{index} {raw}");
    }
    let none = SettingsOp::RemoveRule { list: RuleBehavior::Deny, index: 0, raw: "a".into() };
    assert_eq!(edit(text, &none), Err(SettingsError::NotFound));
    assert_eq!(edit("{}", &none), Err(SettingsError::NotFound));
    // What the page shows of a long rule is enough to find it; all of it comes back.
    let long = "x".repeat(MAX_RAW + 50);
    let text = json!({ "permissions": { "deny": [long] } }).to_string();
    let op = SettingsOp::RemoveRule { list: RuleBehavior::Deny, index: 0, raw: shown_rule(&long).into() };
    let (next, undo) = edit(&text, &op).unwrap();
    assert_eq!(edit(&next, &undo.unwrap()).unwrap().0, text);
}

#[test]
fn a_rule_goes_where_there_is_no_list_yet() {
    let op = SettingsOp::InsertRule { list: RuleBehavior::Ask, index: 4, raw: "Bash".into(), cut: None };
    assert_eq!(edited("{}", &op), "{\n  \"permissions\": {\n    \"ask\": [\n      \"Bash\"\n    ]\n  }\n}");
    assert_eq!(
        edited("{\n  \"permissions\": {}\n}", &op),
        "{\n  \"permissions\": {\n    \"ask\": [\n      \"Bash\"\n    ]\n  }\n}"
    );
    assert_eq!(edited(r#"{"permissions":{"ask":["a"]}}"#, &op), r#"{"permissions":{"ask":["a", "Bash"]}}"#);
    // A cut of another rule is not used.
    let cut = json_edit::cut("[\"x\"]", &json_edit::parse("[\"x\"]").unwrap(), 0).unwrap().1;
    let op = SettingsOp::InsertRule { list: RuleBehavior::Ask, index: 0, raw: "Bash".into(), cut: Some(cut) };
    assert_eq!(edited(r#"{"permissions":{"ask":[]}}"#, &op), r#"{"permissions":{"ask":["Bash"]}}"#);
}

#[test]
fn each_switch_writes_its_own_key_and_leaves_none_behind() {
    let text = "{\n  \"model\": \"opus\"\n}\n";
    let both = |off| {
        [
            SettingsOp::SkillOverride { name: "review".into(), off },
            SettingsOp::DenyServer { name: "tracker".into(), off },
            SettingsOp::DisableProjectServer { name: "tracker".into(), off },
        ]
    };
    let want = [
        "{\n  \"model\": \"opus\",\n  \"skillOverrides\": {\n    \"review\": \"off\"\n  }\n}\n",
        "{\n  \"model\": \"opus\",\n  \"deniedMcpServers\": [\n    {\n      \"serverName\": \"tracker\"\n    }\n  ]\n}\n",
        "{\n  \"model\": \"opus\",\n  \"disabledMcpjsonServers\": [\n    \"tracker\"\n  ]\n}\n",
    ];
    for ((off, on), want) in both(true).iter().zip(&both(false)).zip(want) {
        let next = edited(text, off);
        assert_eq!(next, want);
        assert_eq!(edited(&next, off), next, "off already");
        assert_eq!(edited(&next, on), text, "off and on is the same file");
        assert_eq!(edited(text, on), text, "on already");
    }
}

#[test]
fn a_switch_touches_only_its_own_entries() {
    let text = r#"{"deniedMcpServers": [{"serverName": " tracker "}, {"serverName":"tracker","note":1}, {"serverUrl":"https://tracker"}, {"serverName":"tracker"}]}"#;
    let on = SettingsOp::DenyServer { name: "tracker".into(), off: false };
    assert_eq!(
        edited(text, &on),
        r#"{"deniedMcpServers": [{"serverName":"tracker","note":1}, {"serverUrl":"https://tracker"}]}"#,
        "every entry of the name alone, none by address"
    );
    // A state of the skill that is not off is the user's own; off takes its place.
    let text = r#"{"skillOverrides": {"review": "name-only"}}"#;
    let skill = |off| SettingsOp::SkillOverride { name: "review".into(), off };
    assert_eq!(edited(text, &skill(false)), text);
    let (off, undo) = edit(text, &skill(true)).unwrap();
    assert_eq!(off, r#"{"skillOverrides": {"review": "off"}}"#);
    assert_eq!(undo, None, "it cannot be taken back exactly");
}

#[test]
fn a_value_of_another_kind_is_not_touched() {
    for (text, op) in [
        (r#"{"deniedMcpServers": {}}"#, SettingsOp::DenyServer { name: "a".into(), off: true }),
        (r#"{"disabledMcpjsonServers": "a"}"#, SettingsOp::DisableProjectServer { name: "a".into(), off: false }),
        (r#"{"skillOverrides": []}"#, SettingsOp::SkillOverride { name: "a".into(), off: true }),
        (
            r#"{"permissions": []}"#,
            SettingsOp::InsertRule { list: RuleBehavior::Allow, index: 0, raw: "a".into(), cut: None },
        ),
        (
            r#"{"permissions": {"allow": 1}}"#,
            SettingsOp::RemoveRule { list: RuleBehavior::Allow, index: 0, raw: "a".into() },
        ),
        (
            r#"{"hooks": {"Stop": {}}}"#,
            SettingsOp::PutHook { at: HookPlace::last("Stop", None), entry: HookEntry::new("{}").unwrap() },
        ),
    ] {
        assert_eq!(edit(text, &op), Err(SettingsError::Invalid { line: 1 }), "{text}");
    }
}

const HOOK_FILE: &str = r#"{
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "Write",
        "hooks": [
          { "type": "command", "command": "node a.js" },
          {
            "type": "command",
            "command": "node b.js"
          }
        ]
      },
      { "matcher": "Bash", "hooks": [ { "type": "command", "command": "c" } ] }
    ],
    "Stop": [
      {
        "hooks": [
          { "type": "command", "command": "d" }
        ]
      }
    ]
  },
  "model": "opus"
}
"#;

fn hook(event: &str, group: usize, handler: usize, value: &Value) -> HookRef {
    HookRef { event: event.into(), group, handler, digest: hook_digest(value) }
}

fn command(text: &str) -> Value {
    json!({ "type": "command", "command": text })
}

/// Takes a hook out; gives the text without it and how it goes back.
fn taken(text: &str, hook: &HookRef) -> (String, SettingsOp) {
    let (less, undo) = edit(text, &SettingsOp::TakeHook { hook: hook.clone() }).unwrap();
    (less, undo.unwrap())
}

#[test]
fn a_hook_goes_with_what_it_is_alone_in_and_comes_back_byte_for_byte() {
    let handler = hook("PreToolUse", 0, 1, &command("node b.js"));
    let group = hook("PreToolUse", 1, 0, &command("c"));
    let event = hook("Stop", 0, 0, &command("d"));
    let (less, back) = taken(HOOK_FILE, &handler);
    assert!(!less.contains("b.js") && less.contains("a.js"));
    assert_eq!(edited(&less, &back), HOOK_FILE);
    let (less, back) = taken(HOOK_FILE, &group);
    assert!(!less.contains("\"Bash\""), "with its group");
    assert_eq!(edited(&less, &back), HOOK_FILE);
    let (less, back) = taken(HOOK_FILE, &event);
    assert!(!less.contains("Stop"), "with its event");
    assert_eq!(edited(&less, &back), HOOK_FILE);

    // All of them, and back in the other order; the entries survive being stored.
    let mut text = HOOK_FILE.to_string();
    let mut parked = Vec::new();
    for h in [
        hook("PreToolUse", 0, 0, &command("node a.js")),
        hook("PreToolUse", 0, 0, &command("node b.js")),
        hook("Stop", 0, 0, &command("d")),
        hook("PreToolUse", 0, 0, &command("c")),
    ] {
        let (less, back) = taken(&text, &h);
        text = less;
        let SettingsOp::PutHook { at, entry } = back else { panic!() };
        parked.push((serde_json::to_string(&at).unwrap(), serde_json::to_string(&entry).unwrap()));
    }
    assert_eq!(serde_json::from_str::<Value>(&text).unwrap(), json!({ "hooks": {}, "model": "opus" }));
    for (at, entry) in parked.iter().rev() {
        let at = serde_json::from_str(at).unwrap();
        let entry = serde_json::from_str(entry).unwrap();
        text = edited(&text, &SettingsOp::PutHook { at, entry });
    }
    assert_eq!(text, HOOK_FILE);
}

#[test]
fn a_hook_whose_place_is_gone_gets_a_new_one() {
    let (_, back) = taken(HOOK_FILE, &hook("PreToolUse", 0, 1, &command("node b.js")));
    // The group is gone, another has its place.
    let text = "{\n  \"hooks\": {\n    \"PreToolUse\": [\n      {\n        \"matcher\": \"Edit\",\n        \"hooks\": [\n          { \"type\": \"prompt\" }\n        ]\n      }\n    ]\n  }\n}\n";
    let value: Value = serde_json::from_str(&edited(text, &back)).unwrap();
    assert_eq!(
        value["hooks"]["PreToolUse"],
        json!([
            { "matcher": "Write", "hooks": [command("node b.js")] },
            { "matcher": "Edit", "hooks": [{ "type": "prompt" }] }
        ])
    );
    // The group moved.
    let moved = text.replace("\"Edit\"", "\"Write\"").replace("[\n      {", "[\n      { \"hooks\": [] },\n      {");
    let value: Value = serde_json::from_str(&edited(&moved, &back)).unwrap();
    assert_eq!(value["hooks"]["PreToolUse"][1]["hooks"][1], command("node b.js"));
    // Nothing is left.
    let value: Value = serde_json::from_str(&edited("{}", &back)).unwrap();
    assert_eq!(value, json!({ "hooks": { "PreToolUse": [{ "matcher": "Write", "hooks": [command("node b.js")] }] } }));
    // An event that came meanwhile keeps what it has.
    let (_, back) = taken(HOOK_FILE, &hook("Stop", 0, 0, &command("d")));
    let value: Value =
        serde_json::from_str(&edited("{\"hooks\":{\"Stop\":[{\"hooks\":[{\"type\":\"prompt\"}]}]}}", &back)).unwrap();
    assert_eq!(
        value["hooks"]["Stop"],
        json!([{ "hooks": [command("d")] }, { "hooks": [{ "type": "prompt" }] }]),
        "its own group, at its old place"
    );
}

#[test]
fn a_new_hook_joins_the_group_of_its_matcher() {
    let entry = || HookEntry::new(" {\"type\": \"command\", \"command\": \"e\"} ").unwrap();
    let add = |event: &str, matcher: Option<&str>| SettingsOp::PutHook {
        at: HookPlace::last(event, matcher),
        entry: entry(),
    };
    // A new handler is written in the manner of its file, its keys in their order.
    let text = edited(HOOK_FILE, &add("PreToolUse", Some("Write")));
    assert!(
        text.contains(
            "          },\n          {\n            \"type\": \"command\",\n            \"command\": \"e\"\n          }\n        ]"
        ),
        "{text}"
    );
    let text = edited(HOOK_FILE, &add("PreToolUse", Some("Read")));
    let value: Value = serde_json::from_str(&text).unwrap();
    assert_eq!(value["hooks"]["PreToolUse"][2], json!({ "matcher": "Read", "hooks": [command("e")] }));
    let text = edited("{\n  \"model\": \"opus\"\n}\n", &add("Stop", Some("")));
    assert_eq!(
        text,
        "{\n  \"model\": \"opus\",\n  \"hooks\": {\n    \"Stop\": [\n      {\n        \"hooks\": [\n          {\n            \"type\": \"command\",\n            \"command\": \"e\"\n          }\n        ]\n      }\n    ]\n  }\n}\n"
    );
    // A file on one line stays on one line.
    let text = edited("{\"model\": \"opus\"}", &add("Stop", None));
    assert_eq!(
        text,
        "{\"model\": \"opus\", \"hooks\": {\"Stop\": [{\"hooks\": [{\"type\": \"command\", \"command\": \"e\"}]}]}}"
    );
    assert!(
        HookEntry::new("[1]").is_none()
            && HookEntry::new("{").is_none()
            && HookEntry::new("{\"a\":1,\"a\":2}").is_none()
    );
}

#[test]
fn a_hook_is_changed_in_place_and_back() {
    let h = hook("PreToolUse", 0, 1, &command("node b.js"));
    let entry = HookEntry::new("{\n  \"type\": \"command\",\n  \"command\": \"node n.js\"\n}").unwrap();
    let op = SettingsOp::ReplaceHook { hook: h, entry };
    let (next, undo) = edit(HOOK_FILE, &op).unwrap();
    assert_eq!(next, HOOK_FILE.replace("node b.js", "node n.js"));
    assert_eq!(edited(&next, &undo.unwrap()), HOOK_FILE);
    // A handler written its own way keeps it: only the command changes, whatever the order of the
    // keys of the new one.
    let own = "{\n  \"hooks\": {\n    \"Stop\": [\n      {\n        \"hooks\": [\n          {\"command\": \"d\",   \"timeout\": 30, \"type\": \"command\"}\n        ]\n      }\n    ]\n  }\n}\n";
    let d = hook("Stop", 0, 0, &json!({ "command": "d", "timeout": 30, "type": "command" }));
    let entry = HookEntry::new(r#"{"type":"command","timeout":30,"command":"d --fast"}"#).unwrap();
    let (changed, undo) = edit(own, &SettingsOp::ReplaceHook { hook: d, entry }).unwrap();
    assert_eq!(changed, own.replace("\"d\"", "\"d --fast\""));
    assert_eq!(edited(&changed, &undo.unwrap()), own);
    // It is the one that was read, or none.
    assert_eq!(edit(&next, &op), Err(SettingsError::NotFound));
    for missing in [
        hook("Stop", 1, 0, &command("d")),
        hook("Stop", 0, 1, &command("d")),
        hook("Start", 0, 0, &command("d")),
        hook("Stop", 0, 0, &command("x")),
    ] {
        assert_eq!(edit(HOOK_FILE, &SettingsOp::TakeHook { hook: missing }), Err(SettingsError::NotFound));
    }
}

// ---------------------------------------------------------------------------------------
// Files
// ---------------------------------------------------------------------------------------

// The file tests hold the file through `monolith_workspace::held`, which holds files on Windows
// only so far.

#[cfg(windows)]
fn account(tmp: &tempfile::TempDir, text: &str) -> SettingsFile {
    std::fs::write(tmp.path().join("settings.json"), text).unwrap();
    SettingsFile::account(tmp.path().to_path_buf())
}

#[cfg(windows)]
fn remove(index: usize, raw: &str) -> SettingsOp {
    SettingsOp::RemoveRule { list: RuleBehavior::Allow, index, raw: raw.into() }
}

#[cfg(windows)]
const FILE: &str = "{\r\n  \"permissions\": { \"allow\": [\"a\", \"b\"] }\r\n}\r\n";

#[cfg(windows)]
#[test]
fn a_removal_and_its_undo_leave_the_file_as_it_was() {
    let tmp = tempfile::tempdir().unwrap();
    for text in [FILE.to_string(), format!("\u{feff}{FILE}")] {
        let file = account(&tmp, &text);
        let read = file.read().unwrap();
        assert_eq!(read.text, FILE, "without its BOM");
        let done = apply(&file, Known::Etag(&read.etag), &remove(0, "a")).unwrap();
        assert!(!done.created);
        let now = std::fs::read_to_string(file.path()).unwrap();
        assert_eq!(now, text.replace("\"a\", ", ""));
        assert_eq!(done.etag, file.read().unwrap().etag);
        let back = apply(&file, Known::Etag(&done.etag), &done.undo.unwrap()).unwrap();
        assert_eq!(std::fs::read_to_string(file.path()).unwrap(), text, "byte for byte");
        assert_eq!(back.etag, read.etag);
    }
}

#[cfg(windows)]
#[test]
fn a_file_that_changed_is_not_written() {
    let tmp = tempfile::tempdir().unwrap();
    let file = account(&tmp, FILE);
    let etag = file.read().unwrap().etag;
    let theirs = FILE.replace("\"b\"", "\"b\", \"c\"");
    std::fs::write(file.path(), &theirs).unwrap();
    assert_eq!(apply(&file, Known::Etag(&etag), &remove(0, "a")).unwrap_err(), SettingsError::Changed);
    assert_eq!(std::fs::read_to_string(file.path()).unwrap(), theirs);
    std::fs::remove_file(file.path()).unwrap();
    assert_eq!(apply(&file, Known::Etag(&etag), &remove(0, "a")).unwrap_err(), SettingsError::Changed);
    assert!(!file.path().exists());
}

/// A plan writes nothing, and the change made on its etag is the one it planned.
#[cfg(windows)]
#[test]
fn a_plan_is_the_change_that_is_made_on_its_etag() {
    let tmp = tempfile::tempdir().unwrap();
    let file = account(&tmp, HOOK_FILE);
    let take = SettingsOp::TakeHook { hook: hook("PreToolUse", 0, 1, &command("node b.js")) };
    let planned = plan(&file, Known::Now, &take).unwrap();
    assert_eq!(std::fs::read_to_string(file.path()).unwrap(), HOOK_FILE, "nothing written");
    assert_eq!(planned.etag, file.read().unwrap().etag);
    let done = apply(&file, Known::Etag(&planned.etag), &take).unwrap();
    assert_eq!(done.undo, planned.undo);
    assert!(planned.undo.is_some());
    // On another file it is refused; an operation that changes nothing has nothing to take back.
    assert_eq!(plan(&file, Known::Etag(&planned.etag), &take).unwrap_err(), SettingsError::Changed);
    let off = SettingsOp::SkillOverride { name: "pdf".into(), off: false };
    assert!(plan(&file, Known::Now, &off).unwrap().undo.is_none());
}

#[cfg(windows)]
#[test]
fn an_undo_takes_the_file_as_it_is_now() {
    let tmp = tempfile::tempdir().unwrap();
    let file = account(&tmp, FILE);
    let theirs = FILE.replace("\"b\"", "\"b\", \"c\"");
    std::fs::write(file.path(), &theirs).unwrap();
    let put = SettingsOp::InsertRule { list: RuleBehavior::Allow, index: 1, raw: "x".into(), cut: None };
    let done = apply(&file, Known::Now, &put).unwrap();
    assert_eq!(done.was, etag_of(theirs.as_bytes()), "what it was when its turn came");
    let now: Value = serde_json::from_str(&std::fs::read_to_string(file.path()).unwrap()).unwrap();
    assert_eq!(now["permissions"]["allow"], serde_json::json!(["a", "x", "b", "c"]));
}

#[cfg(windows)]
#[test]
fn links_read_only_files_and_broken_files_are_refused() {
    let tmp = tempfile::tempdir().unwrap();
    let file = account(&tmp, FILE);
    let etag = file.read().unwrap().etag;

    let mut perms = std::fs::metadata(file.path()).unwrap().permissions();
    perms.set_readonly(true);
    std::fs::set_permissions(file.path(), perms.clone()).unwrap();
    assert_eq!(file.read().unwrap().etag, etag, "it is read");
    assert_eq!(apply(&file, Known::Etag(&etag), &remove(0, "a")).unwrap_err(), SettingsError::ReadOnly);
    #[allow(clippy::permissions_set_readonly_false)]
    perms.set_readonly(false);
    std::fs::set_permissions(file.path(), perms).unwrap();

    let second = tmp.path().join("second.json");
    std::fs::hard_link(file.path(), &second).unwrap();
    assert_eq!(file.read().unwrap_err(), SettingsError::Link);
    assert_eq!(apply(&file, Known::Etag(&etag), &remove(0, "a")).unwrap_err(), SettingsError::Link);
    std::fs::remove_file(second).unwrap();

    // A project whose .claude is a junction to the account's folder.
    let project = tempfile::tempdir().unwrap();
    let link = project.path().join(".claude");
    let made =
        std::process::Command::new("cmd").args(["/C", "mklink", "/J"]).arg(&link).arg(tmp.path()).output().unwrap();
    assert!(made.status.success());
    for file in [SettingsFile::shared(project.path().into()), SettingsFile::local(project.path().into())] {
        assert_eq!(file.read().unwrap_err(), SettingsError::Link);
        assert_eq!(apply(&file, Known::Etag(&etag), &remove(0, "a")).unwrap_err(), SettingsError::Link);
    }
    assert_eq!(std::fs::read_to_string(file.path()).unwrap(), FILE);

    for (text, want) in [
        ("{\n  // mine\n}", SettingsError::Invalid { line: 2 }),
        ("{\"a\": 1,\n\"a\": 1}", SettingsError::Duplicate { line: 2 }),
        ("[]", SettingsError::Invalid { line: 1 }),
        ("\n\n\"x\"", SettingsError::Invalid { line: 3 }),
    ] {
        std::fs::write(file.path(), text).unwrap();
        let read = file.read().unwrap();
        assert_eq!(read.parse().unwrap_err(), want, "{text}");
        assert_eq!(apply(&file, Known::Etag(&read.etag), &remove(0, "a")).unwrap_err(), want, "{text}");
        assert_eq!(std::fs::read_to_string(file.path()).unwrap(), text);
    }
    std::fs::write(file.path(), b"{\n\"a\": \"\xff\"}").unwrap();
    assert_eq!(file.read().unwrap_err(), SettingsError::Invalid { line: 2 });
    let deep = format!("{{\"a\": {}{}}}", "[".repeat(70), "]".repeat(70));
    std::fs::write(file.path(), deep).unwrap();
    assert_eq!(file.read().unwrap().parse().unwrap_err(), SettingsError::TooLarge);
}

#[cfg(windows)]
#[test]
fn a_file_is_a_mebibyte_at_most() {
    let tmp = tempfile::tempdir().unwrap();
    let body = |n: usize| format!("{{\"permissions\":{{\"allow\":[]}},\"x\":\"{}\"}}", "y".repeat(n));
    let fixed = body(0).len();
    let max = usize::try_from(MAX_BYTES).unwrap();
    let file = account(&tmp, &body(max - fixed));
    let etag = file.read().unwrap().etag;
    let op = SettingsOp::InsertRule { list: RuleBehavior::Allow, index: 0, raw: "a".into(), cut: None };
    assert_eq!(
        apply(&file, Known::Etag(&etag), &op).unwrap_err(),
        SettingsError::TooLarge,
        "it would become too large"
    );
    std::fs::write(file.path(), body(max - fixed + 1)).unwrap();
    assert_eq!(file.read().unwrap_err(), SettingsError::TooLarge);
    std::fs::write(file.path(), body(max - fixed - 3)).unwrap();
    let etag = file.read().unwrap().etag;
    apply(&file, Known::Etag(&etag), &op).unwrap();
}

#[cfg(windows)]
#[test]
fn a_missing_local_file_is_made_and_an_empty_one_is_an_empty_object() {
    let project = tempfile::tempdir().unwrap();
    let file = SettingsFile::local(project.path().into());
    let read = file.read().unwrap();
    assert_eq!((read.text.as_str(), read.etag.as_str()), ("{}", NO_FILE));
    let off = SettingsOp::SkillOverride { name: "review".into(), off: true };
    let on = SettingsOp::SkillOverride { name: "review".into(), off: false };
    let nothing = apply(&file, Known::Etag(NO_FILE), &on).unwrap();
    assert!(!nothing.created && nothing.undo.is_none() && !file.path().exists(), "nothing to do");
    let done = apply(&file, Known::Etag(NO_FILE), &off).unwrap();
    assert!(done.created);
    let text = "{\n  \"skillOverrides\": {\n    \"review\": \"off\"\n  }\n}";
    assert_eq!(std::fs::read_to_string(file.path()).unwrap(), text);
    assert_eq!(apply(&file, Known::Etag(NO_FILE), &on).unwrap_err(), SettingsError::Changed);
    std::fs::write(file.path(), " \n").unwrap();
    let etag = file.read().unwrap().etag;
    apply(&file, Known::Etag(&etag), &off).unwrap();
    assert_eq!(std::fs::read_to_string(file.path()).unwrap(), text);
    let gone = SettingsFile::local(project.path().join("gone"));
    assert_eq!(gone.read().unwrap().etag, NO_FILE);
    assert_eq!(apply(&gone, Known::Etag(NO_FILE), &off).unwrap_err(), SettingsError::NotFound);
}

#[test]
fn only_the_three_files_can_be_named() {
    let p = |f: &SettingsFile| f.path().display().to_string().replace('\\', "/");
    let dir = PathBuf::from("/x");
    let files = [SettingsFile::account(dir.clone()), SettingsFile::shared(dir.clone()), SettingsFile::local(dir)];
    let paths: Vec<String> = files.iter().map(p).collect();
    assert_eq!(paths, ["/x/settings.json", "/x/.claude/settings.json", "/x/.claude/settings.local.json"]);
    assert_eq!(
        files.iter().map(SettingsFile::trust_source).collect::<Vec<_>>(),
        [None, Some(r".claude\settings.json"), Some(r".claude\settings.local.json")]
    );
    assert_eq!(
        files.iter().map(|f| (f.is_account(), f.is_local())).collect::<Vec<_>>(),
        [(true, false), (false, false), (false, true)]
    );
}

#[test]
fn nothing_secret_is_in_a_debug_text() {
    let entry = HookEntry::new(r#"{"type":"command","command":"run TOKEN-VALUE"}"#).unwrap();
    let op = SettingsOp::PutHook { at: HookPlace::last("Stop", None), entry: entry.clone() };
    let text = SettingsText { text: "TOKEN-VALUE".into(), etag: "e".into(), bom: false };
    let applied = Applied {
        was: "w".into(),
        etag: "e".into(),
        undo: Some(op.clone()),
        created: false,
        before: "TOKEN-VALUE".into(),
        after: "TOKEN-VALUE".into(),
    };
    for shown in [format!("{entry:?}"), format!("{op:?}"), format!("{text:?}"), format!("{applied:?}")] {
        assert!(!shown.contains("TOKEN-VALUE"), "{shown}");
    }
}

#[cfg(windows)]
mod clicks {
    use std::time::Duration;

    use monolith_core::{Paths, ProfileId, ProviderId, Timestamp};

    use super::*;
    use crate::AdapterConfig;

    fn adapter(tmp: &tempfile::TempDir) -> Arc<ClaudeAdapter> {
        let mut config = AdapterConfig::new(Paths { root: tmp.path().join("home") }, "0.0.0-test", "ab".repeat(32));
        config.auth_timeout = Duration::from_millis(50);
        Arc::new(ClaudeAdapter::new(config, Err("no bridge".into())))
    }

    /// An account: its own folder, or (`default`) the user's own setup.
    fn profile(tmp: &tempfile::TempDir, id: &str) -> Profile {
        Profile {
            id: ProfileId::new(id),
            provider_id: ProviderId::new("claude"),
            label: "P".into(),
            color: "#abc".into(),
            home_dir: Some(tmp.path().to_path_buf()),
            identity_pin: None,
            created_at: Timestamp(1),
        }
    }

    fn clicked() -> UserAction {
        UserAction::clicked("permission_rule_remove")
    }

    #[tokio::test]
    async fn the_users_own_setup_is_changed_only_once_they_said_so() {
        let tmp = tempfile::tempdir().unwrap();
        let file = account(&tmp, FILE);
        let etag = file.read().unwrap().etag;
        let a = adapter(&tmp);
        let own = profile(&tmp, "default");
        let by = clicked();
        let run = |ok| a.settings_apply(&by, &own, file.clone(), Known::Etag(&etag), remove(0, "a"), ok);
        assert_eq!(run(false).await.unwrap_err(), SettingsError::OwnSetup);
        assert_eq!(std::fs::read_to_string(file.path()).unwrap(), FILE);
        assert!(run(true).await.unwrap().undo.is_some());
        assert_ne!(std::fs::read_to_string(file.path()).unwrap(), FILE);
        // Another account is asked nothing.
        std::fs::write(file.path(), FILE).unwrap();
        let other = profile(&tmp, "ab12cd34");
        a.settings_apply(&clicked(), &other, file.clone(), Known::Etag(&etag), remove(0, "a"), false).await.unwrap();
    }

    #[tokio::test]
    async fn the_accounts_file_waits_for_its_cli_and_a_projects_does_not() {
        let tmp = tempfile::tempdir().unwrap();
        let file = account(&tmp, FILE);
        let etag = file.read().unwrap().etag;
        let a = adapter(&tmp);
        let p = profile(&tmp, "ab12cd34");
        let hold = a.cli_lock(&p.id).await.unwrap();
        let busy = a.settings_apply(&clicked(), &p, file.clone(), Known::Etag(&etag), remove(0, "a"), false).await;
        assert_eq!(busy.unwrap_err(), SettingsError::Busy);
        let project = tempfile::tempdir().unwrap();
        let local = SettingsFile::local(project.path().into());
        let off = SettingsOp::SkillOverride { name: "review".into(), off: true };
        a.settings_apply(&clicked(), &p, local, Known::Etag(NO_FILE), off, false).await.unwrap();
        drop(hold);
        a.settings_apply(&clicked(), &p, file, Known::Etag(&etag), remove(0, "a"), false).await.unwrap();
    }

    /// A project's shared file: the account's waits for its CLI lock too, which these tests give
    /// 50 ms, so two clicks at once on it can be `Busy` on a slow machine.
    fn shared(project: &tempfile::TempDir, text: &str) -> SettingsFile {
        std::fs::create_dir_all(project.path().join(".claude")).unwrap();
        std::fs::write(project.path().join(".claude").join("settings.json"), text).unwrap();
        SettingsFile::shared(project.path().into())
    }

    #[tokio::test]
    async fn of_two_clicks_on_one_file_the_later_one_sees_the_change() {
        let tmp = tempfile::tempdir().unwrap();
        let project = tempfile::tempdir().unwrap();
        let file = shared(&project, FILE);
        let etag = file.read().unwrap().etag;
        let a = adapter(&tmp);
        let p = profile(&tmp, "ab12cd34");
        let by = clicked();
        let (one, two) = tokio::join!(
            a.settings_apply(&by, &p, file.clone(), Known::Etag(&etag), remove(0, "a"), false),
            a.settings_apply(&by, &p, file.clone(), Known::Etag(&etag), remove(1, "b"), false),
        );
        let failed = [one.err(), two.err()];
        assert!(failed.contains(&None) && failed.contains(&Some(SettingsError::Changed)), "{failed:?}");
    }

    /// Review finding: two Undos of one file close together both land; the later one reads the file
    /// under the lock, after the earlier one wrote it.
    #[tokio::test]
    async fn of_two_undos_on_one_file_both_land() {
        let tmp = tempfile::tempdir().unwrap();
        let project = tempfile::tempdir().unwrap();
        let file = shared(&project, FILE);
        let a = adapter(&tmp);
        let p = profile(&tmp, "ab12cd34");
        let by = clicked();
        let put =
            |raw: &str| SettingsOp::InsertRule { list: RuleBehavior::Allow, index: 0, raw: raw.into(), cut: None };
        let (one, two) = tokio::join!(
            a.settings_apply(&by, &p, file.clone(), Known::Now, put("x"), false),
            a.settings_apply(&by, &p, file.clone(), Known::Now, put("y"), false),
        );
        let (one, two) = (one.unwrap(), two.unwrap());
        assert!(one.etag == two.was || two.etag == one.was, "one after the other");
        let now: Value = serde_json::from_str(&std::fs::read_to_string(file.path()).unwrap()).unwrap();
        let allow = now["permissions"]["allow"].as_array().unwrap().clone();
        assert_eq!(allow.len(), 4);
        assert!(allow.contains(&serde_json::json!("x")) && allow.contains(&serde_json::json!("y")));
    }
}
