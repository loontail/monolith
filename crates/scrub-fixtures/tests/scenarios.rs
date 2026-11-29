//! The newest fixtures folder has a recording of every capture scenario
//! (`scrub_fixtures::scenarios::SCENARIOS`) with the frames it names, except those
//! [`TO_RECORD`] lists, and nothing else. `fixtures/claude/scenarios.json` is the table for the
//! UI's tests; `MONOLITH_UPDATE_FIXTURES=1 cargo test -p scrub-fixtures --test scenarios`
//! writes it again.

#![allow(clippy::unwrap_used, clippy::expect_used)]

use scrub_fixtures::fixtures::{newest, recordings, root};
use scrub_fixtures::scenarios::{SCENARIOS, appears};
use serde_json::Value;

/// Scenarios no recording of the newest folder has yet, and what waits for each: the doubles'
/// entries it will close (fake-claude's FAKE_ONLY, the dev mocks' MOCK_ONLY). A new version's
/// folder needs them all; an entry whose recording came in fails.
const TO_RECORD: &[(&str, &str)] = &[
    ("e1-tool-rows", "the rows of Grep, web, Skill, MCP, PDF and image reads, git commits; message, notify, findings"),
    ("e2-mcp-servers", "MCP servers of every source, transport and state, their endpoints and tools"),
    ("e3-context-report", "the typed /context and /usage, skills and agents of every source, memory files"),
    ("e4-plugins-and-commands", "plugins (loaded, failed) and / commands of every origin"),
    ("e5-hooks", "hookRun, the hooks' frames"),
    ("e6-cli-notices", "notification, permissionDenied, modelRefusal, elicitationCompleted"),
    ("e7-plan-limit", "a turn refused at the plan's limit, the windows' warnings"),
    ("e8-workflow", "task_progress, a workflow's tasks, subagentStopped, a forwarded agent's calls and thinking"),
    ("e9-choices", "Accept edits, effort High, a project's settings"),
    ("e10-stop-while-streaming", "an answer cut by Stop"),
];

fn frames(path: &std::path::Path) -> Vec<Value> {
    std::fs::read_to_string(path)
        .unwrap()
        .lines()
        .map(|l| serde_json::from_str::<Value>(l).unwrap())
        .filter(|r| r["dir"] == "out" && r["line"].is_object())
        .map(|r| r["line"].clone())
        .collect()
}

#[test]
fn the_newest_folder_has_every_scenario_with_its_frames() {
    let (version, dir) = newest();
    let have = recordings(&dir);
    let mut problems = Vec::new();
    for s in SCENARIOS {
        let waits = TO_RECORD.iter().any(|(n, _)| *n == s.name);
        match (have.iter().find(|(n, _)| n == s.name), waits) {
            (None, false) => problems.push(format!("{version} has no {}.ndjson: {}", s.name, s.does)),
            (Some(_), true) => problems.push(format!("{} is recorded now: remove it from TO_RECORD", s.name)),
            (Some((_, path)), false) => {
                let f = frames(path);
                for wanted in s.frames.iter().filter(|w| !appears(&f, w)) {
                    problems.push(format!("{}: no {wanted}", s.name));
                }
            }
            (None, true) => {}
        }
    }
    for (name, _) in &have {
        if !SCENARIOS.iter().any(|s| s.name == name) {
            problems.push(format!("{name}.ndjson is no scenario of SCENARIOS"));
        }
    }
    for (name, _) in TO_RECORD {
        if !SCENARIOS.iter().any(|s| s.name == *name) {
            problems.push(format!("TO_RECORD names {name}, which is no scenario"));
        }
    }
    let mut names: Vec<&str> = SCENARIOS.iter().map(|s| s.name).collect();
    names.sort_unstable();
    names.dedup();
    assert_eq!(names.len(), SCENARIOS.len(), "a scenario name twice");
    assert!(problems.is_empty(), "{}", problems.join("\n"));
}

#[test]
fn the_table_for_the_ui_is_up_to_date() {
    let path = root().join("scenarios.json");
    let doc = scrub_fixtures::scenarios::to_json();
    if std::env::var_os("MONOLITH_UPDATE_FIXTURES").is_some() {
        std::fs::write(&path, format!("{}\n", serde_json::to_string_pretty(&doc).unwrap())).unwrap();
    }
    let known: Value = serde_json::from_str(&std::fs::read_to_string(&path).unwrap_or_default()).unwrap_or_default();
    assert!(known == doc, "{} is out of date: run with MONOLITH_UPDATE_FIXTURES=1", path.display());
}
