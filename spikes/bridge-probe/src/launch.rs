//! Launch modes: `run` (a `claude -p` run, brief §10.1) and `tui` (the interactive TUI
//! on this console for U2, where the user types and the harness never decides).
//!
//! The harness launches claude only when `scripts\clean-env.ps1 -ProfileId <id>
//! -Harness` started it: that script has already built the Appendix B environment,
//! checked the version gate and that the dev profile is signed in with claude.ai, and
//! hands over `MONOLITH_DEV_CLAUDE_EXE`, `MONOLITH_DEV_CLAUDE_SETTINGS` and
//! `MONOLITH_DEV_SCRATCH_ROOT`. Without them nothing is launched.

use std::collections::BTreeMap;
use std::ffi::OsString;
use std::fmt::Write as _;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{ExitCode, Stdio};
use std::time::{Duration, Instant};

use anyhow::{Context, Result, bail};
use serde_json::Value;
use tokio::io::AsyncReadExt;
use tokio::process::Command;

use crate::generate::{self, HTTP_HOOK_EVENTS, RELAY_HOOK_EVENTS};
use crate::record::{Recorder, clip};
use crate::secret::Token;
use crate::server::{self, Caps, Config, Policy};

pub const ENV_DEV_EXE: &str = "MONOLITH_DEV_CLAUDE_EXE";
pub const ENV_DEV_SETTINGS: &str = "MONOLITH_DEV_CLAUDE_SETTINGS";
pub const ENV_DEV_SCRATCH: &str = "MONOLITH_DEV_SCRATCH_ROOT";

/// Variables whose presence means this is not a clean Appendix B environment (parent
/// Claude Code markers, credentials, provider switches, telemetry), or that the harness
/// sets itself. Only names are checked and reported, never values.
const REFUSE_NAMES: &[&str] = &[
    "CLAUDECODE",
    "CLAUDE_CODE_ENTRYPOINT",
    "CLAUDE_CODE_CHILD_SESSION",
    "CLAUDE_CODE_SESSION_ID",
    "CLAUDE_CODE_SESSION_ATTENDED",
    "CLAUDE_CODE_MESSAGING_SOCKET",
    "CLAUDE_CODE_MESSAGING_TOKEN",
    "CLAUDE_CODE_SSE_PORT",
    "CLAUDE_CODE_EXECPATH",
    "CLAUDE_AGENT_SDK_VERSION",
    "CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST",
    "DISABLE_AUTOUPDATER",
    "ENABLE_BETA_TRACING_DETAILED",
    "BETA_TRACING_ENDPOINT",
];
const REFUSE_PREFIXES: &[&str] = &[
    "ANTHROPIC_",
    "OTEL_",
    "CLAUDE_CODE_OAUTH",
    "CLAUDE_CODE_USE_",
    "MONOLITH_BRIDGE_",
];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Mode {
    Print,
    Tui,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Scenario {
    /// Two parallel Writes (first allowed, second denied by the hook policy), one Read.
    Write,
    /// One Explore subagent, for SubagentStart/SubagentStop and mod `agentId` events.
    Subagent,
}

#[derive(Debug, Clone)]
pub struct RunOptions {
    pub mode: Mode,
    pub scenario: Scenario,
    pub hook_allowlist: bool,
    pub timeout: Duration,
    pub hold: Duration,
}

pub struct DevEnv {
    pub exe: PathBuf,
    pub guard: Value,
    pub scratch_root: PathBuf,
    pub dev_root: PathBuf,
}

fn norm(p: &Path) -> String {
    p.to_string_lossy()
        .replace('/', "\\")
        .trim_end_matches('\\')
        .to_lowercase()
}

fn inside(child: &Path, parent: &Path) -> bool {
    norm(child).starts_with(&(norm(parent) + "\\"))
}

fn var(name: &str) -> Option<String> {
    std::env::var(name).ok().filter(|v| !v.trim().is_empty())
}

/// Reads and checks the harness inputs. Refuses (Err) if any is missing.
pub fn read_dev_env() -> Result<DevEnv> {
    let hint = "start the harness through: powershell -NoProfile -ExecutionPolicy Bypass -File scripts\\clean-env.ps1 -ProfileId <id> -Harness -- <path>\\bridge-probe.exe run";
    let missing: Vec<&str> = [ENV_DEV_EXE, ENV_DEV_SETTINGS, ENV_DEV_SCRATCH]
        .into_iter()
        .filter(|n| var(n).is_none())
        .collect();
    if !missing.is_empty() {
        bail!(
            "refusing to launch claude: {} not set; {hint}",
            missing.join(", ")
        );
    }
    let exe = PathBuf::from(var(ENV_DEV_EXE).unwrap_or_default());
    if !exe.is_absolute()
        || !exe.is_file()
        || !exe
            .extension()
            .is_some_and(|e| e.eq_ignore_ascii_case("exe"))
    {
        bail!(
            "refusing to launch claude: {ENV_DEV_EXE} is not an absolute path to an existing .exe"
        );
    }
    let guard: Value = serde_json::from_str(&var(ENV_DEV_SETTINGS).unwrap_or_default())
        .with_context(|| format!("{ENV_DEV_SETTINGS} is not valid JSON"))?;
    if !guard.is_object()
        || !guard.get("env").is_some_and(Value::is_object)
        || guard.get("cleanupPeriodDays").is_none()
    {
        bail!(
            "refusing to launch claude: {ENV_DEV_SETTINGS} is not the dev guard (no env block or cleanupPeriodDays)"
        );
    }
    let local = var("LOCALAPPDATA").context("LOCALAPPDATA is not set")?;
    let dev_root = PathBuf::from(local).join("Monolith-dev");
    let scratch_root = PathBuf::from(var(ENV_DEV_SCRATCH).unwrap_or_default());
    if norm(&scratch_root) != norm(&dev_root.join("scratch")) || !scratch_root.is_dir() {
        bail!(
            "refusing to launch claude: {ENV_DEV_SCRATCH} is not %LOCALAPPDATA%\\Monolith-dev\\scratch (brief 10.1)"
        );
    }
    // Never the default ~/.claude (brief §10.1): the profile must be a dev profile.
    let config_dir = var("CLAUDE_CONFIG_DIR")
        .map(PathBuf::from)
        .context("refusing to launch claude: CLAUDE_CONFIG_DIR is not set")?;
    if !inside(&config_dir, &dev_root.join("profiles")) {
        bail!(
            "refusing to launch claude: CLAUDE_CONFIG_DIR is not under %LOCALAPPDATA%\\Monolith-dev\\profiles"
        );
    }
    if std::env::var("TERM_PROGRAM").ok().as_deref() != Some("Monolith") {
        bail!("refusing to launch claude: TERM_PROGRAM is not Monolith (brief 3.3, Appendix B)");
    }
    let bad: Vec<String> = std::env::vars_os()
        .map(|(k, _)| k.to_string_lossy().to_ascii_uppercase())
        .filter(|k| {
            REFUSE_NAMES.contains(&k.as_str()) || REFUSE_PREFIXES.iter().any(|p| k.starts_with(p))
        })
        .collect();
    if !bad.is_empty() {
        bail!(
            "refusing to launch claude: the environment is not clean (names: {})",
            bad.join(", ")
        );
    }
    Ok(DevEnv {
        exe,
        guard,
        scratch_root,
        dev_root,
    })
}

/// Fails if `path` or any ancestor up to `stop` is a junction or symbolic link
/// (scripts/lib/MonolithDev.psm1 Assert-ScratchWorkingDirectory does the same).
fn assert_no_reparse(path: &Path, stop: &Path) -> Result<()> {
    let mut cur = Some(path);
    while let Some(p) = cur {
        if p.exists() {
            let md = fs::symlink_metadata(p).with_context(|| format!("reading {}", p.display()))?;
            #[cfg(windows)]
            let reparse = {
                use std::os::windows::fs::MetadataExt;
                md.file_attributes() & 0x400 != 0
            };
            #[cfg(not(windows))]
            let reparse = md.file_type().is_symlink();
            if reparse {
                bail!(
                    "refusing to use {}: it is a junction or symbolic link",
                    p.display()
                );
            }
        }
        if norm(p) == norm(stop) {
            break;
        }
        cur = p.parent();
    }
    Ok(())
}

/// Creates a new `MONOLITH-CANARY-<n>` folder under the scratch root (brief §10.1).
pub fn make_canary(scratch_root: &Path, dev_root: &Path) -> Result<(PathBuf, String)> {
    assert_no_reparse(scratch_root, dev_root)?;
    for n in 1..100_000u32 {
        let name = format!("MONOLITH-CANARY-{n}");
        let dir = scratch_root.join(&name);
        match fs::create_dir(&dir) {
            Ok(()) => {
                assert_no_reparse(&dir, dev_root)?;
                return Ok((dir, name));
            }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(e).with_context(|| format!("creating {}", dir.display())),
        }
    }
    bail!("no free MONOLITH-CANARY-<n> name under the scratch root")
}

/// Eight random hex characters for folder names (not secret).
pub fn short_id() -> Result<String> {
    let mut b = [0u8; 4];
    getrandom::fill(&mut b).map_err(|e| anyhow::anyhow!("random id: {e}"))?;
    Ok(b.iter().map(|x| format!("{x:02x}")).collect())
}

/// The environment for claude: this process's (already clean) environment without the
/// harness inputs, plus the bridge variables (Appendix B.3). The OTLP header is only
/// here, never in a file (brief §9.3); Claude Code passes no OTEL_* variable to its
/// subprocesses (monitoring-usage.md:71), so the Bash tool and hooks never see it.
pub fn child_env(bridge: &Token, otlp: &Token, port: u16) -> Vec<(OsString, OsString)> {
    const OURS: &[&str] = &[
        bridge_probe::ENV_BRIDGE_TOKEN,
        bridge_probe::ENV_BRIDGE_PORT,
        "OTEL_EXPORTER_OTLP_HEADERS",
        "CLAUDE_CODE_PLUGIN_DIR_WATCH",
    ];
    let mut env: Vec<(OsString, OsString)> = std::env::vars_os()
        .filter(|(k, _)| {
            let up = k.to_string_lossy().to_ascii_uppercase();
            !up.starts_with("MONOLITH_DEV_") && !OURS.contains(&up.as_str())
        })
        .collect();
    env.push((
        bridge_probe::ENV_BRIDGE_TOKEN.into(),
        bridge.expose().into(),
    ));
    env.push((
        bridge_probe::ENV_BRIDGE_PORT.into(),
        port.to_string().into(),
    ));
    // monitoring-usage.md:119 "Authorization=Bearer token" (key=value format).
    env.push((
        "OTEL_EXPORTER_OTLP_HEADERS".into(),
        format!("Authorization=Bearer {}", otlp.expose()).into(),
    ));
    // B2 MOD-70: a --plugin-dir mod hot-reloads on file changes in interactive
    // sessions; 0 turns that off (env-vars.md:368), so the fixed template stays fixed.
    env.push(("CLAUDE_CODE_PLUGIN_DIR_WATCH".into(), "0".into()));
    env
}

/// `claude --version` (no model call), for the fixture folder name.
async fn claude_version(exe: &Path, cwd: &Path) -> String {
    let child = Command::new(exe)
        .arg("--version")
        .current_dir(cwd)
        .env_clear()
        .envs(std::env::vars_os().filter(|(k, _)| {
            !k.to_string_lossy()
                .to_ascii_uppercase()
                .starts_with("MONOLITH_DEV_")
        }))
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true)
        .output();
    let Ok(Ok(out)) = tokio::time::timeout(Duration::from_secs(30), child).await else {
        return "unknown".into();
    };
    let text = String::from_utf8_lossy(&out.stdout);
    text.split_whitespace()
        .find(|w| {
            w.split('.').count() == 3
                && w.split('.')
                    .all(|p| !p.is_empty() && p.bytes().all(|b| b.is_ascii_digit()))
        })
        .map(str::to_string)
        .unwrap_or_else(|| "unknown".into())
}

/// `<repo>\fixtures\raw` (git-ignored), found from this crate's location.
pub fn raw_fixtures_root() -> Result<PathBuf> {
    let repo = Path::new(env!("CARGO_MANIFEST_DIR")).join("..").join("..");
    let repo = fs::canonicalize(&repo).context("locating the repository root")?;
    if !repo.join("docs").join("brief.md").is_file() || !repo.join("CLAUDE.md").is_file() {
        bail!("the repository root was not found next to this spike");
    }
    Ok(repo.join("fixtures").join("raw"))
}

/// Scans every file under `dir` for the tokens; returns the offending paths.
pub fn files_leaking(dir: &Path, rec: &Recorder) -> Vec<PathBuf> {
    let mut out = Vec::new();
    let mut stack = vec![dir.to_path_buf()];
    while let Some(d) = stack.pop() {
        let Ok(rd) = fs::read_dir(&d) else { continue };
        for entry in rd.flatten() {
            let p = entry.path();
            if p.is_dir() {
                stack.push(p);
            } else if fs::read(&p).is_ok_and(|b| rec.leaks_secret(&b)) {
                out.push(p);
            }
        }
    }
    out
}

fn prompt(scenario: Scenario, canary: &str) -> String {
    // One-line prompts that contain the canary (brief §10.1).
    match scenario {
        Scenario::Write => format!(
            "{canary}: automated bridge test. In one step, call the Write tool twice in parallel to create a.txt and b.txt in the current directory, each containing the single line {canary}. Then call the Read tool once to read a.txt. Then reply with exactly one line: DONE {canary}"
        ),
        Scenario::Subagent => format!(
            "{canary}: automated bridge test. Call the Agent tool once to start an Explore subagent that lists the files in the current directory, then reply with exactly one line: DONE {canary}"
        ),
    }
}

/// What the stream-json output said (system/init and result), tolerant of new fields.
#[derive(Debug, Default)]
pub struct StreamSummary {
    pub lines: u64,
    pub unparsed: u64,
    pub types: BTreeMap<String, u64>,
    pub init: Vec<String>,
    pub result: Vec<String>,
}

pub fn summarize_stream(text: &str) -> StreamSummary {
    let mut s = StreamSummary::default();
    for line in text.lines().filter(|l| !l.trim().is_empty()) {
        s.lines += 1;
        let Ok(v) = serde_json::from_str::<Value>(line) else {
            s.unparsed += 1;
            continue;
        };
        let t = v.get("type").and_then(Value::as_str).unwrap_or("<none>");
        let sub = v.get("subtype").and_then(Value::as_str);
        let key = match sub {
            Some(st) => format!("{t}/{st}"),
            None => t.to_string(),
        };
        *s.types.entry(clip(&key, 60)).or_default() += 1;
        let pick = |keys: &[&str]| -> Vec<String> {
            keys.iter()
                .filter_map(|k| {
                    v.get(*k)
                        .map(|x| format!("{k}={}", clip(&x.to_string(), 160)))
                })
                .collect()
        };
        if t == "system" && sub == Some("init") && s.init.is_empty() {
            s.init = pick(&[
                "claude_code_version",
                "model",
                "permissionMode",
                "apiKeySource",
                "output_style",
            ]);
            if let Some(p) = v.get("plugins") {
                s.init
                    .push(format!("plugins={}", clip(&p.to_string(), 300)));
            }
            if let Some(tools) = v.get("tools").and_then(Value::as_array) {
                s.init.push(format!("tools={}", tools.len()));
            }
        }
        if t == "result" {
            s.result = pick(&[
                "subtype",
                "is_error",
                "num_turns",
                "duration_ms",
                "total_cost_usd",
                "stop_reason",
            ]);
            if let Some(d) = v.get("permission_denials").and_then(Value::as_array) {
                s.result.push(format!("permission_denials={}", d.len()));
            }
        }
    }
    s
}

pub async fn run(o: RunOptions) -> Result<ExitCode> {
    let dev = read_dev_env()?;
    let relay_source = std::env::current_exe()?.with_file_name("relay.exe");
    if !relay_source.is_file() {
        bail!(
            "relay.exe was not found next to bridge-probe.exe (build both with cargo build --release)"
        );
    }
    let bridge = Token::generate()?;
    let otlp_token = Token::generate()?;
    let (canary_dir, canary) = make_canary(&dev.scratch_root, &dev.dev_root)?;
    let version = claude_version(&dev.exe, &canary_dir).await;
    let run_id = short_id()?;
    let fixtures = raw_fixtures_root()?
        .join("claude")
        .join(&version)
        .join(format!("s2-{run_id}"));
    fs::create_dir_all(&fixtures).with_context(|| format!("creating {}", fixtures.display()))?;

    let policy = match o.mode {
        Mode::Print => Policy::AllowThenDeny,
        Mode::Tui => Policy::NoDecision { hold: o.hold },
    };
    let rec = Recorder::new(
        vec![bridge.clone(), otlp_token.clone()],
        Some(fixtures.clone()),
    );
    let srv = server::start(
        bridge.clone(),
        otlp_token.clone(),
        Config {
            caps: Caps::DEFAULT,
            policy,
        },
        rec,
    )
    .await?;
    let port = srv.port;

    let runtime = dev.dev_root.join("runtime").join(format!("s2-{run_id}"));
    let permission_timeout_s = match o.mode {
        Mode::Print => 30,
        Mode::Tui => (o.hold.as_secs() + 30).min(600),
    };
    let layout = generate::generate(
        &runtime,
        &generate::Options {
            port,
            relay_source: &relay_source,
            guard: &dev.guard,
            hook_allowlist: o.hook_allowlist,
            permission_timeout_s,
        },
    )?;
    let leaks = files_leaking(&runtime, &srv.shared.rec());
    if !leaks.is_empty() {
        bail!(
            "a generated file contains a token; refusing to launch ({} files)",
            leaks.len()
        );
    }

    let plugin_dir = layout.plugin_dir.to_string_lossy().to_string();
    let settings = layout.settings.to_string_lossy().to_string();
    let mut args: Vec<String> = Vec::new();
    if o.mode == Mode::Print {
        args.extend(["-p".into(), prompt(o.scenario, &canary)]);
    }
    args.extend(["--model".into(), "haiku".into()]);
    if o.mode == Mode::Print {
        args.extend([
            "--max-turns".into(),
            "3".into(),
            "--max-budget-usd".into(),
            "0.25".into(),
        ]);
        // headless.md:324: a Manual-mode -p run denies what needs approval unless a
        // PermissionRequest hook approves it. Passed explicitly (brief A.9: -p runs
        // always pass the mode); `default` is the alias of manual (hooks.md:760).
        args.extend(["--permission-mode".into(), "default".into()]);
    }
    args.extend([
        "--plugin-dir".into(),
        plugin_dir,
        "--settings".into(),
        settings,
    ]);
    if o.mode == Mode::Print {
        args.extend([
            "--output-format".into(),
            "stream-json".into(),
            "--verbose".into(),
        ]);
    }

    let mut head = String::new();
    let _ = writeln!(
        head,
        "S2 bridge run ({:?}, scenario {:?})",
        o.mode, o.scenario
    );
    let _ = writeln!(
        head,
        "  CLI {version}; canary {canary}; port {port}; hook allowlist in settings: {}",
        o.hook_allowlist
    );
    let _ = writeln!(head, "  runtime {}", runtime.display());
    let _ = writeln!(head, "  fixtures {}", fixtures.display());
    for n in &layout.merge_notes {
        let _ = writeln!(head, "  settings merge: {n}");
    }
    print!("{head}");
    if o.mode == Mode::Tui {
        println!(
            "  The TUI starts now. Type in it yourself; the harness answers no dialog and decides no permission."
        );
        println!("  Quit the TUI (/exit) to see the summary.");
    }

    let env = child_env(&bridge, &otlp_token, port);
    let started = Instant::now();
    let mut cmd = Command::new(&dev.exe);
    cmd.args(&args)
        .current_dir(&canary_dir)
        .env_clear()
        .envs(env)
        .kill_on_drop(true);
    let (status, timed_out, stdout, stderr) = match o.mode {
        Mode::Tui => {
            // Same console as the user's: Ctrl+C belongs to the TUI, not to the harness.
            tokio::spawn(async {
                loop {
                    if tokio::signal::ctrl_c().await.is_err() {
                        break;
                    }
                }
            });
            cmd.stdin(Stdio::inherit())
                .stdout(Stdio::inherit())
                .stderr(Stdio::inherit());
            let status = cmd.status().await.context("starting claude")?;
            (Some(status), false, Vec::new(), Vec::new())
        }
        Mode::Print => {
            cmd.stdin(Stdio::null())
                .stdout(Stdio::piped())
                .stderr(Stdio::piped());
            let mut child = cmd.spawn().context("starting claude")?;
            let mut out = child.stdout.take().context("no stdout pipe")?;
            let mut err = child.stderr.take().context("no stderr pipe")?;
            let out_task = tokio::spawn(async move {
                let mut b = Vec::new();
                let _ = (&mut out).take(64 * 1024 * 1024).read_to_end(&mut b).await;
                b
            });
            let err_task = tokio::spawn(async move {
                let mut b = Vec::new();
                let _ = (&mut err).take(16 * 1024 * 1024).read_to_end(&mut b).await;
                b
            });
            let (status, timed_out) = match tokio::time::timeout(o.timeout, child.wait()).await {
                Ok(s) => (s.ok(), false),
                Err(_) => {
                    let _ = child.start_kill();
                    (child.wait().await.ok(), true)
                }
            };
            (
                status,
                timed_out,
                out_task.await.unwrap_or_default(),
                err_task.await.unwrap_or_default(),
            )
        }
    };
    let elapsed = started.elapsed();
    // Late mod flushes and OTLP shutdown exports may still be in flight.
    tokio::time::sleep(Duration::from_millis(1500)).await;
    let shared = srv.stop().await;
    let mut rec = shared.rec();

    if !stdout.is_empty() {
        rec.save_fixture("claude-stdout", "jsonl", &stdout);
    }
    if !stderr.is_empty() {
        rec.save_fixture("claude-stderr", "txt", &stderr);
    }
    let mut expected: Vec<&str> = RELAY_HOOK_EVENTS.to_vec();
    expected.extend_from_slice(HTTP_HOOK_EVENTS);
    let mut s = head;
    let _ = writeln!(
        s,
        "  claude exit {:?}{} after {} ms",
        status.and_then(|x| x.code()),
        if timed_out {
            " (killed at the timeout)"
        } else {
            ""
        },
        elapsed.as_millis()
    );
    if o.mode == Mode::Print {
        let st = summarize_stream(&String::from_utf8_lossy(&stdout));
        let _ = writeln!(
            s,
            "  stream-json: {} lines ({} unparsed), types {:?}",
            st.lines, st.unparsed, st.types
        );
        let _ = writeln!(s, "  init: {}", st.init.join("; "));
        let _ = writeln!(s, "  result: {}", st.result.join("; "));
        let _ = writeln!(s, "  stderr: {} bytes", stderr.len());
    }
    let _ = writeln!(
        s,
        "  evidence: plugin hooks {}, mod {}, --settings env applied {}",
        if rec.hook_events.is_empty() {
            "NOT seen"
        } else {
            "seen"
        },
        if rec.mod_stats.batches == 0 {
            "NOT seen"
        } else {
            "seen"
        },
        if rec.otlp.metrics_requests + rec.otlp.logs_requests > 0 {
            "yes (OTLP arrived)"
        } else {
            "unknown (no OTLP)"
        }
    );
    s.push('\n');
    s.push_str(&rec.summary(&expected));
    rec.save_fixture("summary", "txt", s.as_bytes());
    drop(rec);
    println!("{s}");
    Ok(ExitCode::SUCCESS)
}
