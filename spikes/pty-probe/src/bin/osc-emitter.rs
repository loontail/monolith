//! osc-emitter: child program for `pty-probe osc`. Turns on VT processing, writes the
//! sequences S1 checks (titles, BEL, OSC 7501 query and reports, OSC 52/8/9;4/133,
//! DEC 2026 synchronized output, DSR and DA1 queries), then prints whatever the host
//! sends back on stdin.

use std::io::{Read, Write};
use std::time::{Duration, Instant};

use windows::Win32::System::Console::{
    CONSOLE_MODE, ENABLE_PROCESSED_OUTPUT, ENABLE_VIRTUAL_TERMINAL_INPUT, ENABLE_VIRTUAL_TERMINAL_PROCESSING,
    GetConsoleMode, GetStdHandle, STD_INPUT_HANDLE, STD_OUTPUT_HANDLE, SetConsoleMode,
};

fn main() {
    unsafe {
        if let Ok(out) = GetStdHandle(STD_OUTPUT_HANDLE) {
            let mut mode = CONSOLE_MODE::default();
            let _ = GetConsoleMode(out, &mut mode);
            let _ = SetConsoleMode(out, mode | ENABLE_PROCESSED_OUTPUT | ENABLE_VIRTUAL_TERMINAL_PROCESSING);
        }
        if let Ok(inp) = GetStdHandle(STD_INPUT_HANDLE) {
            // Raw VT input: no line buffering or echo, so replies arrive as they come.
            let _ = SetConsoleMode(inp, ENABLE_VIRTUAL_TERMINAL_INPUT);
        }
    }
    let mut out = std::io::stdout();
    let seqs: &[(&str, &str)] = &[
        ("title OSC 0 (BEL)", "\x1b]0;monolith-title-0\x07"),
        ("title OSC 2 (ST)", "\x1b]2;monolith-title-2\x1b\\"),
        ("bare BEL", "\x07"),
        ("OSC 7501 capability query", "\x1b]7501;?\x1b\\"),
        ("OSC 7501 status report", "\x1b]7501;state=working\x1b\\"),
        ("OSC 52 clipboard write", "\x1b]52;c;ZGFyZGFudXM=\x07"),
        ("OSC 8 hyperlink", "\x1b]8;;https://example.org/\x1b\\link\x1b]8;;\x1b\\"),
        ("OSC 9;4 progress", "\x1b]9;4;1;50\x07"),
        ("OSC 133 prompt mark", "\x1b]133;A\x07"),
        ("OSC 10 fg color query", "\x1b]10;?\x1b\\"),
        ("DEC 2026 sync begin/end", "\x1b[?2026hsync\x1b[?2026l"),
        ("DSR 6n", "\x1b[6n"),
        ("DA1", "\x1b[c"),
    ];
    for (label, s) in seqs {
        let _ = write!(out, "{label}: ");
        let _ = out.write_all(s.as_bytes());
        let _ = writeln!(out);
        let _ = out.flush();
        std::thread::sleep(Duration::from_millis(30));
    }
    // Collect replies for a while on a separate thread.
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
    let mut got = Vec::new();
    let deadline = Instant::now() + Duration::from_millis(1500);
    while Instant::now() < deadline {
        if let Ok(chunk) = rx.recv_timeout(Duration::from_millis(50)) {
            got.extend(chunk);
        }
    }
    let shown: String = got
        .iter()
        .map(|&b| match b {
            0x1b => "\\e".to_string(),
            0x20..=0x7e => (b as char).to_string(),
            _ => format!("\\x{b:02x}"),
        })
        .collect();
    let _ = writeln!(out, "REPLIES: {shown}");
    let _ = out.flush();
    std::thread::sleep(Duration::from_millis(300));
}
