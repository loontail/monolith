#![allow(clippy::unwrap_used, clippy::expect_used)]
// Some helpers of the real shells' tests read what only Windows' shells write (cmd's `set`).
#![cfg_attr(not(windows), allow(dead_code))]

use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use tauri::ipc::{Channel, InvokeResponseBody};

use super::*;

/// Output and events a test view received.
#[derive(Clone, Default)]
struct View {
    bytes: Arc<Mutex<Vec<u8>>>,
    events: Arc<Mutex<Vec<String>>>,
}

impl View {
    fn channels(&self) -> (Channel<TerminalBytes>, Channel<ShellEvent>) {
        let bytes = Arc::clone(&self.bytes);
        let events = Arc::clone(&self.events);
        (
            Channel::new(move |body| {
                if let InvokeResponseBody::Raw(b) = body {
                    bytes.lock().unwrap().extend_from_slice(&b);
                }
                Ok(())
            }),
            Channel::new(move |body| {
                if let InvokeResponseBody::Json(j) = body {
                    events.lock().unwrap().push(j);
                }
                Ok(())
            }),
        )
    }

    fn text(&self) -> String {
        String::from_utf8_lossy(&self.bytes.lock().unwrap()).into_owned()
    }

    fn exited(&self) -> bool {
        self.events.lock().unwrap().iter().any(|e| e.contains("\"exited\""))
    }
}

fn wait_for(what: &str, timeout: Duration, mut done: impl FnMut() -> bool) {
    let start = Instant::now();
    while !done() {
        assert!(start.elapsed() < timeout, "timed out waiting for {what}");
        std::thread::sleep(Duration::from_millis(50));
    }
}

fn user_block() -> Result<Vec<(String, String)>, String> {
    monolith_adapter_claude::env::user_default_environment().map_err(|e| e.to_string())
}

fn host(cdp_blocked: bool) -> ShellHost {
    host_in(Box::new(|_| Vec::new()), cdp_blocked)
}

fn host_in(tool_env: FolderEnv, cdp_blocked: bool) -> ShellHost {
    // The inbox ConPTY: the bundled files are not next to the test executable.
    ShellHost::new(ShellHostConfig { bundled_conpty: None, base_env: Box::new(user_block), tool_env, cdp_blocked })
}

// ---------------------------------------------------------------------------------------
// Pure parts
// ---------------------------------------------------------------------------------------

#[test]
fn kept_output_replays_without_its_queries_and_live_output_is_untouched() {
    let shell = Shell::new("sh-1".into(), ShellKind::Cmd, PathBuf::from(r"C:\x"), false);
    // Output before any view: kept. A DA1 query in it must not be answered again, and a
    // query cut by the end of the replay is finished on the live output.
    shell.push_output(b"PS C:\\x> dir\r\n\x1b[c");
    shell.push_output(b"done\r\n\x1b[");
    let view = View::default();
    let (out, ev) = view.channels();
    shell.attach(out, ev);
    assert_eq!(view.text(), "PS C:\\x> dir\r\ndone\r\n", "replayed without the queries");
    shell.push_output(b"6nlive \x1b[c");
    assert_eq!(view.text(), "PS C:\\x> dir\r\ndone\r\nlive \x1b[c", "live queries reach the emulator");
    assert!(!view.exited());
    shell.exited(Some(0));
    assert!(view.exited() && shell.ended());
    assert_eq!(shell.info().exit_code, Some(0));
    assert_eq!(shell.write(b"x", InputCause::Key).unwrap_err().code.as_deref(), Some("shellEnded"));
    // A re-attached view learns that it ended.
    let again = View::default();
    let (out, ev) = again.channels();
    shell.attach(out, ev);
    assert!(again.exited());
}

/// Flow control: a program waits while its view has too much to take in, and only then.
#[test]
fn a_view_that_cannot_keep_up_holds_the_program_back() {
    const PIECE: usize = 1 << 20;
    let shell = Arc::new(Shell::new("sh-1".into(), ShellKind::Cmd, PathBuf::from(r"C:\x"), false));
    let piece = vec![b'x'; PIECE];
    let quick = |shell: &Shell| {
        let start = Instant::now();
        shell.push_output(&piece);
        start.elapsed() < UNREAD_WAIT / 2
    };
    // Without a view nothing waits: the shell goes on and the ring keeps the end.
    for _ in 0..UNREAD_MAX / PIECE + 4 {
        assert!(quick(&shell));
    }
    let view = View::default();
    let (out, ev) = view.channels();
    shell.attach(out, ev);
    let replayed = view.bytes.lock().unwrap().len();
    assert_eq!(lock(&shell.state).unread, replayed, "the replay is on its way too");
    shell.ack(replayed);
    // Up to the mark nothing waits.
    for _ in 0..UNREAD_MAX / PIECE {
        assert!(quick(&shell));
    }
    // Beyond it the program waits until the view has taken something in.
    let pushing = {
        let (shell, piece) = (Arc::clone(&shell), piece.clone());
        std::thread::spawn(move || {
            let start = Instant::now();
            shell.push_output(&piece);
            start.elapsed()
        })
    };
    std::thread::sleep(UNREAD_WAIT / 4);
    assert!(!pushing.is_finished(), "it waits");
    shell.ack(2 * PIECE);
    assert!(pushing.join().unwrap() < UNREAD_WAIT, "it went on with the view");
    // Everything came, in order and whole.
    assert_eq!(view.bytes.lock().unwrap().len(), replayed + UNREAD_MAX + PIECE);
    assert_eq!(lock(&shell.state).unread, UNREAD_MAX - PIECE);
}

/// A page that hangs, or is gone, never stops a program.
#[test]
fn a_view_that_says_nothing_stops_nothing() {
    let shell = Arc::new(Shell::new("sh-1".into(), ShellKind::Cmd, PathBuf::from(r"C:\x"), false));
    let view = View::default();
    let (out, ev) = view.channels();
    shell.attach(out, ev);
    let flood = vec![b'x'; UNREAD_MAX + 1];
    let start = Instant::now();
    shell.push_output(&flood);
    let waited = start.elapsed();
    assert!(waited >= UNREAD_WAIT && waited < UNREAD_WAIT * 3, "{waited:?}");
    let waits = |shell: &Arc<Shell>| {
        let shell = Arc::clone(shell);
        std::thread::spawn(move || {
            let start = Instant::now();
            shell.push_output(b"x");
            start.elapsed()
        })
    };
    // The page is loaded again: its view goes, the output is kept for the next one.
    let pushing = waits(&shell);
    std::thread::sleep(UNREAD_WAIT / 4);
    shell.view_gone();
    assert!(pushing.join().unwrap() < UNREAD_WAIT);
    let before = view.bytes.lock().unwrap().len();
    shell.push_output(b"later");
    assert_eq!(view.bytes.lock().unwrap().len(), before, "nothing for a view that is gone");
    let next = View::default();
    let (out, ev) = next.channels();
    shell.attach(out, ev);
    assert!(next.text().ends_with("xlater"));
    // The user ends the shell: its last output waits for nobody.
    shell.push_output(&flood);
    let pushing = waits(&shell);
    std::thread::sleep(UNREAD_WAIT / 4);
    shell.kill();
    assert!(pushing.join().unwrap() < UNREAD_WAIT);
}

#[test]
fn the_kept_output_is_capped_in_memory() {
    let shell = Shell::new("sh-1".into(), ShellKind::Cmd, PathBuf::from(r"C:\x"), false);
    let chunk = vec![b'x'; 64 << 10];
    for _ in 0..40 {
        shell.push_output(&chunk);
    }
    let st = lock(&shell.state);
    assert!(st.ring_bytes <= SCROLLBACK_BYTES, "{}", st.ring_bytes);
    assert_eq!(st.ring_bytes, st.ring.iter().map(Vec::len).sum::<usize>());
}

#[test]
fn a_reply_that_is_not_one_is_refused_and_counted() {
    let shell = Shell::new("sh-1".into(), ShellKind::Cmd, PathBuf::from(r"C:\x"), false);
    let e = shell.write(b"del *.*\r", InputCause::Reply).unwrap_err();
    assert_eq!(e.code.as_deref(), Some("notAReply"));
    assert_eq!(shell.counts().refused, 1);
    // A valid reply to a shell without a console: refused as ended, not counted.
    assert_eq!(shell.write(b"\x1b[0n", InputCause::Reply).unwrap_err().code.as_deref(), Some("shellEnded"));
    assert_eq!(shell.counts(), InputCounts { refused: 1, ..InputCounts::default() });
}

#[test]
fn the_folder_is_the_asked_one_or_home() {
    let tmp = tempfile::tempdir().unwrap();
    let home = tmp.path().join("home");
    std::fs::create_dir_all(&home).unwrap();
    // Windows names the home folder USERPROFILE, macOS HOME; each reads its own.
    let elsewhere = tmp.path().join("elsewhere");
    std::fs::create_dir_all(&elsewhere).unwrap();
    let (own, other) = if cfg!(windows) { ("USERPROFILE", "HOME") } else { ("HOME", "USERPROFILE") };
    let env = vec![(other.to_string(), elsewhere.display().to_string()), (own.to_string(), home.display().to_string())];
    let asked = tmp.path().display().to_string();
    assert_eq!(resolve_cwd(Some(&asked), &env).unwrap(), (tmp.path().to_path_buf(), false));
    let gone = tmp.path().join("removed-worktree").display().to_string();
    assert_eq!(resolve_cwd(Some(&gone), &env).unwrap(), (home.clone(), true));
    assert_eq!(resolve_cwd(None, &env).unwrap(), (home.clone(), false));
    assert_eq!(resolve_cwd(Some("  "), &env).unwrap(), (home, false));
    assert!(resolve_cwd(Some(r"relative\dir"), &env).is_err());
    // A relative home is no home.
    let relative = vec![(own.to_string(), "home".to_string())];
    assert_eq!(resolve_cwd(None, &relative).unwrap(), (std::env::temp_dir(), false));
}

#[test]
fn no_shell_starts_while_cdp_is_open_without_the_fake_cli() {
    let host = host(true);
    let (out, ev) = View::default().channels();
    let e = host.open(Some(ShellKind::Cmd), None, (80, 24), out, ev).unwrap_err();
    assert_eq!(e.code.as_deref(), Some("devCdpActive"));
    assert!(host.all().is_empty());
}

/// "No code path connects a chat's session to a shell": the shell host uses nothing from
/// the session, sign-in or profile modules (or the vendor adapter), writes nothing to disk,
/// and no session module mentions shells.
#[test]
fn shells_and_sessions_do_not_know_each_other() {
    let dir = concat!(env!("CARGO_MANIFEST_DIR"), "/src");
    let read = |p: &str| std::fs::read_to_string(format!("{dir}/{p}")).unwrap();
    let shell_sources =
        ["shells/mod.rs", "shells/detect.rs", "shells/env.rs", "shells/input.rs", "shells/setup.rs", "termio.rs"];
    let forbidden = [
        "crate::sessions",
        "sessions::",
        "crate::terminals",
        "crate::profiles",
        "crate::ops",
        "monolith_adapter_claude",
        "Runtime>",
        "SessionId",
        "ProfileId",
        "std::fs",
        "fs::write",
        "File::",
        "OpenOptions",
    ];
    for file in shell_sources {
        // Its test items, wherever they are, are not the host's code.
        let code = crate::source_scan::production_code(&read(file).replace("\r\n", "\n"));
        for word in forbidden {
            assert!(!code.contains(word), "{file} mentions {word}");
        }
    }
    let mut session_files: Vec<String> = std::fs::read_dir(format!("{dir}/sessions"))
        .unwrap()
        .map(|e| format!("sessions/{}", e.unwrap().file_name().to_string_lossy()))
        .collect();
    session_files.extend(["terminals.rs", "profiles.rs", "runtime.rs"].map(String::from));
    assert!(session_files.len() > 5);
    for file in &session_files {
        let text = read(file).to_ascii_lowercase();
        for word in ["shells::", "shellhost", "shell_write", "crate::shells"] {
            assert!(!text.contains(word), "{file} mentions {word}");
        }
    }
}

// ---------------------------------------------------------------------------------------
// Real shells in pseudo consoles (cmd.exe, which every Windows has)
// ---------------------------------------------------------------------------------------

/// Types a line as the user would (one key write per character, then Enter).
fn type_line(shell: &Shell, line: &str) {
    for ch in line.chars() {
        shell.write(ch.to_string().as_bytes(), InputCause::Key).unwrap();
    }
    shell.write(b"\r", InputCause::Key).unwrap();
}

fn parse_set_output(raw: &[u8]) -> Vec<(String, String)> {
    let units: Vec<u16> = raw.as_chunks::<2>().0.iter().map(|c| u16::from_le_bytes(*c)).collect();
    let text = String::from_utf16_lossy(&units);
    text.lines()
        .filter(|l| !l.is_empty())
        .filter_map(|l| l.split_once('=').map(|(k, v)| (k.to_string(), v.to_string())))
        .collect()
}

/// docs/constraints.md Appendix B / hard constraint 3 for shells: with a poisoned parent environment
/// the shell's environment is exactly the user's default block plus TERM_PROGRAM=Monolith and what its folder adds.
#[cfg(windows)]
#[test]
fn a_poisoned_parent_leaves_the_shell_with_the_users_block_plus_term_program() {
    for (name, value) in [
        ("CLAUDECODE", "1"),
        ("CLAUDE_CODE_ENTRYPOINT", "cli"),
        ("ANTHROPIC_API_KEY", "sk-ant-api03-poison"),
        ("CLAUDE_CODE_OAUTH_TOKEN", "sk-ant-oat01-poison"),
        ("MONOLITH_BRIDGE_TOKEN", "stale-token-from-a-parent"),
        ("MONOLITH_W315_POISON", "1"),
        ("VSCODE_PID", "4242"),
        ("WT_SESSION", "guid"),
    ] {
        // SAFETY: test-only; the std environment lock serializes this with every other
        // environment access in the process, and nothing here reads it through C.
        unsafe { std::env::set_var(name, value) };
    }
    let tmp = tempfile::tempdir().unwrap();
    let tools = |name: &str| (name.to_string(), format!(r"D:\mono\git\ab12\{name}"));
    let tools = vec![tools("GH_CONFIG_DIR"), tools("GLAB_CONFIG_DIR")];
    let (folder, adds) = (tmp.path().to_path_buf(), tools.clone());
    let host = host_in(Box::new(move |cwd| if cwd == folder { adds.clone() } else { Vec::new() }), false);
    let view = View::default();
    let (out, ev) = view.channels();
    let shell = host.open(Some(ShellKind::Cmd), Some(&tmp.path().display().to_string()), (200, 30), out, ev).unwrap();
    assert_eq!(shell.cwd, tmp.path());
    // Unicode output (/u) so every value compares exactly.
    type_line(&shell, "cmd /d /u /c set>env.txt");
    let file = tmp.path().join("env.txt");
    wait_for("env.txt", Duration::from_secs(20), || std::fs::metadata(&file).is_ok_and(|m| m.len() > 0));
    std::thread::sleep(Duration::from_millis(300));
    let got = parse_set_output(&std::fs::read(&file).unwrap());
    shell.kill();

    let mut expected: Vec<(String, String)> = user_block()
        .unwrap()
        .into_iter()
        .filter(|(k, _)| !k.starts_with('=') && !k.to_ascii_uppercase().starts_with("MONOLITH_"))
        .collect();
    expected.retain(|(k, _)| !k.eq_ignore_ascii_case("TERM_PROGRAM"));
    expected.push(("TERM_PROGRAM".into(), "Monolith".into()));
    expected.retain(|(k, _)| !tools.iter().any(|(name, _)| name.eq_ignore_ascii_case(k)));
    expected.extend(tools);
    let find = |list: &[(String, String)], k: &str| list.iter().find(|(n, _)| n.eq_ignore_ascii_case(k)).cloned();
    for (k, v) in &expected {
        assert_eq!(find(&got, k).map(|p| p.1), Some(v.clone()), "{k} must reach the shell unchanged");
    }
    // cmd.exe adds PROMPT for itself when the block has none; nothing else is extra.
    for (k, _) in &got {
        assert!(
            find(&expected, k).is_some() || k.eq_ignore_ascii_case("PROMPT"),
            "{k} is not from the user's block or the folder"
        );
    }
    for poison in ["CLAUDECODE", "ANTHROPIC_API_KEY", "CLAUDE_CODE_OAUTH_TOKEN", "MONOLITH_BRIDGE_TOKEN", "WT_SESSION"]
    {
        assert!(find(&got, poison).is_none(), "{poison} leaked from the parent");
    }
}

/// The write counter: only key, paste, pointer and reply writes reach the shell, a fake
/// reply is refused, resizes are counted; the shell's own `exit` ends it.
#[cfg(windows)]
#[test]
fn the_write_counter_shows_each_user_event() {
    let host = host(false);
    let tmp = tempfile::tempdir().unwrap();
    let view = View::default();
    let (out, ev) = view.channels();
    let shell = host.open(Some(ShellKind::Cmd), Some(&tmp.path().display().to_string()), (100, 30), out, ev).unwrap();
    assert_eq!(shell.counts(), InputCounts::default(), "nothing is written on start");
    type_line(&shell, "echo w315-marker");
    wait_for("the echo", Duration::from_secs(20), || view.text().matches("w315-marker").count() >= 2);
    shell.write(b"rem pasted\r", InputCause::Paste).unwrap();
    shell.write(b"\x1b[?1;2c", InputCause::Reply).unwrap();
    assert_eq!(shell.write(b"dir\r", InputCause::Reply).unwrap_err().code.as_deref(), Some("notAReply"));
    shell.resize(120, 40).unwrap();
    let typed = "echo w315-marker".chars().count() as u64 + 1;
    assert_eq!(shell.counts(), InputCounts { key: typed, paste: 1, pointer: 0, reply: 1, refused: 1, resize: 1 });
    assert_eq!(host.all().len(), 1);
    assert_eq!(host.all()[0].info().input, shell.counts());

    type_line(&shell, "exit");
    wait_for("the exit", Duration::from_secs(20), || view.exited());
    assert!(shell.info().ended);
    assert!(shell.pid().is_none(), "the session (and its job) is released");
}

#[cfg(windows)]
mod processes {
    use windows::Win32::Foundation::{CloseHandle, WAIT_OBJECT_0};
    use windows::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, PROCESSENTRY32W, Process32FirstW, Process32NextW, TH32CS_SNAPPROCESS,
    };
    use windows::Win32::System::Threading::{OpenProcess, PROCESS_SYNCHRONIZE, WaitForSingleObject};

    /// (pid, parent pid, exe name) of every process.
    pub fn all() -> Vec<(u32, u32, String)> {
        let mut out = Vec::new();
        // SAFETY: a snapshot handle closed below; entries are read with their size set.
        unsafe {
            let Ok(snap) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) else { return out };
            let mut e = PROCESSENTRY32W { dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32, ..Default::default() };
            let mut ok = Process32FirstW(snap, &mut e).is_ok();
            while ok {
                let len = e.szExeFile.iter().position(|c| *c == 0).unwrap_or(e.szExeFile.len());
                out.push((e.th32ProcessID, e.th32ParentProcessID, String::from_utf16_lossy(&e.szExeFile[..len])));
                ok = Process32NextW(snap, &mut e).is_ok();
            }
            let _ = CloseHandle(snap);
        }
        out
    }

    /// True once the process has exited (or no longer exists).
    pub fn gone(pid: u32) -> bool {
        // SAFETY: the handle is closed below.
        unsafe {
            match OpenProcess(PROCESS_SYNCHRONIZE, false, pid) {
                Ok(h) => {
                    let done = WaitForSingleObject(h, 0) == WAIT_OBJECT_0;
                    let _ = CloseHandle(h);
                    done
                }
                Err(_) => true,
            }
        }
    }
}

/// Closing the app leaves no shell process: the job ends the shell and what it started.
#[cfg(windows)]
#[test]
fn closing_all_shells_leaves_no_process_behind() {
    let host = host(false);
    let view = View::default();
    let (out, ev) = view.channels();
    let shell = host.open(Some(ShellKind::Cmd), None, (100, 30), out, ev).unwrap();
    let shell_pid = shell.pid().unwrap();
    type_line(&shell, "ping -n 120 127.0.0.1");
    let mut child = None;
    wait_for("the ping child", Duration::from_secs(20), || {
        child = processes::all()
            .into_iter()
            .find(|(_, parent, exe)| *parent == shell_pid && exe.eq_ignore_ascii_case("ping.exe"))
            .map(|(pid, _, _)| pid);
        child.is_some()
    });
    let child = child.unwrap();
    assert!(!processes::gone(shell_pid) && !processes::gone(child));
    host.close_all();
    wait_for("the shell tree to end", Duration::from_secs(10), || processes::gone(shell_pid) && processes::gone(child));
    assert!(host.all().is_empty());
    wait_for("the exit event", Duration::from_secs(10), || view.exited());
}

// ---------------------------------------------------------------------------------------
// A setup's command
// ---------------------------------------------------------------------------------------

/// What the setup of each shell runs: quotes, `&&`, a folder with spaces and the worktree's port. It
/// leaves `made dir\out file.txt`.
fn setup_command(kind: ShellKind) -> &'static str {
    match kind {
        ShellKind::Cmd => r#"mkdir "made dir" && cd "made dir" && echo %PORT% 'q'> "out file.txt""#,
        ShellKind::Pwsh | ShellKind::WindowsPowerShell => {
            r#"New-Item -ItemType Directory "made dir" | Out-Null && Set-Content -Path "made dir\out file.txt" -Value "$env:PORT 'q'""#
        }
        ShellKind::GitBash | ShellKind::Wsl | ShellKind::Zsh | ShellKind::Bash | ShellKind::Fish => {
            r#"mkdir "made dir" && cd "made dir" && echo "$PORT 'q'" > "out file.txt""#
        }
    }
}

/// Runs `command` as the setup of a user who prefers `preferred` in a folder with spaces and checks
/// what it wrote; the shell stays open and nothing was typed into it. It stays open as `runs`.
fn run_setup(preferred: ShellKind, runs: ShellKind, command: &str) {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path().join(format!("a folder of {preferred:?}"));
    std::fs::create_dir_all(&dir).unwrap();
    let host = host(false);
    let view = View::default();
    let (out, ev) = view.channels();
    let port = [("PORT".to_string(), "4127".to_string())];
    let shell = host.open_setup(Some(preferred), &dir, command, &port, (120, 30), out, ev).unwrap();
    assert_eq!(shell.kind, runs, "the setup of a user who prefers {preferred:?}");
    let file = dir.join("made dir").join("out file.txt");
    let start = Instant::now();
    while !std::fs::read(&file).is_ok_and(|b| !b.is_empty()) {
        assert!(start.elapsed() < Duration::from_secs(60), "the setup in {runs:?} wrote nothing: {}", view.text());
        std::thread::sleep(Duration::from_millis(50));
    }
    let bytes = std::fs::read(&file).unwrap();
    // PowerShell writes its own code page or UTF-16; the words are ASCII either way.
    let text: String = bytes.iter().filter(|b| b.is_ascii_graphic() || **b == b' ').map(|b| char::from(*b)).collect();
    assert_eq!(text.trim(), "4127 'q'", "{runs:?} wrote {bytes:?}");
    std::thread::sleep(Duration::from_millis(700));
    assert!(!shell.ended(), "{runs:?} ended after its setup: {}", view.text());
    assert_eq!(shell.counts(), InputCounts::default(), "nothing is typed into a setup's shell");
    assert!(shell.pid().is_some());
    shell.kill();
    assert!(shell.pid().is_none(), "the session (and its job) is released");
}

/// Every shell on this computer as the user's choice: the setup runs as written, `&&` included, in it
/// or (Windows PowerShell 5.1, which rejects `&&`) in the shell it gives way to.
#[cfg(windows)]
#[test]
fn a_setup_runs_as_written_in_every_shell_on_this_computer() {
    let base = user_block().unwrap();
    let found = detect(&base);
    assert!(found.iter().any(|s| s.kind == ShellKind::Cmd));
    for preferred in found.iter().map(|s| s.kind).filter(|k| *k != ShellKind::Wsl) {
        let runs = setup::setup_kind(&found, Some(preferred)).unwrap();
        assert_eq!(runs == preferred, setup::runs_setups(preferred));
        run_setup(preferred, runs, setup_command(runs));
    }
}

/// Every shell on this Mac as the user's choice: a POSIX shell runs the setup's line as written
/// (quotes, `&&`, a folder with spaces, the worktree's port), then the user's own shell stays open,
/// fish and PowerShell too. No shell of Windows is offered.
#[cfg(unix)]
#[test]
fn a_setup_runs_as_written_then_every_shell_of_this_mac_stays() {
    let base = user_block().unwrap();
    let found = detect(&base);
    assert!(found.iter().any(|s| s.kind == ShellKind::Zsh || s.kind == ShellKind::Bash), "{found:?}");
    assert!(found.iter().all(|s| s.kind.unix_name().is_some() && s.program.is_absolute()), "{found:?}");
    assert!(found.iter().filter(|s| s.login).count() <= 1);
    for preferred in found.iter().map(|s| s.kind) {
        run_setup(preferred, preferred, setup_command(ShellKind::Bash));
    }
}

/// Why Windows PowerShell gives way: its language has no `&&`, so the line a setup is tested with
/// does not run there.
#[cfg(windows)]
#[test]
fn windows_powershell_does_not_run_a_line_with_and_and() {
    let base = user_block().unwrap();
    let Some(shell) = detect(&base).into_iter().find(|s| s.kind == ShellKind::WindowsPowerShell) else { return };
    let line = setup::setup_line(ShellKind::WindowsPowerShell, "echo first && echo second").unwrap();
    let out = std::process::Command::new(&shell.program)
        .args(["-NoProfile", "-NonInteractive", "-EncodedCommand", line.args[3].as_str()])
        .env_clear()
        .envs(base.iter().map(|(k, v)| (k.as_str(), v.as_str())))
        .output()
        .unwrap();
    let (said, error) = (String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr));
    assert!(!out.status.success() && !said.contains("first"), "Windows PowerShell ran `&&`: {said}");
    // "The token '&&' is not a valid statement separator in this version."
    assert!(error.contains("InvalidEndOfLine"), "{error}");
}

/// WSL starts its virtual machine first: run by hand (`--ignored`) where a distribution is installed.
#[cfg(windows)]
#[test]
#[ignore = "starts WSL's virtual machine"]
fn a_setup_runs_as_written_in_wsl() {
    let base = user_block().unwrap();
    if detect(&base).iter().any(|s| s.kind == ShellKind::Wsl) {
        run_setup(ShellKind::Wsl, ShellKind::Wsl, setup_command(ShellKind::Wsl));
    }
}

#[test]
fn a_setup_needs_its_folder_and_one_line() {
    let host = host(false);
    let view = View::default();
    let tmp = tempfile::tempdir().unwrap();
    let gone = tmp.path().join("gone");
    let (out, ev) = view.channels();
    let e = host.open_setup(None, &gone, "pnpm install", &[], (80, 24), out, ev).unwrap_err();
    assert_eq!(e.code.as_deref(), Some("folderGone"));
    let (out, ev) = view.channels();
    let e = host.open_setup(None, tmp.path(), "pnpm i\r\nexit", &[], (80, 24), out, ev).unwrap_err();
    assert_eq!(e.kind, crate::runtime::CommandErrorKind::InvalidValue);
    let blocked = super::tests::host(true);
    let (out, ev) = view.channels();
    let e = blocked.open_setup(None, tmp.path(), "pnpm install", &[], (80, 24), out, ev).unwrap_err();
    assert_eq!(e.code.as_deref(), Some("devCdpActive"));
    assert!(host.all().is_empty());
}
