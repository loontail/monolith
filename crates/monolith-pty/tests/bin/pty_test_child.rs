//! pty-test-child: the console program the monolith-pty integration tests run inside the
//! pseudo console (Windows) or pseudo terminal (Unix). Never shipped. The first argument picks
//! the mode:
//!
//! - `echo`: prints `READY`, reads one line (cooked input), prints `got:<line>`, exits 7.
//! - `size`: prints `READY`; for each input line `size` prints `SIZE <cols>x<rows>`;
//!   `quit` exits 0.
//! - `osc`: raw VT input; sends an OSC query split over two writes, prints
//!   `REPLIES:<what arrived on stdin within 500 ms, escaped>`, then titles, BEL and OSC
//!   reports, then `DONE`; exits 0.
//! - `env NAME...`: prints `ENV NAME=<value>` or `ENV NAME unset` for each name; exits 0.
//! - `grandchild`: starts `sleep` detached (no console; on Unix in a process group of its
//!   own), prints `GRANDCHILD <pid>`, sleeps.
//! - `leave`: as `grandchild`, but exits 0 at once and leaves `sleep` running.
//! - `sleep`: sleeps forever.
//! - `flood <lines>`: writes `<lines>` lines of 100 bytes on the terminal (`%08d ` + 89 `x` +
//!   CRLF), one write each, then `FLOOD-END`; exits 0.
//! - `count <bytes>`: prints `READY`, reads raw input until `<bytes>` bytes arrived, prints
//!   `COUNT <n> <checksum>`; exits 0.
//! - `exit <code>`: prints `bye`, exits with `<code>`.
//! - `breakaway <secs>`: starts `sleep-for <secs>` detached with CREATE_BREAKAWAY_FROM_JOB (on
//!   Unix in a session of its own, `setsid`), prints `BREAKAWAY <pid>` or
//!   `BREAKAWAY failed <os error>`, then sleeps.
//! - `sleep-for <secs>`: sleeps that long, then exits 0.
//! - `pipes`: for plain pipes (the process host): prints `READY`, then for every stdin
//!   line writes `out:<line>` to stdout and `err:<line>` to stderr; at end of input prints
//!   `EOF` and exits 3.
//! - `tty` (Unix): prints `TTY ctty=<bool> leader=<bool> fg=<bool>`: whether `/dev/tty` opens,
//!   whether it leads its session, whether its group is the terminal's foreground; exits 0.
//! - `fds` (Unix): prints `FDS <open descriptors above 2>` or `FDS none`; exits 0.

use std::io::{Read, Write};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

fn main() {
    std::process::exit(run());
}

fn run() -> i32 {
    // Before anything else opens a descriptor.
    let inherited = os::open_descriptors();
    let args: Vec<String> = std::env::args().skip(1).collect();
    let arg = |i: usize| args.get(i).map(String::as_str).unwrap_or("");
    os::enable_vt_output();
    match arg(0) {
        "echo" => echo(),
        "size" => size(),
        "osc" => osc(),
        "env" => env(&args[1..]),
        "grandchild" => grandchild(true),
        "leave" => grandchild(false),
        "sleep" => sleep_forever(),
        "flood" => flood(arg(1).parse().unwrap_or(0)),
        "count" => count(arg(1).parse().unwrap_or(0)),
        "exit" => {
            say("bye");
            arg(1).parse().unwrap_or(0)
        }
        "pipes" => pipes(),
        "breakaway" => breakaway(arg(1)),
        "sleep-for" => {
            std::thread::sleep(Duration::from_secs(arg(1).parse().unwrap_or(0)));
            0
        }
        "tty" if cfg!(unix) => {
            say(&os::terminal_report());
            0
        }
        "fds" if cfg!(unix) => {
            let list: Vec<String> = inherited.iter().map(i32::to_string).collect();
            say(&format!("FDS {}", if list.is_empty() { "none".to_string() } else { list.join(",") }));
            0
        }
        _ => 64,
    }
}

/// One line on stdout. A Unix terminal turns the newline into CRLF itself (ONLCR).
fn say(line: &str) {
    let mut out = std::io::stdout().lock();
    let _ = write!(out, "{line}{}", os::NEWLINE);
    let _ = out.flush();
}

fn raw(bytes: &[u8]) {
    let mut out = std::io::stdout().lock();
    let _ = out.write_all(bytes);
    let _ = out.flush();
}

fn read_line() -> Option<String> {
    let mut line = String::new();
    match std::io::stdin().read_line(&mut line) {
        Ok(0) | Err(_) => None,
        Ok(_) => Some(line.trim_end_matches(['\r', '\n']).to_string()),
    }
}

fn pipes() -> i32 {
    say("READY");
    while let Some(line) = read_line() {
        say(&format!("out:{line}"));
        let mut err = std::io::stderr().lock();
        let _ = writeln!(err, "err:{line}");
        let _ = err.flush();
    }
    say("EOF");
    3
}

fn echo() -> i32 {
    say("READY");
    let line = read_line().unwrap_or_default();
    say(&format!("got:{line}"));
    7
}

fn size() -> i32 {
    say("READY");
    while let Some(line) = read_line() {
        match line.trim() {
            "size" => match os::terminal_size() {
                Some((cols, rows)) => say(&format!("SIZE {cols}x{rows}")),
                None => say("SIZE unknown"),
            },
            "quit" => return 0,
            _ => {}
        }
    }
    0
}

fn escaped(bytes: &[u8]) -> String {
    bytes
        .iter()
        .map(|&b| match b {
            0x1b => "\\e".to_string(),
            b'\\' => "\\\\".to_string(),
            0x20..=0x7e => (b as char).to_string(),
            _ => format!("\\x{b:02x}"),
        })
        .collect()
}

fn osc() -> i32 {
    os::raw_input();
    let (tx, rx) = std::sync::mpsc::channel::<Vec<u8>>();
    std::thread::spawn(move || {
        let mut stdin = std::io::stdin();
        let mut buf = [0u8; 4096];
        while let Ok(n) = stdin.read(&mut buf) {
            if n == 0 || tx.send(buf[..n].to_vec()).is_err() {
                break;
            }
        }
    });
    // A query no terminal here answers, split over two writes.
    raw(b"\x1b]75");
    std::thread::sleep(Duration::from_millis(30));
    raw(b"01;?\x1b\\");
    let mut got = Vec::new();
    let deadline = Instant::now() + Duration::from_millis(500);
    while Instant::now() < deadline {
        if let Ok(chunk) = rx.recv_timeout(Duration::from_millis(20)) {
            got.extend(chunk);
        }
    }
    say(&format!("REPLIES:{}", escaped(&got)));
    raw(b"\x1b]0;monolith-title-0\x07");
    std::thread::sleep(Duration::from_millis(60));
    raw(b"\x1b]2;monolith-title-2\x1b\\");
    raw(b"\x07");
    raw(b"\x1b]7501;state=working\x1b\\");
    raw(b"\x1b]7501;STATE=idle\x1b\\");
    raw(b"\x1b]7501;state=blocked:kind=permission\x1b\\");
    say("DONE");
    std::thread::sleep(Duration::from_millis(100));
    0
}

fn env(names: &[String]) -> i32 {
    for name in names {
        match std::env::var_os(name) {
            Some(v) => say(&format!("ENV {name}={}", v.to_string_lossy())),
            None => say(&format!("ENV {name} unset")),
        }
    }
    0
}

fn myself(args: &[&str]) -> Option<Command> {
    let me = std::env::current_exe().ok()?;
    let mut cmd = Command::new(me);
    cmd.args(args).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
    Some(cmd)
}

fn grandchild(stay: bool) -> i32 {
    let Some(mut cmd) = myself(&["sleep"]) else { return 70 };
    os::detached(&mut cmd);
    match cmd.spawn() {
        Ok(child) => {
            say(&format!("GRANDCHILD {}", child.id()));
            if stay { sleep_forever() } else { 0 }
        }
        Err(e) => {
            say(&format!("GRANDCHILD failed: {e}"));
            71
        }
    }
}

fn breakaway(secs: &str) -> i32 {
    let Some(mut cmd) = myself(&["sleep-for", secs]) else { return 70 };
    os::breaking_away(&mut cmd);
    match cmd.spawn() {
        Ok(child) => say(&format!("BREAKAWAY {}", child.id())),
        Err(e) => say(&format!("BREAKAWAY failed {}", e.raw_os_error().unwrap_or(-1))),
    }
    sleep_forever()
}

fn sleep_forever() -> i32 {
    loop {
        std::thread::sleep(Duration::from_secs(3600));
    }
}

fn flood(lines: u32) -> i32 {
    let tail = "x".repeat(89);
    let mut out = std::io::stdout().lock();
    for i in 0..lines {
        let _ = write!(out, "{i:08} {tail}{}", os::NEWLINE);
        let _ = out.flush();
    }
    let _ = write!(out, "FLOOD-END{}", os::NEWLINE);
    let _ = out.flush();
    0
}

fn count(expected: usize) -> i32 {
    os::raw_input();
    say("READY");
    let mut stdin = std::io::stdin();
    let mut buf = [0u8; 8192];
    let (mut n, mut sum) = (0usize, 0u64);
    while n < expected {
        match stdin.read(&mut buf) {
            Ok(0) | Err(_) => break,
            Ok(k) => {
                n += k;
                sum = buf[..k].iter().fold(sum, |s, &b| s.wrapping_mul(31).wrapping_add(u64::from(b)));
            }
        }
    }
    say(&format!("COUNT {n} {sum}"));
    0
}

#[cfg(windows)]
mod os {
    use std::os::windows::process::CommandExt;
    use std::process::Command;

    use windows::Win32::System::Console::{
        CONSOLE_MODE, CONSOLE_SCREEN_BUFFER_INFO, ENABLE_PROCESSED_OUTPUT, ENABLE_VIRTUAL_TERMINAL_INPUT,
        ENABLE_VIRTUAL_TERMINAL_PROCESSING, GetConsoleMode, GetConsoleScreenBufferInfo, GetStdHandle, STD_INPUT_HANDLE,
        STD_OUTPUT_HANDLE, SetConsoleMode,
    };

    const DETACHED_PROCESS: u32 = 0x0000_0008;
    const CREATE_NEW_PROCESS_GROUP: u32 = 0x0000_0200;
    const CREATE_BREAKAWAY_FROM_JOB: u32 = 0x0100_0000;

    pub const NEWLINE: &str = "\r\n";

    pub fn open_descriptors() -> Vec<i32> {
        Vec::new()
    }

    pub fn terminal_report() -> String {
        String::new()
    }

    pub fn enable_vt_output() {
        // SAFETY: console mode calls on this process's standard handles.
        unsafe {
            if let Ok(out) = GetStdHandle(STD_OUTPUT_HANDLE) {
                let mut mode = CONSOLE_MODE::default();
                let _ = GetConsoleMode(out, &mut mode);
                let _ = SetConsoleMode(out, mode | ENABLE_PROCESSED_OUTPUT | ENABLE_VIRTUAL_TERMINAL_PROCESSING);
            }
        }
    }

    /// Raw VT input: no line buffering, no echo, no Ctrl+C processing.
    pub fn raw_input() {
        // SAFETY: a console mode call on this process's standard input.
        unsafe {
            if let Ok(inp) = GetStdHandle(STD_INPUT_HANDLE) {
                let _ = SetConsoleMode(inp, ENABLE_VIRTUAL_TERMINAL_INPUT);
            }
        }
    }

    pub fn terminal_size() -> Option<(i32, i32)> {
        let mut info = CONSOLE_SCREEN_BUFFER_INFO::default();
        // SAFETY: an out-parameter for this process's standard output.
        let ok =
            unsafe { GetStdHandle(STD_OUTPUT_HANDLE).and_then(|h| GetConsoleScreenBufferInfo(h, &mut info)).is_ok() };
        let w = info.srWindow;
        ok.then(|| (i32::from(w.Right - w.Left + 1), i32::from(w.Bottom - w.Top + 1)))
    }

    pub fn detached(cmd: &mut Command) {
        cmd.creation_flags(DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP);
    }

    pub fn breaking_away(cmd: &mut Command) {
        cmd.creation_flags(DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP | CREATE_BREAKAWAY_FROM_JOB);
    }
}

#[cfg(unix)]
mod os {
    use std::os::unix::process::CommandExt;
    use std::process::Command;

    pub const NEWLINE: &str = "\n";

    /// The descriptors above 2 that are open now.
    pub fn open_descriptors() -> Vec<i32> {
        // SAFETY: F_GETFD only reads a descriptor's flags; it fails for one that is not open.
        (3..1024).filter(|fd| unsafe { libc::fcntl(*fd, libc::F_GETFD) } != -1).collect()
    }

    pub fn terminal_report() -> String {
        let ctty = std::fs::OpenOptions::new().read(true).write(true).open("/dev/tty").is_ok();
        // SAFETY: plain queries of this process and its standard input.
        let (leader, fg) = unsafe { (libc::getsid(0) == libc::getpid(), libc::tcgetpgrp(0) == libc::getpgrp()) };
        format!("TTY ctty={ctty} leader={leader} fg={fg}")
    }

    pub fn enable_vt_output() {}

    /// Raw input: no line editing, no echo, no signals from keys, no flow control or CR
    /// translation. Output processing stays as it is.
    pub fn raw_input() {
        // SAFETY: all-zero is a valid termios, which tcgetattr fills; tcsetattr reads it.
        unsafe {
            let mut t: libc::termios = std::mem::zeroed();
            if libc::tcgetattr(0, &raw mut t) == -1 {
                return;
            }
            t.c_lflag &= !(libc::ICANON | libc::ECHO | libc::ISIG | libc::IEXTEN);
            t.c_iflag &= !(libc::IXON | libc::ICRNL | libc::INLCR | libc::IGNCR | libc::BRKINT | libc::ISTRIP);
            t.c_cc[libc::VMIN] = 1;
            t.c_cc[libc::VTIME] = 0;
            libc::tcsetattr(0, libc::TCSANOW, &raw const t);
        }
    }

    pub fn terminal_size() -> Option<(i32, i32)> {
        let mut size = libc::winsize { ws_row: 0, ws_col: 0, ws_xpixel: 0, ws_ypixel: 0 };
        // SAFETY: TIOCGWINSZ writes one winsize through the pointer.
        let ok = unsafe { libc::ioctl(1, libc::TIOCGWINSZ, &raw mut size) } != -1;
        ok.then(|| (i32::from(size.ws_col), i32::from(size.ws_row)))
    }

    /// A process group of its own (CREATE_NEW_PROCESS_GROUP), in the same session.
    pub fn detached(cmd: &mut Command) {
        cmd.process_group(0);
    }

    /// A session of its own, what leaving a job is on Unix.
    pub fn breaking_away(cmd: &mut Command) {
        // SAFETY: setsid(2) is async-signal-safe, so it may run between fork and exec.
        unsafe {
            cmd.pre_exec(|| {
                if libc::setsid() == -1 {
                    return Err(std::io::Error::last_os_error());
                }
                Ok(())
            });
        }
    }
}
