//! A stdio "language server" for the host tests (test-only; never shipped). It reads
//! Content-Length frames and answers by `method`:
//!
//! - `echo`: sends the same body back;
//! - `env`: answers `{"names": [...], "cwd": "..."}` (variable names only);
//! - `stderr`: writes `text` to stderr;
//! - `big`: sends one frame of `size` bytes (a JSON string padded with `x`);
//! - `badHeader`: writes a header without Content-Length;
//! - `flood`: sends `count` small frames;
//! - `exit`: exits with `code`.
//!
//! Anything else is echoed.
//!
//! Started as `go install <target>` it is a Go instead: it reports its arguments and environment to
//! `TEST_GO_REPORT` and makes `GOBIN\gopls.exe`, or fails, makes nothing or never ends, as the
//! target says.

use std::io::{self, BufRead, BufReader, Write};

fn read_frame(r: &mut dyn BufRead) -> Option<Vec<u8>> {
    let mut length = None;
    loop {
        let mut line = String::new();
        if r.read_line(&mut line).ok()? == 0 {
            return None;
        }
        let line = line.trim_end();
        if line.is_empty() {
            break;
        }
        if let Some((k, v)) = line.split_once(':')
            && k.eq_ignore_ascii_case("content-length")
        {
            length = v.trim().parse::<usize>().ok();
        }
    }
    let mut body = vec![0u8; length?];
    r.read_exact(&mut body).ok()?;
    Some(body)
}

fn send(out: &mut dyn Write, body: &[u8]) {
    let _ = write!(out, "Content-Length: {}\r\n\r\n", body.len());
    let _ = out.write_all(body);
    let _ = out.flush();
}

fn go_install(args: &[String]) -> i32 {
    let target = args.last().map(String::as_str).unwrap_or_default();
    if let Some(report) = std::env::var_os("TEST_GO_REPORT") {
        let env: serde_json::Map<String, serde_json::Value> =
            std::env::vars().map(|(k, v)| (k.to_ascii_uppercase(), v.into())).collect();
        let _ = std::fs::write(report, serde_json::json!({ "args": args, "env": env }).to_string());
    }
    if target.contains("/fail/") {
        eprintln!("go: downloading {target}\ngo: {target}: not found");
        return 1;
    }
    if target.contains("/slow/") {
        std::thread::sleep(std::time::Duration::from_secs(60));
    }
    let Some(bin) = std::env::var_os("GOBIN").filter(|_| !target.contains("/nothing/")) else { return 0 };
    // As Go leaves them: a module cache beside it.
    if let Some(modules) = std::env::var_os("GOMODCACHE") {
        let _ = std::fs::create_dir_all(std::path::Path::new(&modules).join("cache"));
    }
    let gopls = std::path::Path::new(&bin).join(format!("gopls{}", std::env::consts::EXE_SUFFIX));
    i32::from(std::fs::write(gopls, b"MZ gopls").is_err())
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.first().is_some_and(|a| a == "install") {
        std::process::exit(go_install(&args));
    }
    let stdin = io::stdin();
    let mut input = BufReader::new(stdin.lock());
    let stdout = io::stdout();
    let mut out = stdout.lock();
    while let Some(body) = read_frame(&mut input) {
        let v: serde_json::Value = serde_json::from_slice(&body).unwrap_or(serde_json::Value::Null);
        match v.get("method").and_then(|m| m.as_str()).unwrap_or("") {
            "env" => {
                let mut names: Vec<String> =
                    std::env::vars_os().map(|(k, _)| k.to_string_lossy().into_owned()).collect();
                names.sort();
                let cwd = std::env::current_dir().map(|p| p.to_string_lossy().into_owned()).unwrap_or_default();
                let reply = serde_json::json!({ "names": names, "cwd": cwd });
                send(&mut out, reply.to_string().as_bytes());
            }
            "stderr" => {
                let text = v.get("text").and_then(|t| t.as_str()).unwrap_or("");
                let _ = io::stderr().write_all(text.as_bytes());
                let _ = io::stderr().flush();
                send(&mut out, br#"{"ok":true}"#);
            }
            "big" => {
                let size = v.get("size").and_then(|s| s.as_u64()).unwrap_or(0) as usize;
                let mut payload = Vec::with_capacity(size);
                payload.extend_from_slice(b"\"");
                payload.resize(size.saturating_sub(1).max(1), b'x');
                payload.push(b'"');
                send(&mut out, &payload);
            }
            "badHeader" => {
                let _ = out.write_all(b"X-Nothing: 1\r\n\r\n{}");
                let _ = out.flush();
            }
            "flood" => {
                let count = v.get("count").and_then(|s| s.as_u64()).unwrap_or(0);
                for i in 0..count {
                    send(&mut out, format!("{{\"n\":{i}}}").as_bytes());
                }
            }
            "exit" => {
                let code = v.get("code").and_then(|c| c.as_i64()).unwrap_or(0) as i32;
                std::process::exit(code);
            }
            _ => send(&mut out, &body),
        }
    }
}
