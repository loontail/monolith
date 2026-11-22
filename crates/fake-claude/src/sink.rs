//! `fake-claude --fake-hook-sink <file> [args...]` (fake-only, must be the first
//! argument): a real `.exe` for exec-form command hooks in tests. It appends one JSON line
//! `{"args", "stdin", "cwd", "env", "dardanus_env_names"}` to `<file>`, prints
//! `FAKE_HOOK_SINK_STDOUT` (if set) and exits with `FAKE_HOOK_SINK_EXIT` (default 0).
//! `DARDANUS_*` variables are recorded by name only.

use std::io::{Read, Write};

use serde_json::{Map, Value, json};

const ENV_RECORDED: &[&str] = &[
    "CLAUDE_PLUGIN_ROOT",
    "CLAUDE_PLUGIN_DATA",
    "CLAUDE_PROJECT_DIR",
    "CLAUDECODE",
    "CLAUDE_CODE_CHILD_SESSION",
    "CLAUDE_CODE_SESSION_ID",
    "CLAUDE_EFFORT",
];

pub fn run(args: &[String]) -> i32 {
    let Some(file) = args.first() else {
        eprintln!("usage: fake-claude --fake-hook-sink <file> [args...]");
        return 2;
    };
    let mut input = String::new();
    let _ = std::io::stdin().read_to_string(&mut input);
    let stdin = serde_json::from_str::<Value>(&input).unwrap_or(Value::String(input));
    let mut env = Map::new();
    for name in ENV_RECORDED {
        if let Ok(v) = std::env::var(name) {
            env.insert((*name).to_string(), json!(v));
        }
    }
    let otel: Vec<String> = std::env::vars_os()
        .map(|(k, _)| k.to_string_lossy().into_owned())
        .filter(|k| k.to_ascii_uppercase().starts_with("OTEL_"))
        .collect();
    let dardanus: Vec<String> = std::env::vars_os()
        .map(|(k, _)| k.to_string_lossy().into_owned())
        .filter(|k| k.to_ascii_uppercase().starts_with("DARDANUS_"))
        .collect();
    let record = json!({
        "args": &args[1..],
        "stdin": stdin,
        "cwd": std::env::current_dir().map(|d| d.to_string_lossy().into_owned()).unwrap_or_default(),
        "env": env,
        "otel_env_names": otel,
        "dardanus_env_names": dardanus,
    });
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(file) {
        let _ = writeln!(f, "{record}");
    }
    if let Ok(out) = std::env::var("FAKE_HOOK_SINK_STDOUT") {
        print!("{out}");
    }
    std::env::var("FAKE_HOOK_SINK_EXIT").ok().and_then(|v| v.trim().parse().ok()).unwrap_or(0)
}
