//! pty-probe: spike S1 (docs/brief.md 10.2). Hosts a command in a pseudo console,
//! feeds the output to a vt100 parser and reports screen snapshots, throughput,
//! terminal sequences and process-tree behavior.
//!
//! Usage: pty-probe <snapshot|flood|osc|orphan> [options] -- <command> [args...]
//!   --backend own|portable     own ConPTY code (default) or portable-pty 0.9
//!   --conpty inbox|bundled     own backend: kernel32 or a sideloaded conpty.dll
//!   --conpty-dll <abs path>    default: <exe dir>\bundled\conpty.dll
//!   --flags <n>                CreatePseudoConsole flags for the own backend (default 0)
//!   --size CxR  --resize CxR  --wait <ms>  --hold <ms>  --scrollback <lines>
//!   --job / --no-job           own backend: kill-on-close Job Object (default on)
//!   --answer-dsr / --no-answer-dsr   reply to CSI 6n (default on)
//!   --reply-osc                reply to OSC 7501 / OSC 10 queries with test values
//!   --mb <n>                   flood: size of the generated file (default 100)
//!   --tree                     print the process tree under this probe
//!   --env-drop <NAME>          own backend: leave NAME out of the child's explicit environment

mod conpty;
mod scan;

use std::fs::File;
use std::io::Write;
use std::path::PathBuf;
use std::sync::mpsc::{self, Receiver, RecvTimeoutError};
use std::time::{Duration, Instant};

use anyhow::{Context, Result, bail};
use portable_pty::{CommandBuilder, PtySize, native_pty_system};

struct Args {
    mode: String,
    backend: String,
    conpty: String,
    conpty_dll: PathBuf,
    flags: u32,
    cols: u16,
    rows: u16,
    resize: Option<(u16, u16)>,
    wait_ms: u64,
    hold_ms: u64,
    scrollback: usize,
    job: bool,
    answer_dsr: bool,
    reply_osc: bool,
    mb: u64,
    tree: bool,
    env_drop: Vec<String>,
    cmd: Vec<String>,
}

fn nz(v: u16) -> std::num::NonZeroU16 {
    std::num::NonZeroU16::new(v.max(1)).expect("non-zero")
}

fn parse_size(s: &str) -> Result<(u16, u16)> {
    let (c, r) = s.split_once('x').context("size must be CxR")?;
    Ok((c.parse()?, r.parse()?))
}

fn parse_args() -> Result<Args> {
    let mut it = std::env::args().skip(1);
    let mode = it.next().context("missing mode")?;
    let exe_dir = std::env::current_exe()?.parent().unwrap().to_path_buf();
    let mut a = Args {
        mode,
        backend: "own".into(),
        conpty: "inbox".into(),
        conpty_dll: exe_dir.join("bundled").join("conpty.dll"),
        flags: 0,
        cols: 120,
        rows: 30,
        resize: None,
        wait_ms: 3000,
        hold_ms: 1500,
        scrollback: 10_000,
        job: true,
        answer_dsr: true,
        reply_osc: false,
        mb: 100,
        tree: false,
        env_drop: Vec::new(),
        cmd: Vec::new(),
    };
    while let Some(arg) = it.next() {
        match arg.as_str() {
            "--" => {
                a.cmd = it.by_ref().collect();
                break;
            }
            "--backend" => a.backend = it.next().context("--backend value")?,
            "--conpty" => a.conpty = it.next().context("--conpty value")?,
            "--conpty-dll" => a.conpty_dll = PathBuf::from(it.next().context("--conpty-dll value")?),
            "--flags" => a.flags = it.next().context("--flags value")?.parse()?,
            "--size" => (a.cols, a.rows) = parse_size(&it.next().context("--size value")?)?,
            "--resize" => a.resize = Some(parse_size(&it.next().context("--resize value")?)?),
            "--wait" => a.wait_ms = it.next().context("--wait value")?.parse()?,
            "--hold" => a.hold_ms = it.next().context("--hold value")?.parse()?,
            "--scrollback" => a.scrollback = it.next().context("--scrollback value")?.parse()?,
            "--job" => a.job = true,
            "--no-job" => a.job = false,
            "--answer-dsr" => a.answer_dsr = true,
            "--no-answer-dsr" => a.answer_dsr = false,
            "--reply-osc" => a.reply_osc = true,
            "--mb" => a.mb = it.next().context("--mb value")?.parse()?,
            "--tree" => a.tree = true,
            "--env-drop" => a.env_drop.push(it.next().context("--env-drop value")?),
            other => bail!("unknown option {other}"),
        }
    }
    Ok(a)
}

/// Resolves a program to an absolute path: absolute paths as given, otherwise a PATH
/// search with PATHEXT (the probe never relies on CreateProcess's own search).
fn resolve_program(name: &str) -> Result<PathBuf> {
    let p = PathBuf::from(name);
    if p.is_absolute() {
        return Ok(p);
    }
    let exts: Vec<String> = if p.extension().is_some() {
        vec![String::new()]
    } else {
        std::env::var("PATHEXT").unwrap_or_else(|_| ".COM;.EXE;.BAT;.CMD".into()).split(';').filter(|s| !s.is_empty()).map(|s| s.to_string()).collect()
    };
    for dir in std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default()) {
        for ext in &exts {
            let candidate = dir.join(format!("{name}{ext}"));
            if candidate.is_file() {
                return Ok(candidate);
            }
        }
    }
    bail!("{name} not found on PATH")
}

/// Either backend behind one small interface.
enum Session {
    Own(conpty::Pty),
    Portable {
        master: Box<dyn portable_pty::MasterPty + Send>,
        child: Box<dyn portable_pty::Child + Send + Sync>,
        writer: Box<dyn Write + Send>,
    },
}

impl Session {
    fn start(a: &Args, cmd: &[String]) -> Result<(Session, Receiver<Vec<u8>>)> {
        let (tx, rx) = mpsc::channel();
        if a.backend == "portable" {
            let pair = native_pty_system().openpty(PtySize { rows: a.rows, cols: a.cols, pixel_width: 0, pixel_height: 0 })?;
            let mut builder = CommandBuilder::new(&cmd[0]);
            builder.args(&cmd[1..]);
            let child = pair.slave.spawn_command(builder)?;
            drop(pair.slave);
            let mut reader = pair.master.try_clone_reader()?;
            let writer = pair.master.take_writer()?;
            std::thread::spawn(move || {
                let mut buf = vec![0u8; 64 * 1024];
                while let Ok(n) = std::io::Read::read(&mut reader, &mut buf) {
                    if n == 0 || tx.send(buf[..n].to_vec()).is_err() {
                        break;
                    }
                }
            });
            Ok((Session::Portable { master: pair.master, child, writer }, rx))
        } else {
            let source = if a.conpty == "bundled" { conpty::Source::Bundled(a.conpty_dll.clone()) } else { conpty::Source::Inbox };
            // The probe runs under scripts\clean-env.ps1, so its own environment is the
            // Appendix B one; pass it explicitly (minus --env-drop names).
            // Hidden per-drive current-directory entries ("=E:") are not part of a clean block.
            let env: Vec<(String, String)> = std::env::vars()
                .filter(|(k, _)| !k.is_empty() && !k.starts_with('='))
                .filter(|(k, _)| !a.env_drop.iter().any(|d| d.eq_ignore_ascii_case(k)))
                .collect();
            let program = resolve_program(&cmd[0])?;
            let mut pty = conpty::Pty::spawn(&conpty::Spawn {
                source,
                flags: a.flags,
                cols: a.cols,
                rows: a.rows,
                program: &program,
                args: &cmd[1..],
                env: &env,
                cwd: None,
                job: a.job,
                breakaway_ok: false,
            })?;
            let reader = pty.take_reader().context("reader")?;
            std::thread::spawn(move || conpty::pump(reader, tx));
            Ok((Session::Own(pty), rx))
        }
    }

    fn label(&self) -> String {
        match self {
            Session::Own(p) => format!("own ConPTY, {}, job={}", p.label, p.has_job()),
            Session::Portable { .. } => "portable-pty 0.9 (conpty.dll via search order, else kernel32; no job)".into(),
        }
    }

    fn pid(&self) -> u32 {
        match self {
            Session::Own(p) => p.pid,
            Session::Portable { child, .. } => child.process_id().unwrap_or(0),
        }
    }

    fn write(&mut self, bytes: &[u8]) -> Result<()> {
        match self {
            Session::Own(p) => p.write(bytes),
            Session::Portable { writer, .. } => {
                writer.write_all(bytes)?;
                writer.flush()?;
                Ok(())
            }
        }
    }

    fn resize(&mut self, cols: u16, rows: u16) -> Result<()> {
        match self {
            Session::Own(p) => p.resize(cols, rows),
            Session::Portable { master, .. } => master.resize(PtySize { rows, cols, pixel_width: 0, pixel_height: 0 }),
        }
    }

    fn exit_code(&mut self, ms: u32) -> Option<u32> {
        match self {
            Session::Own(p) => p.wait(ms),
            Session::Portable { child, .. } => {
                let deadline = Instant::now() + Duration::from_millis(ms as u64);
                loop {
                    if let Ok(Some(status)) = child.try_wait() {
                        return Some(status.exit_code());
                    }
                    if Instant::now() >= deadline {
                        return None;
                    }
                    std::thread::sleep(Duration::from_millis(20));
                }
            }
        }
    }

    fn close(&mut self) {
        match self {
            Session::Own(p) => p.close_console(),
            Session::Portable { .. } => {}
        }
    }
}

/// Feeds output into the scanner and parser for `ms`, answering queries.
struct Term {
    parser: vt100::Parser,
    scan: scan::Scanner,
    answer_dsr: bool,
    reply_osc: bool,
    chunks: u64,
    max_gap: Duration,
    last_chunk: Option<Instant>,
    parse_time: Duration,
    replies: Vec<String>,
}

impl Term {
    fn new(a: &Args) -> Term {
        Term {
            parser: vt100::Parser::new(nz(a.rows), nz(a.cols), a.scrollback),
            scan: scan::Scanner::default(),
            answer_dsr: a.answer_dsr,
            reply_osc: a.reply_osc,
            chunks: 0,
            max_gap: Duration::ZERO,
            last_chunk: None,
            parse_time: Duration::ZERO,
            replies: Vec::new(),
        }
    }

    fn handle(&mut self, s: &mut Session, chunk: &[u8]) -> Result<()> {
        let now = Instant::now();
        if let Some(last) = self.last_chunk {
            self.max_gap = self.max_gap.max(now - last);
        }
        self.last_chunk = Some(now);
        self.chunks += 1;
        let events = self.scan.feed(chunk);
        let t = Instant::now();
        self.parser.process(chunk);
        self.parse_time += t.elapsed();
        for e in events {
            match e {
                scan::Event::CursorQuery if self.answer_dsr => {
                    let (r, c) = self.parser.screen().cursor_position();
                    let reply = format!("\x1b[{};{}R", r + 1, c + 1);
                    s.write(reply.as_bytes())?;
                    self.replies.push("DSR".into());
                }
                scan::Event::Da1 if self.answer_dsr => {
                    // What xterm.js answers: VT100 with advanced video option.
                    s.write(b"\x1b[?1;2c")?;
                    self.replies.push("DA1".into());
                }
                scan::Event::CsiQuery(params, fin) if self.answer_dsr => {
                    let reply: Option<String> = match (params.as_str(), fin) {
                        // DECRQM: report private modes 2026 (sync output) and 2004 (bracketed paste) as reset-but-supported.
                        (m, b'p') => m.trim_start_matches('?').trim_end_matches('$').parse::<u32>().ok().map(|n| format!("\x1b[?{n};2$y")),
                        // kitty keyboard protocol query: flags 0 (supported, nothing enabled).
                        ("?", b'u') => Some("\x1b[?0u".into()),
                        // XTVERSION
                        (">", b'q') => Some("\x1bP>|Monolith-probe 0.0\x1b\\".into()),
                        // DA2
                        (_, b'c') => Some("\x1b[>0;0;0c".into()),
                        _ => None,
                    };
                    if let Some(r) = reply {
                        s.write(r.as_bytes())?;
                        self.replies.push(format!("CSI {params}{}", fin as char));
                    }
                }
                scan::Event::Osc(p) if self.reply_osc => {
                    let text = String::from_utf8_lossy(&p).to_string();
                    if text == "7501;?" {
                        // Program Status Protocol rev 0.4 capability reply.
                        s.write(b"\x1b]7501;?:states=idle,working,done,blocked,error:kinds=permission,question,auth\x1b\\")?;
                        self.replies.push("OSC7501 capability".into());
                    } else if text == "10;?" {
                        s.write(b"\x1b]10;rgb:d0d0/d0d0/d0d0\x1b\\")?;
                        self.replies.push("OSC10".into());
                    } else if text == "11;?" {
                        s.write(b"\x1b]11;rgb:1010/1212/1414\x1b\\")?;
                        self.replies.push("OSC11".into());
                    }
                }
                _ => {}
            }
        }
        Ok(())
    }

    fn pump(&mut self, s: &mut Session, rx: &Receiver<Vec<u8>>, ms: u64) -> Result<bool> {
        let deadline = Instant::now() + Duration::from_millis(ms);
        loop {
            let left = deadline.saturating_duration_since(Instant::now());
            if left.is_zero() {
                return Ok(true);
            }
            match rx.recv_timeout(left.min(Duration::from_millis(50))) {
                Ok(chunk) => self.handle(s, &chunk)?,
                Err(RecvTimeoutError::Timeout) => {}
                Err(RecvTimeoutError::Disconnected) => return Ok(false),
            }
        }
    }

    fn screen(&self) -> String {
        let screen = self.parser.screen();
        let (rows, cols) = screen.size();
        let (rows, cols) = (rows.get(), cols.get());
        let mut out = format!("+{}+ {cols}x{rows}\n", "-".repeat(cols as usize));
        for line in screen.rows(0, cols) {
            out.push('|');
            out.push_str(&line);
            out.push_str(&" ".repeat((cols as usize).saturating_sub(line.chars().count())));
            out.push_str("|\n");
        }
        out.push_str(&format!("+{}+\n", "-".repeat(cols as usize)));
        out
    }
}

fn process_tree(root: u32) -> Vec<String> {
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, PROCESSENTRY32W, Process32FirstW, Process32NextW, TH32CS_SNAPPROCESS,
    };
    let mut procs: Vec<(u32, u32, String)> = Vec::new();
    unsafe {
        let Ok(snap) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) else { return vec![] };
        let mut e = PROCESSENTRY32W { dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32, ..Default::default() };
        if Process32FirstW(snap, &mut e).is_ok() {
            loop {
                let len = e.szExeFile.iter().position(|&c| c == 0).unwrap_or(e.szExeFile.len());
                procs.push((e.th32ProcessID, e.th32ParentProcessID, String::from_utf16_lossy(&e.szExeFile[..len])));
                if Process32NextW(snap, &mut e).is_err() {
                    break;
                }
            }
        }
        let _ = CloseHandle(snap);
    }
    let mut out = Vec::new();
    fn walk(procs: &[(u32, u32, String)], pid: u32, depth: usize, out: &mut Vec<String>) {
        for (p, parent, name) in procs {
            if *parent == pid && *p != pid {
                out.push(format!("{}{} (pid {})", "  ".repeat(depth), name, p));
                walk(procs, *p, depth + 1, out);
            }
        }
    }
    walk(&procs, root, 0, &mut out);
    out
}

fn peak_working_set_mb() -> f64 {
    use windows::Win32::System::ProcessStatus::{GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS};
    use windows::Win32::System::Threading::GetCurrentProcess;
    let mut c = PROCESS_MEMORY_COUNTERS { cb: std::mem::size_of::<PROCESS_MEMORY_COUNTERS>() as u32, ..Default::default() };
    unsafe {
        let _ = GetProcessMemoryInfo(GetCurrentProcess(), &mut c, c.cb);
    }
    c.PeakWorkingSetSize as f64 / (1024.0 * 1024.0)
}

fn print_tree(a: &Args) {
    if a.tree {
        println!("process tree under probe (pid {}):", std::process::id());
        for line in process_tree(std::process::id()) {
            println!("  {line}");
        }
    }
}

fn run() -> Result<()> {
    let a = parse_args()?;
    match a.mode.as_str() {
        "snapshot" | "osc" => {
            if a.cmd.is_empty() {
                bail!("missing command after --");
            }
            let (mut s, rx) = Session::start(&a, &a.cmd)?;
            println!("backend: {}; flags={:#x}; child pid {}", s.label(), a.flags, s.pid());
            let mut t = Term::new(&a);
            let alive = t.pump(&mut s, &rx, a.wait_ms)?;
            print_tree(&a);
            println!("== screen after {} ms (child running: {alive})", a.wait_ms);
            print!("{}", t.screen());
            if let Some((c, r)) = a.resize {
                s.resize(c, r)?;
                t.parser.screen_mut().set_size(nz(r), nz(c));
                t.pump(&mut s, &rx, a.wait_ms)?;
                println!("== screen after resize to {c}x{r}");
                print!("{}", t.screen());
            }
            println!("== sequences seen\n{}", t.scan.report());
            println!("replies sent: {:?}", t.replies);
            s.close();
            let _ = t.pump(&mut s, &rx, 500);
            println!("exit code: {:?}", s.exit_code(3000));
        }
        "flood" => {
            let dir = std::env::current_exe()?.parent().unwrap().join("flood");
            std::fs::create_dir_all(&dir)?;
            let file = dir.join(format!("flood-{}mb.txt", a.mb));
            if !file.exists() {
                let mut f = std::io::BufWriter::new(File::create(&file)?);
                let line = format!("{}\r\n", "x".repeat(96));
                let lines = a.mb * 1024 * 1024 / line.len() as u64;
                for i in 0..lines {
                    write!(f, "{:08} {}", i, &line[9..])?;
                }
                f.flush()?;
            }
            let input_bytes = std::fs::metadata(&file)?.len();
            let cmd = vec!["cmd.exe".to_string(), "/c".into(), "type".into(), file.display().to_string()];
            let start = Instant::now();
            let (mut s, rx) = Session::start(&a, &cmd)?;
            println!("backend: {}; flags={:#x}", s.label(), a.flags);
            let mut t = Term::new(&a);
            let mut exited_at = None;
            loop {
                match rx.recv_timeout(Duration::from_millis(200)) {
                    Ok(chunk) => t.handle(&mut s, &chunk)?,
                    Err(RecvTimeoutError::Disconnected) => break,
                    Err(RecvTimeoutError::Timeout) => {
                        if exited_at.is_none() && s.exit_code(0).is_some() {
                            exited_at = Some(Instant::now());
                            s.close();
                        }
                        if let Some(at) = exited_at {
                            if at.elapsed() > Duration::from_secs(3) {
                                break;
                            }
                        }
                    }
                }
            }
            let elapsed = start.elapsed();
            println!(
                "input {:.1} MB; pty output {:.1} MB in {} chunks; {:.2} s; {:.1} MB/s of input; parser {:.2} s; max gap between chunks {} ms; peak working set {:.1} MB (scrollback {} lines)",
                input_bytes as f64 / 1048576.0,
                t.scan.bytes as f64 / 1048576.0,
                t.chunks,
                elapsed.as_secs_f64(),
                input_bytes as f64 / 1048576.0 / elapsed.as_secs_f64(),
                t.parse_time.as_secs_f64(),
                t.max_gap.as_millis(),
                peak_working_set_mb(),
                a.scrollback
            );
            println!("exit code: {:?}", s.exit_code(3000));
        }
        "orphan" => {
            if a.cmd.is_empty() {
                bail!("missing command after --");
            }
            let (s, _rx) = Session::start(&a, &a.cmd)?;
            println!("backend: {}; probe pid {}; child pid {}", s.label(), std::process::id(), s.pid());
            std::thread::sleep(Duration::from_millis(a.hold_ms));
            print_tree(&a);
            println!("exiting abruptly without cleanup");
            std::io::stdout().flush()?;
            std::process::exit(3);
        }
        other => bail!("unknown mode {other}"),
    }
    Ok(())
}

fn main() {
    if let Err(e) = run() {
        eprintln!("pty-probe: {e:#}");
        std::process::exit(1);
    }
}
