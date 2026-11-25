//! The S8 checks, in order. Each step returns JSON evidence; `run` writes all of it to
//! `out\results-<time>.json` (user paths scrubbed) and quits when `S8_EXIT` is set.

use std::io::{Read, Write};
use std::net::TcpStream;
use std::panic::AssertUnwindSafe;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use base64::Engine;
use serde_json::{Value, json};

use crate::cdp::{self, ev_mark, pane_events_since, wait_until};
use crate::pane::{self, EnvSpec, TabSpec, on_main, on_main_sync};
use crate::{guard, main_window, procs, screen, shared};

/// The pane's fixed browser arguments: SmartScreen off by default (D4), the runtime's own
/// background requests off as far as switches go, no debugging switch.
const PANE_ARGS: &str =
    "--disable-features=msSmartScreenProtection --disable-component-update --disable-background-networking";

/// `S8_ARGS=plain` drops the two network switches (to compare what a fresh folder gets);
/// `webrtc` adds the WebRTC IP handling policy.
fn pane_args() -> String {
    match std::env::var("S8_ARGS").as_deref() {
        Ok("plain") => "--disable-features=msSmartScreenProtection".into(),
        Ok("webrtc") => format!("{PANE_ARGS} --force-webrtc-ip-handling-policy=disable_non_proxied_udp"),
        _ => PANE_ARGS.into(),
    }
}

fn exclusive() -> bool {
    std::env::var("S8_EXCLUSIVE").map_or(true, |v| v != "0")
}

pub struct Ctx {
    pub port: u16,
    pub a: u32,
    pub b: u32,
    pub p: u32,
    pub pane_udf: PathBuf,
    pub main_udf: PathBuf,
}

impl Ctx {
    pub fn url(&self, host: &str, path: &str) -> String {
        format!("http://{host}:{}/{path}", self.port)
    }
}

fn ui(js: String) {
    let _ = main_window().eval(js);
}

fn ui_step(s: &str) {
    println!("[s8] step {s}");
    ui(format!("window.s8 && s8.step({})", json!(s)));
}

pub fn sleep(ms: u64) {
    std::thread::sleep(Duration::from_millis(ms));
}

fn now_unix() -> f64 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_secs_f64()
}

fn scrub(text: &str) -> String {
    let mut out = text.to_string();
    if let Some(home) = std::env::var_os("USERPROFILE") {
        let home = home.to_string_lossy().to_string();
        let json_home = home.replace('\\', "\\\\");
        let user_seg = Path::new(&home).file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
        out = out.replace(&json_home, r"C:\\Users\\<user>").replace(&home, r"C:\Users\<user>");
        if !user_seg.is_empty() {
            out = out.replace(&user_seg, "<user>");
        }
    }
    if let Ok(u) = std::env::var("USERNAME")
        && !u.is_empty()
    {
        out = out.replace(&u, "<user>");
    }
    if let Ok(c) = std::env::var("COMPUTERNAME")
        && !c.is_empty()
    {
        out = out.replace(&c, "<host>");
    }
    out
}

/// Places the pane container over the UI's slot (CSS px to physical px).
pub fn apply_layout() -> Value {
    let rect = shared().pane_rect.lock().unwrap().unwrap_or_default();
    let scale = main_window().scale_factor().unwrap_or(1.0);
    let (x, y, w, h) = (
        (rect.x * scale).round() as i32,
        (rect.y * scale).round() as i32,
        (rect.w * scale).round() as i32,
        (rect.h * scale).round() as i32,
    );
    on_main_sync(move || pane::layout(x, y, w, h));
    json!({ "css": [rect.x, rect.y, rect.w, rect.h], "scale": scale, "physical": [x, y, w, h] })
}

pub fn new_tab(profile: &str, inprivate: bool, visible: bool) -> Result<u32, String> {
    let spec = TabSpec { profile: profile.into(), inprivate, visible, env_key: None, url: None };
    on_main(move |tx| pane::create_tab(spec, tx))
}

pub fn run(steps: &str) {
    let all = steps == "all";
    let want = |s: &str| all || steps.split(',').any(|x| x.trim() == s);
    let s = shared();
    // Give the UI a moment to lay out and report its slot.
    sleep(500);
    ui("s8.state('running')".into());
    let mut res = serde_json::Map::new();
    let t0 = Instant::now();

    let scratch = s.scratch.clone();
    let pane_udf = scratch.join("pane-wv2");
    let main_udf = scratch.join("main-wv2");
    if std::env::var_os("S8_KEEP").is_none() {
        let had = pane_udf.exists();
        let r = std::fs::remove_dir_all(&pane_udf);
        res.insert(
            "freshFolder".into(),
            json!({ "existed": had, "removed": !pane_udf.exists(), "error": r.err().map(|e| e.to_string()) }),
        );
    }

    res.insert("layout".into(), apply_layout());
    let mut ctx = Ctx { port: s.port.load(std::sync::atomic::Ordering::SeqCst), a: 0, b: 0, p: 0, pane_udf, main_udf };

    let step = |name: &str, res: &mut serde_json::Map<String, Value>, f: &mut dyn FnMut() -> Value| {
        ui_step(name);
        let t = Instant::now();
        let v = std::panic::catch_unwind(AssertUnwindSafe(f)).unwrap_or_else(|p| {
            let msg = p.downcast_ref::<String>().cloned().or_else(|| p.downcast_ref::<&str>().map(|s| s.to_string()));
            json!({ "panic": msg })
        });
        res.insert(name.into(), json!({ "ms": t.elapsed().as_millis() as u64, "result": v }));
    };

    let env = step_env(&mut ctx);
    res.insert("env".into(), env);
    if ctx.a == 0 {
        finish(res, t0);
        return;
    }
    if want("isolation") {
        step("isolation", &mut res, &mut || step_isolation(&ctx));
    }
    if want("cmdline") {
        step("cmdline", &mut res, &mut || step_cmdline(&ctx));
    }
    if want("udf") {
        step("udf", &mut res, &mut || step_udf(&ctx));
    }
    if want("cdp") {
        step("cdp", &mut res, &mut || step_cdp(&ctx));
    }
    if want("oopif") {
        step("oopif", &mut res, &mut || step_oopif(&ctx));
    }
    if want("cookies") {
        step("cookies", &mut res, &mut || step_cookies(&ctx));
    }
    if want("popup") {
        step("popup", &mut res, &mut || step_popup(&ctx));
    }
    if want("hidden") {
        step("hidden", &mut res, &mut || step_hidden(&ctx));
    }
    if want("airspace") {
        step("airspace", &mut res, &mut || step_airspace(&ctx));
    }
    if want("cutouts") {
        step("cutouts", &mut res, &mut || step_cutouts(&ctx));
    }
    if want("focus") {
        step("focus", &mut res, &mut || step_focus(&ctx));
    }
    if want("memory") {
        step("memory", &mut res, &mut || step_memory(&ctx));
    }
    if want("localfiles") {
        step("localfiles", &mut res, &mut || crate::localstep::run(&ctx));
    }
    if want("mcp") {
        step("mcp", &mut res, &mut || crate::mcp::run(&ctx));
    }
    step("disk", &mut res, &mut || step_disk(&ctx));
    finish(res, t0);
}

fn finish(mut res: serde_json::Map<String, Value>, t0: Instant) {
    let s = shared();
    res.insert("totalMs".into(), json!(t0.elapsed().as_millis() as u64));
    res.insert("ipcPings".into(), json!(s.ipc_pings.lock().unwrap().clone()));
    res.insert("events".into(), json!(s.events.lock().unwrap().clone()));
    res.insert("httpLog".into(), json!(s.http_log.lock().unwrap().clone()));
    // CDP events are many: keep methods and counts, the details are in the steps.
    let mut counts: std::collections::BTreeMap<String, u64> = Default::default();
    for e in s.cdp_events.lock().unwrap().iter() {
        *counts.entry(e["method"].as_str().unwrap_or("").to_string()).or_default() += 1;
    }
    res.insert("cdpEventCounts".into(), json!(counts));
    let text = scrub(&serde_json::to_string_pretty(&Value::Object(res)).unwrap());
    let stamp = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_secs();
    let path = s.out.join(format!("results-{stamp}.json"));
    let _ = std::fs::write(&path, text);
    let _ = std::fs::write(s.out.join("results-latest.txt"), path.display().to_string());
    println!("[s8] results: {}", path.display());
    ui("s8.state('done')".into());
    if std::env::var_os("S8_EXIT").is_some() {
        sleep(300);
        s.app().exit(0);
    }
}

fn snap(label: &str, ctx: &Ctx) -> Value {
    let all = procs::tree(std::process::id());
    let pane = procs::env_tree(&all, &ctx.pane_udf.to_string_lossy());
    let main = procs::env_tree(&all, &ctx.main_udf.to_string_lossy());
    let host = all.iter().find(|p| p.pid == std::process::id()).map(|p| procs::mb(p.private_bytes));
    json!({ "label": label, "pane": procs::summary(&pane), "mainUi": procs::summary(&main), "hostPrivateMB": host })
}

/// TCP connections of the pane's own processes that leave loopback (the runtime's own
/// traffic; the pages are loopback only). Counts only, no addresses.
fn outbound(ctx: &Ctx) -> Value {
    let all = procs::tree(std::process::id());
    let pids: Vec<String> =
        procs::env_tree(&all, &ctx.pane_udf.to_string_lossy()).iter().map(|p| p.pid.to_string()).collect();
    if pids.is_empty() {
        return json!(null);
    }
    let script = format!(
        "(Get-NetTCPConnection -OwningProcess {} -ErrorAction SilentlyContinue | Where-Object {{ $_.RemoteAddress -notin '127.0.0.1','::1','0.0.0.0','::' }} | Measure-Object).Count",
        pids.join(",")
    );
    let o = std::process::Command::new("powershell").args(["-NoProfile", "-Command", &script]).output();
    json!(o.ok().map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string()))
}

fn step_env(ctx: &mut Ctx) -> Value {
    ui_step("env");
    let mut out = serde_json::Map::new();
    out.insert("guardRefusals".into(), json!(guard::refusals()));
    out.insert("memoryBefore".into(), snap("no pane environment", ctx));
    let spec =
        EnvSpec { udf: ctx.pane_udf.to_string_lossy().into(), args: pane_args(), exclusive: exclusive(), key: None };
    let env = on_main(move |tx| pane::create_env(spec, tx));
    out.insert("environment".into(), json!(env));
    if env.is_err() {
        return Value::Object(out);
    }
    let t = Instant::now();
    let a = new_tab("acct-a", false, true);
    out.insert("firstControllerMs".into(), json!(t.elapsed().as_millis() as u64));
    let t = Instant::now();
    let b = new_tab("acct-b", false, false);
    let p = new_tab("clean", true, false);
    out.insert("twoMoreControllersMs".into(), json!(t.elapsed().as_millis() as u64));
    out.insert("tabs".into(), json!({ "a": a, "b": b, "p": p }));
    let (Ok(a), Ok(b), Ok(p)) = (a, b, p) else { return Value::Object(out) };
    ctx.a = a;
    ctx.b = b;
    ctx.p = p;
    out.insert("layout".into(), apply_layout());
    out.insert(
        "profiles".into(),
        on_main_sync(
            move || json!({ "a": pane::profile_info(a), "b": pane::profile_info(b), "p": pane::profile_info(p) }),
        ),
    );
    out.insert("settings".into(), on_main_sync(move || pane::settings_info(a)));
    if std::env::var_os("S8_JOB").is_some() {
        let pid = on_main_sync(move || pane::browser_pid(a));
        out.insert("killOnCloseJob".into(), json!(procs::tie_to_host(pid)));
    }
    // Event receivers for the agent-facing checks.
    let subs = cdp::subscribe(
        a,
        &[
            "Runtime.consoleAPICalled",
            "Runtime.exceptionThrown",
            "Log.entryAdded",
            "Network.requestWillBeSent",
            "Network.responseReceived",
            "Network.loadingFinished",
            "Network.loadingFailed",
            "Page.loadEventFired",
            "Target.attachedToTarget",
            "Target.detachedFromTarget",
        ],
    );
    out.insert("subscribe".into(), json!(subs));
    sleep(800);
    out.insert("memoryAfter".into(), snap("pane environment, 3 idle tabs (about:blank)", ctx));
    out.insert("nonLoopbackTcpConnections".into(), outbound(ctx));
    Value::Object(out)
}

fn step_isolation(ctx: &Ctx) -> Value {
    let a = ctx.a;
    let port80 = TcpStream::connect_timeout(&"127.0.0.1:80".parse().unwrap(), Duration::from_millis(300)).is_ok();
    let m = ev_mark();
    let pings_before = shared().ipc_pings.lock().unwrap().len();
    let nav = cdp::navigate(a, &ctx.url("127.0.0.1", "probe.html"));
    let done = wait_until(Duration::from_secs(15), || {
        (cdp::eval(a, "document.title").ok()? == json!("probe:done")).then_some(())
    });
    let probe = cdp::eval(a, "window.__probe").unwrap_or_else(|e| json!({ "error": e }));
    let tauri_nav = cdp::navigate(a, "http://tauri.localhost/");
    let ipc_nav = cdp::navigate(a, "http://ipc.localhost/spike_ping");
    let pings_after = shared().ipc_pings.lock().unwrap().len();
    // Control: with web messages on, the same page's postMessage does arrive.
    let control = new_tab("control", true, false).map(|t| {
        let on = on_main_sync(move || pane::set_web_messages(t, true));
        let mc = ev_mark();
        cdp::navigate(t, &ctx.url("127.0.0.1", "probe.html"));
        sleep(1500);
        let got = pane_events_since(mc, Some(t), "webMessageReceived").len();
        on_main_sync(move || pane::close_tab(t));
        json!({ "enabled": on, "webMessagesReceived": got })
    });
    json!({
        "port80Listening": port80,
        "probeNavigation": nav,
        "probeDone": done.is_some(),
        "probe": probe,
        "webMessagesReceived": pane_events_since(m, Some(a), "webMessageReceived").len(),
        "webMessageControl": control,
        "permissionRequests": pane_events_since(m, None, "permissionRequested"),
        "scriptDialogs": pane_events_since(m, None, "scriptDialogOpening"),
        "spikePingCallsDuringStep": pings_after - pings_before,
        "navigateTauriLocalhost": tauri_nav,
        "navigateIpcLocalhost": ipc_nav,
    })
}

fn browser_cmdline_report(procs_list: &[procs::Proc]) -> Value {
    let browser = procs_list.iter().find(|p| p.kind() == "browser");
    json!({
        "processes": procs_list.iter().map(|p| json!({ "pid": p.pid, "type": p.kind() })).collect::<Vec<_>>(),
        "anyRemoteDebugging": procs_list.iter().any(|p| p.cmdline.as_deref().is_some_and(|c| c.contains("--remote-debugging"))),
        "browserCmdline": browser.and_then(|b| b.cmdline.clone()),
    })
}

fn step_cmdline(ctx: &Ctx) -> Value {
    let all = procs::tree(std::process::id());
    let pane = procs::env_tree(&all, &ctx.pane_udf.to_string_lossy());
    let main = procs::env_tree(&all, &ctx.main_udf.to_string_lossy());
    let pane_pid = on_main_sync({
        let a = ctx.a;
        move || pane::browser_pid(a)
    });

    // Why the W3-00 guard exists: a WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS in this process
    // reaches every environment created afterwards, whatever the options say.
    let leak_udf = shared().scratch.join("leak-wv2");
    let _ = std::fs::remove_dir_all(&leak_udf);
    // SAFETY (spike): Windows' SetEnvironmentVariableW is thread-safe; no other thread here
    // reads WEBVIEW2_* while the variable is set.
    unsafe { std::env::set_var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", "--remote-debugging-port=9333") };
    let guard_with_var = guard::refusals();
    let spec = EnvSpec {
        udf: leak_udf.to_string_lossy().into(),
        args: pane_args(),
        exclusive: true,
        key: Some("leak".into()),
    };
    let leak_env = on_main(move |tx| pane::create_env(spec, tx));
    unsafe { std::env::remove_var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS") };
    let mut leak = json!({ "guardWithVariable": guard_with_var, "environment": leak_env });
    if leak_env.is_ok() {
        let spec = TabSpec {
            profile: "leak".into(),
            inprivate: true,
            visible: false,
            env_key: Some("leak".into()),
            url: Some("about:blank".into()),
        };
        let tab: Result<u32, String> = on_main(move |tx| pane::create_tab(spec, tx));
        sleep(1500);
        let all2 = procs::tree(std::process::id());
        let leak_procs = procs::env_tree(&all2, &leak_udf.to_string_lossy());
        leak["processes"] = browser_cmdline_report(&leak_procs);
        leak["port9333"] = json!(http_get("127.0.0.1:9333", "/json/version"));
        let m = ev_mark();
        if let Ok(t) = tab {
            on_main_sync(move || pane::close_tab(t));
        }
        on_main_sync(|| pane::drop_extra_env("leak"));
        let exited = wait_until(Duration::from_secs(15), || {
            pane_events_since(m, None, "browserProcessExited").into_iter().find(|e| e["detail"]["env"] == "leak")
        });
        leak["exitedAfterClose"] = json!(exited.is_some());
        sleep(300);
        leak["port9333AfterClose"] = json!(http_get("127.0.0.1:9333", "/json/version").is_ok());
    }
    json!({
        "paneBrowserPid": pane_pid,
        "pane": browser_cmdline_report(&pane),
        "mainUi": browser_cmdline_report(&main),
        "guardNow": guard::refusals(),
        "envVariableLeak": leak,
    })
}

/// A minimal GET to a loopback port (our own leak check).
fn http_get(addr: &str, path: &str) -> Result<Value, String> {
    let mut c =
        TcpStream::connect_timeout(&addr.parse().unwrap(), Duration::from_millis(800)).map_err(|e| e.to_string())?;
    c.set_read_timeout(Some(Duration::from_secs(3))).ok();
    write!(c, "GET {path} HTTP/1.1\r\nHost: {addr}\r\nConnection: close\r\n\r\n").map_err(|e| e.to_string())?;
    let mut buf = String::new();
    let _ = c.read_to_string(&mut buf);
    let body = buf.split("\r\n\r\n").nth(1).unwrap_or("");
    let v: Value = serde_json::from_str(body).unwrap_or(Value::Null);
    Ok(
        json!({ "status": buf.lines().next(), "browser": v.get("Browser"), "hasWebSocketDebuggerUrl": v.get("webSocketDebuggerUrl").is_some() }),
    )
}

fn step_udf(ctx: &Ctx) -> Value {
    // Same process, same folder, different options.
    let spec = EnvSpec {
        udf: ctx.pane_udf.to_string_lossy().into(),
        args: pane_args(),
        exclusive: !exclusive(),
        key: Some("same-udf".into()),
    };
    let same = on_main(move |tx| pane::create_env(spec, tx));
    if same.is_ok() {
        on_main_sync(|| pane::drop_extra_env("same-udf"));
    }
    // Another process of the same user.
    let exe = std::env::current_exe().unwrap();
    let t = Instant::now();
    let other = std::process::Command::new(exe)
        .args(["--probe-udf", &ctx.pane_udf.to_string_lossy(), &pane_args()])
        .output()
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .map_err(|e| e.to_string());
    json!({
        "paneIsExclusive": exclusive(),
        "sameProcessDifferentOptions": same,
        "otherProcess": other.map(|s| serde_json::from_str::<Value>(&s).unwrap_or(Value::String(s))),
        "otherProcessMs": t.elapsed().as_millis() as u64,
    })
}

fn timed<T>(f: impl FnOnce() -> T) -> (T, u64) {
    let t = Instant::now();
    let v = f();
    (v, t.elapsed().as_millis() as u64)
}

fn save_png(name: &str, b64: &str) -> Result<usize, String> {
    let bytes = base64::engine::general_purpose::STANDARD.decode(b64).map_err(|e| e.to_string())?;
    std::fs::write(shared().out.join(name), &bytes).map_err(|e| e.to_string())?;
    Ok(bytes.len())
}

fn step_cdp(ctx: &Ctx) -> Value {
    let a = ctx.a;
    on_main_sync(move || pane::show_only(a));
    for m in ["Page.enable", "Runtime.enable", "Log.enable", "Network.enable", "DOM.enable", "Accessibility.enable"] {
        let _ = cdp::call(a, m, json!({}));
    }
    let cm = cdp::mark();
    let nav = cdp::navigate(a, &ctx.url("127.0.0.1", "ax.html"));
    sleep(600);
    let load_events = cdp::events_since(cm, a, "Page.loadEventFired").len();
    let mut out = json!({ "navigate": nav, "loadEventFired": load_events });

    let ((nodes, size), ax_ms) = timed(|| cdp::ax_nodes(a, None).unwrap_or_default());
    let interesting: Vec<Value> = nodes
        .iter()
        .filter(|(r, _, _, ig)| !ig && ["button", "textbox", "heading", "StaticText"].contains(&r.as_str()))
        .map(|(r, n, b, _)| json!([r, n, b]))
        .collect();
    out["ax"] = json!({ "ms": ax_ms, "nodes": nodes.len(), "jsonBytes": size, "rows": interesting });

    // Click with a hit-test, as browser.md 3.3 proposes.
    let click = (|| -> Result<Value, String> {
        let save = cdp::find_ax(a, None, "button", "Save")?;
        let (x, y) = cdp::node_center(a, save)?;
        let hit = cdp::node_at(a, x, y)?;
        let (r, ms) = timed(|| cdp::click_at(a, x, y));
        r?;
        sleep(100);
        Ok(
            json!({ "target": save, "hit": hit, "hitMatches": hit == save, "point": [x, y], "dispatchMs": ms, "saveClicks": cdp::eval(a, "window.__clicks.save")? }),
        )
    })();
    out["click"] = json!(click);
    let covered = (|| -> Result<Value, String> {
        let btn = cdp::find_ax(a, None, "button", "Covered")?;
        let (x, y) = cdp::node_center(a, btn)?;
        let hit = cdp::node_at(a, x, y)?;
        let desc = cdp::call(a, "DOM.describeNode", json!({ "backendNodeId": hit }))?;
        // Refuse: another node is on top. Nothing is clicked.
        Ok(
            json!({ "target": btn, "hit": hit, "hitMatches": hit == btn, "hitNode": desc["node"]["nodeName"], "hitAttributes": desc["node"]["attributes"], "refused": hit != btn, "coveredClicks": cdp::eval(a, "window.__clicks.covered")? }),
        )
    })();
    out["coveredClick"] = json!(covered);
    let typed = (|| -> Result<Value, String> {
        let email = cdp::find_ax(a, None, "textbox", "Email")?;
        cdp::call(a, "DOM.focus", json!({ "backendNodeId": email }))?;
        let (r, ms) = timed(|| cdp::call(a, "Input.insertText", json!({ "text": "user@example.test" })));
        r?;
        let pw = cdp::find_ax(a, None, "textbox", "Password")?;
        let desc = cdp::call(a, "DOM.describeNode", json!({ "backendNodeId": pw }))?;
        Ok(
            json!({ "value": cdp::eval(a, "document.getElementById('email').value")?, "insertMs": ms, "passwordAttributes": desc["node"]["attributes"] }),
        )
    })();
    out["type"] = json!(typed);

    let (shot, shot_ms) = timed(|| cdp::call(a, "Page.captureScreenshot", json!({ "format": "png" })));
    out["screenshot"] = match shot {
        Ok(v) => json!({ "ms": shot_ms, "pngBytes": save_png("cdp-ax.png", v["data"].as_str().unwrap_or("")) }),
        Err(e) => json!({ "error": e }),
    };
    let (shot, shot_ms) = timed(|| {
        cdp::call(
            a,
            "Page.captureScreenshot",
            json!({ "format": "jpeg", "quality": 70, "captureBeyondViewport": true, "clip": { "x": 0, "y": 0, "width": 600, "height": 400, "scale": 0.5 } }),
        )
    });
    out["screenshotJpegClip"] = match shot {
        Ok(v) => json!({ "ms": shot_ms, "base64Len": v["data"].as_str().map(str::len) }),
        Err(e) => json!({ "error": e }),
    };

    out["renderedText"] = match cdp::rendered_text(a) {
        Ok((text, strings)) => json!({
            "visibleTextRendered": text.contains("VISIBLE-TEXT"),
            "displayNoneRendered": text.contains("NONE-TEXT"),
            "ariaHiddenRendered": text.contains("ARIA-HIDDEN-TEXT"),
            "displayNoneInDomStrings": strings.iter().any(|s| s.contains("NONE-TEXT")),
            "chars": text.len(),
        }),
        Err(e) => json!({ "error": e }),
    };

    // Monolith's own fixed functions run in an isolated world, out of the page's reach.
    let probe = "[1,2].map(x=>x*2).join(',') + '|' + (document.querySelector('#save') ? 'found' : 'null')";
    out["isolatedWorld"] = (|| -> Result<Value, String> {
        let tree = cdp::call(a, "Page.getFrameTree", json!({}))?;
        let frame = tree["frameTree"]["frame"]["id"].as_str().ok_or("no frame id")?.to_string();
        let w = cdp::call(a, "Page.createIsolatedWorld", json!({ "frameId": frame, "worldName": "monolith" }))?;
        let ctx_id = w["executionContextId"].clone();
        let iso = cdp::call(a, "Runtime.evaluate", json!({ "expression": probe, "contextId": ctx_id, "returnByValue": true }))?;
        Ok(json!({ "isolated": iso["result"]["value"], "mainWorld": cdp::eval(a, probe)?, "pagePatched": cdp::eval(a, "window.__patched === true")? }))
    })()
    .unwrap_or_else(|e| json!({ "error": e }));

    let console: Vec<Value> = cdp::events_since(cm, a, "Runtime.consoleAPICalled")
        .iter()
        .map(|e| json!([e["params"]["type"], e["params"]["args"][0]["value"]]))
        .collect();
    let exceptions: Vec<Value> = cdp::events_since(cm, a, "Runtime.exceptionThrown")
        .iter()
        .map(|e| {
            e["params"]["exceptionDetails"]["exception"]["description"]
                .as_str()
                .unwrap_or("")
                .lines()
                .next()
                .unwrap_or("")
                .into()
        })
        .collect();
    let log: Vec<Value> = cdp::events_since(cm, a, "Log.entryAdded")
        .iter()
        .map(|e| json!([e["params"]["entry"]["source"], e["params"]["entry"]["level"], e["params"]["entry"]["text"]]))
        .collect();
    out["console"] = json!({ "consoleAPICalled": console, "exceptionThrown": exceptions, "logEntryAdded": log });

    let reqs = cdp::events_since(cm, a, "Network.requestWillBeSent");
    let resps = cdp::events_since(cm, a, "Network.responseReceived");
    let fails = cdp::events_since(cm, a, "Network.loadingFailed");
    let url_of = |id: &Value| {
        reqs.iter()
            .find(|r| r["params"]["requestId"] == *id)
            .map(|r| r["params"]["request"]["url"].clone())
            .unwrap_or(Value::Null)
    };
    let api = resps.iter().find(|r| r["params"]["response"]["url"].as_str().is_some_and(|u| u.ends_with("/api/data")));
    let body = api.map(|r| cdp::call(a, "Network.getResponseBody", json!({ "requestId": r["params"]["requestId"] })));
    out["network"] = json!({
        "requestWillBeSent": reqs.len(),
        "responses": resps.iter().map(|r| json!([r["params"]["response"]["url"], r["params"]["response"]["status"]])).collect::<Vec<_>>(),
        "loadingFinished": cdp::events_since(cm, a, "Network.loadingFinished").len(),
        "loadingFailed": fails.iter().map(|f| json!([url_of(&f["params"]["requestId"]), f["params"]["errorText"]])).collect::<Vec<_>>(),
        "apiBody": body.map(|b| b.map(|v| v["body"].clone())),
    });

    out["highlight"] = (|| -> Result<Value, String> {
        cdp::call(a, "Overlay.enable", json!({}))?;
        let save = cdp::find_ax(a, None, "button", "Save")?;
        cdp::call(
            a,
            "Overlay.highlightNode",
            json!({ "backendNodeId": save, "highlightConfig": { "contentColor": { "r": 111, "g": 168, "b": 220, "a": 0.66 }, "showInfo": false } }),
        )?;
        sleep(600);
        cdp::call(a, "Overlay.hideHighlight", json!({}))?;
        Ok(json!("ok"))
    })()
    .unwrap_or_else(|e| json!({ "error": e }));

    // Which other domains answer through the in-process route.
    let m = ev_mark();
    let mut other = serde_json::Map::new();
    for (method, params) in [
        ("Browser.getVersion", json!({})),
        ("Target.getTargets", json!({})),
        ("SystemInfo.getInfo", json!({})),
        ("Target.createTarget", json!({ "url": "about:blank" })),
        ("Network.getAllCookies", json!({})),
        ("Storage.getCookies", json!({})),
    ] {
        let r = cdp::call(a, method, params);
        let summary = match &r {
            Ok(v) => match method {
                "Browser.getVersion" => json!({ "ok": v["product"] }),
                "Target.getTargets" => {
                    json!({ "ok": v["targetInfos"].as_array().map(|t| t.iter().map(|x| x["type"].clone()).collect::<Vec<_>>()) })
                }
                "Network.getAllCookies" | "Storage.getCookies" => {
                    json!({ "ok": format!("{} cookies", v["cookies"].as_array().map_or(0, Vec::len)) })
                }
                "SystemInfo.getInfo" => json!({ "ok": "answered" }),
                _ => json!({ "ok": v }),
            },
            Err(e) => json!({ "error": e.chars().take(200).collect::<String>() }),
        };
        other.insert(method.into(), summary);
    }
    sleep(500);
    other.insert("newWindowEventsAfterCreateTarget".into(), json!(pane_events_since(m, None, "newWindowRequested")));
    other.insert("tabsAfter".into(), json!(on_main_sync(pane::tabs)));
    let created = cdp::call(a, "Target.getTargets", json!({}))
        .ok()
        .and_then(|v| v["targetInfos"].as_array().cloned())
        .unwrap_or_default();
    other.insert("pageTargetsAfterCreate".into(), json!(created.iter().filter(|t| t["type"] == "page").count()));
    if std::env::var_os("S8_LEAVE_TARGET").is_none()
        && let Some(id) = other["Target.createTarget"]["ok"]["targetId"].as_str().map(str::to_owned)
    {
        let r = cdp::call(a, "Target.closeTarget", json!({ "targetId": id }));
        other.insert("Target.closeTarget".into(), json!(r));
    }
    out["otherDomains"] = Value::Object(other);
    // Close any tab Target.createTarget made, and keep tab a in front.
    let known = [ctx.a, ctx.b, ctx.p];
    let extra: Vec<u32> = on_main_sync(pane::tabs)
        .iter()
        .filter_map(|t| t["id"].as_u64().map(|v| v as u32))
        .filter(|id| !known.contains(id))
        .collect();
    for id in extra {
        on_main_sync(move || pane::close_tab(id));
    }
    on_main_sync(move || pane::show_only(a));
    out
}

fn step_oopif(ctx: &Ctx) -> Value {
    let a = ctx.a;
    let auto = cdp::call(
        a,
        "Target.setAutoAttach",
        json!({ "autoAttach": true, "waitForDebuggerOnStart": false, "flatten": true }),
    );
    let cm = cdp::mark();
    let nav = cdp::navigate(a, &ctx.url("127.0.0.1", "oopif.html"));
    let attached = wait_until(Duration::from_secs(8), || {
        cdp::events_since(cm, a, "Target.attachedToTarget")
            .into_iter()
            .find(|e| e["params"]["targetInfo"]["type"] == "iframe")
    });
    let mut out = json!({ "setAutoAttach": auto.map(|_| "ok"), "navigate": nav, "attached": attached.as_ref().map(|e| json!({ "type": e["params"]["targetInfo"]["type"], "url": e["params"]["targetInfo"]["url"] })) });
    sleep(500);
    let in_main = cdp::find_ax(a, None, "button", "Inner button").is_ok();
    out["innerButtonInMainAxTree"] = json!(in_main);
    let Some(att) = attached else { return out };
    let sid = att["params"]["sessionId"].as_str().unwrap_or("").to_string();
    out["session"] = (|| -> Result<Value, String> {
        let _ = cdp::call_in(a, Some(&sid), "Runtime.enable", json!({}));
        let _ = cdp::call_in(a, Some(&sid), "DOM.enable", json!({}));
        let href = cdp::eval_in(a, &sid, "location.href")?;
        let (nodes, _) = cdp::ax_nodes(a, Some(&sid))?;
        let inner = nodes.iter().find(|(r, n, _, _)| r == "button" && n == "Inner button").map(|(_, _, b, _)| *b);
        let mut v = json!({ "href": href, "axNodes": nodes.len(), "innerButton": inner });
        if let Some(b) = inner {
            let q = cdp::call_in(a, Some(&sid), "DOM.getContentQuads", json!({ "backendNodeId": b }))?;
            let quad: Vec<f64> = q["quads"][0].as_array().cloned().unwrap_or_default().iter().filter_map(Value::as_f64).collect();
            if quad.len() == 8 {
                let (x, y) = ((quad[0] + quad[2]) / 2.0, (quad[1] + quad[5]) / 2.0);
                // Input dispatched on the child session, in the frame's coordinates.
                let cm2 = cdp::mark();
                for kind in ["mouseMoved", "mousePressed", "mouseReleased"] {
                    let _ = cdp::call_in(
                        a,
                        Some(&sid),
                        "Input.dispatchMouseEvent",
                        json!({ "type": kind, "x": x, "y": y, "button": if kind == "mouseMoved" { "none" } else { "left" }, "clickCount": 1 }),
                    );
                }
                sleep(200);
                v["sessionClick"] = json!({ "point": [x, y], "innerClicks": cdp::eval_in(a, &sid, "window.__innerClicks")? });
                let logs: Vec<Value> = shared().cdp_events.lock().unwrap()[cm2..]
                    .iter()
                    .filter(|e| e["method"] == "Runtime.consoleAPICalled")
                    .map(|e| json!({ "session": e["session"], "text": e["params"]["args"][0]["value"] }))
                    .collect();
                v["consoleFromChildSession"] = json!(logs);
                // The same click from the top target: frame offset plus frame-local point.
                let frame_el = cdp::eval(a, "(() => { const r = document.getElementById('f').getBoundingClientRect(); return [r.left + 1, r.top + 1]; })()")?;
                let (fx, fy) = (frame_el[0].as_f64().unwrap_or(0.0), frame_el[1].as_f64().unwrap_or(0.0));
                cdp::click_at(a, fx + x, fy + y)?;
                sleep(200);
                v["topTargetClick"] = json!({ "innerClicks": cdp::eval_in(a, &sid, "window.__innerClicks")? });
            }
        }
        Ok(v)
    })()
    .unwrap_or_else(|e| json!({ "error": e }));
    let targets = cdp::call(a, "Target.getTargets", json!({}));
    out["targets"] = json!(targets.map(|v| {
        v["targetInfos"].as_array().map(|t| t.iter().map(|x| json!([x["type"], x["attached"]])).collect::<Vec<_>>())
    }));
    let _ = cdp::call(
        a,
        "Target.setAutoAttach",
        json!({ "autoAttach": false, "waitForDebuggerOnStart": false, "flatten": true }),
    );
    out
}

fn cookies(tab: u32, uri: String) -> Value {
    let r: Result<Value, String> = on_main(move |tx| pane::get_cookies(tab, uri, tx));
    r.unwrap_or_else(|e| json!({ "error": e }))
}

fn last_cookie_header(host: &str, path: &str) -> Value {
    shared()
        .http_log
        .lock()
        .unwrap()
        .iter()
        .rev()
        .find(|e| e["host"].as_str().is_some_and(|h| h.starts_with(host)) && e["path"] == path)
        .map(|e| e["cookie"].clone())
        .unwrap_or(json!("<no request>"))
}

fn step_cookies(ctx: &Ctx) -> Value {
    let (a, b, p) = (ctx.a, ctx.b, ctx.p);
    let exp = now_unix() + 3600.0;
    let mut out = serde_json::Map::new();
    let add = |tab: u32, name: &'static str, domain: &'static str| -> Value {
        json!(on_main_sync(move || pane::add_cookie(tab, name, "1", domain, "/", Some(exp))))
    };
    out.insert(
        "cookieManagerAdds".into(),
        json!({ "cm_host(app.localhost)": add(a, "cm_host", "app.localhost"), "cm_dom(.app.localhost)": add(a, "cm_dom", ".app.localhost") }),
    );
    cdp::navigate(a, &ctx.url("app.localhost", "set-cookies"));
    cdp::navigate(a, &ctx.url("sub.app.localhost", "echo-cookies"));
    let sub_header = last_cookie_header("sub.app.localhost", "/echo-cookies");
    cdp::navigate(a, &ctx.url("app.localhost", "echo-cookies"));
    let app_header = last_cookie_header("app.localhost", "/echo-cookies");
    out.insert("sentToSubdomain".into(), sub_header);
    out.insert("sentToHost".into(), app_header);
    out.insert("managerViewApp".into(), cookies(a, ctx.url("app.localhost", "")));
    out.insert("managerViewSub".into(), cookies(a, ctx.url("sub.app.localhost", "")));
    let urls = json!([ctx.url("app.localhost", ""), ctx.url("sub.app.localhost", "")]);
    out.insert(
        "cdpGetCookies".into(),
        json!(cdp::call(a, "Network.getCookies", json!({ "urls": urls })).map(|v| {
            v["cookies"]
                .as_array()
                .map(|c| c.iter().map(|k| json!([k["name"], k["domain"], k["session"]])).collect::<Vec<_>>())
        })),
    );
    // Identities are separate cookie jars.
    out.insert("profileB".into(), cookies(b, String::new()));
    out.insert("inPrivate".into(), cookies(p, String::new()));
    cdp::navigate(b, &ctx.url("app.localhost", "echo-cookies"));
    out.insert("profileBSentToHost".into(), last_cookie_header("app.localhost", "/echo-cookies"));
    // ClearBrowsingData(COOKIES) on one profile.
    out.insert("clearAdd".into(), add(b, "clear_me", "app.localhost"));
    out.insert("profileBBeforeClear".into(), cookies(b, String::new()));
    let cleared: Result<(), String> = on_main(move |tx| pane::clear_cookies(b, tx));
    out.insert("clear".into(), json!(cleared));
    out.insert("profileBAfterClear".into(), cookies(b, String::new()));
    out.insert("profileAAfterClearB".into(), json!(cookies(a, String::new()).as_array().map(Vec::len)));
    // Markers for the on-disk check at the end.
    out.insert(
        "diskMarkers".into(),
        json!({ "a": add(a, "disk_probe_a", "app.localhost"), "b": add(b, "disk_probe_b", "app.localhost"), "inPrivate": add(p, "inpriv_probe", "app.localhost") }),
    );
    Value::Object(out)
}

fn step_popup(ctx: &Ctx) -> Value {
    let a = ctx.a;
    on_main_sync(move || pane::show_only(a));
    let nav = cdp::navigate(a, &ctx.url("app.localhost", "oauth.html"));
    sleep(300);
    let m = ev_mark();
    let click = (|| -> Result<(), String> {
        let btn = cdp::find_ax(a, None, "button", "Sign in")?;
        let (x, y) = cdp::node_center(a, btn)?;
        cdp::click_at(a, x, y)
    })();
    let result = wait_until(Duration::from_secs(15), || {
        let v = cdp::eval(a, "window.__oauth").ok()?;
        (!v.is_null()).then_some(v)
    });
    sleep(800);
    let popup = pane_events_since(m, Some(a), "popupCreated")
        .first()
        .map(|e| e["detail"]["popup"].as_u64().unwrap_or(0) as u32);
    let popup_navs: Vec<Value> = popup
        .map(|pid| {
            pane_events_since(m, Some(pid), "navigationStarting").iter().map(|e| e["detail"]["uri"].clone()).collect()
        })
        .unwrap_or_default();
    let out = json!({
        "navigate": nav,
        "click": click,
        "openerResult": result,
        "newWindowRequested": pane_events_since(m, Some(a), "newWindowRequested"),
        "popupCreated": pane_events_since(m, Some(a), "popupCreated"),
        "popupNavigations": popup_navs,
        "popupCloseRequested": popup.map(|pid| !pane_events_since(m, Some(pid), "windowCloseRequested").is_empty()),
        "idpCookieInOpenerProfile": cookies(a, ctx.url("idp.localhost", "")),
        "tabsAfter": on_main_sync(pane::tabs),
    });
    on_main_sync(move || pane::show_only(a));
    out
}

/// One second of a tab's life in a given state: frames, timer ticks, a CDP screenshot, a
/// CDP click and a CapturePreview, each with a deadline of its own.
fn measure(a: u32, label: &str) -> Value {
    let quick = |expr: &str| {
        cdp::call_within(
            a,
            None,
            "Runtime.evaluate",
            json!({ "expression": expr, "returnByValue": true }),
            Duration::from_secs(3),
        )
        .map(|v| v["result"]["value"].clone())
    };
    let s0 = quick("window.__anim()").unwrap_or_else(|e| json!({ "error": e }));
    sleep(1000);
    let s1 = quick("window.__anim()").unwrap_or_else(|e| json!({ "error": e }));
    let d = |k: &str| s1[k].as_i64().zip(s0[k].as_i64()).map(|(x, y)| x - y);
    let (shot, shot_ms) = timed(|| {
        cdp::call_within(a, None, "Page.captureScreenshot", json!({ "format": "png" }), Duration::from_secs(4))
    });
    let shot = match shot {
        Ok(v) => {
            json!({ "ms": shot_ms, "bytes": save_png(&format!("hidden-{label}.png"), v["data"].as_str().unwrap_or("")) })
        }
        Err(e) => json!({ "ms": shot_ms, "error": e }),
    };
    let bump = (|| -> Result<Value, String> {
        let before = quick("window.__anim().bumps")?.as_i64().unwrap_or(0);
        let btn = cdp::find_ax(a, None, "button", "Bump")?;
        let (x, y) = cdp::node_center(a, btn)?;
        for kind in ["mousePressed", "mouseReleased"] {
            cdp::call_within(
                a,
                None,
                "Input.dispatchMouseEvent",
                json!({ "type": kind, "x": x, "y": y, "button": "left", "clickCount": 1 }),
                Duration::from_secs(3),
            )?;
        }
        sleep(150);
        Ok(json!(quick("window.__anim().bumps")?.as_i64().unwrap_or(0) - before))
    })()
    .unwrap_or_else(|e| json!({ "error": e }));
    let (prev, prev_ms) =
        timed(|| pane::on_main_within(Duration::from_secs(4), move |tx| pane::capture_preview(a, tx)));
    json!({
        "state": s1["state"], "rafPerSec": d("raf"), "ticksPerSec": d("ticks"), "visibilityChanges": s1["vis"],
        "cdpScreenshot": shot, "cdpClickBumps": bump,
        "capturePreview": match prev { Some(Ok(b)) => json!({ "bytes": b.len(), "ms": prev_ms }), Some(Err(e)) => json!({ "error": e }), None => json!({ "error": "no answer within 4 s" }) },
    })
}

fn step_hidden(ctx: &Ctx) -> Value {
    let a = ctx.a;
    on_main_sync(move || pane::show_only(a));
    cdp::navigate(a, &ctx.url("127.0.0.1", "anim.html"));
    sleep(700);
    let mut out = serde_json::Map::new();
    out.insert("visible".into(), measure(a, "visible"));
    on_main_sync(move || pane::set_visible(a, false));
    sleep(300);
    out.insert("controllerHidden".into(), measure(a, "controller-hidden"));
    on_main_sync(move || pane::set_visible(a, true));
    sleep(300);
    on_main_sync(|| pane::cover(true));
    sleep(1500);
    let covered = {
        let main = on_main_sync(pane::main_hwnd);
        let rect = shared().pane_rect.lock().unwrap().unwrap_or_default();
        let sc = main_window().scale_factor().unwrap_or(1.0);
        screen::hex(screen::pixel(main, ((rect.x + 300.0) * sc) as i32, ((rect.y + 300.0) * sc) as i32))
    };
    let mut occ = measure(a, "occluded");
    occ["screenPixelOverPane"] = json!(covered);
    out.insert("occludedByTopmostWindow".into(), occ);
    on_main_sync(|| pane::cover(false));
    sleep(300);
    on_main_sync(|| pane::main_show("minimize"));
    sleep(800);
    let iconic = on_main_sync(pane::main_is_iconic);
    let mut mini = measure(a, "minimized");
    mini["mainWindowIsIconic"] = json!(iconic);
    out.insert("mainWindowMinimized".into(), mini);
    on_main_sync(|| pane::main_show("restore"));
    sleep(800);
    out.insert("visibleAgain".into(), measure(a, "visible-again"));
    // Ways to keep a tab renderable while the user does not see it.
    on_main_sync(|| pane::show_container(false));
    sleep(600);
    out.insert("containerHwndHiddenControllerVisible".into(), measure(a, "container-hidden"));
    on_main_sync(|| pane::show_container(true));
    sleep(300);
    on_main_sync(|| pane::move_container(-20000, 0));
    sleep(600);
    out.insert("containerMovedOffTheWindow".into(), measure(a, "off-window"));
    apply_layout();
    sleep(300);
    // Two visible controllers in one container: a is below b.
    let b = ctx.b;
    on_main_sync(move || pane::set_visible(b, true));
    sleep(600);
    out.insert("belowAnotherVisibleTab".into(), measure(a, "below"));
    on_main_sync(move || pane::set_visible(b, false));
    // Asked while hidden, shown afterwards: does the pending screenshot come back?
    on_main_sync(move || pane::set_visible(a, false));
    sleep(300);
    let pending = std::thread::spawn(move || {
        timed(|| {
            cdp::call_within(a, None, "Page.captureScreenshot", json!({ "format": "png" }), Duration::from_secs(8))
        })
    });
    sleep(2000);
    on_main_sync(move || pane::set_visible(a, true));
    out.insert(
        "screenshotAskedHiddenThenShown".into(),
        pending.join().map(|(r, ms)| json!({ "ok": r.is_ok(), "ms": ms })).unwrap_or(Value::Null),
    );
    sleep(300);
    // Hidden and suspended.
    on_main_sync(move || pane::set_visible(a, false));
    sleep(300);
    let susp: Result<bool, String> = on_main(move |tx| pane::try_suspend(a, tx));
    let is_s = on_main_sync(move || pane::is_suspended(a));
    // A CDP call on a suspended tab, with our own deadline.
    let (probe, probe_ms) = timed(|| {
        cdp::call_within(
            a,
            None,
            "Runtime.evaluate",
            json!({ "expression": "1 + 1", "returnByValue": true }),
            Duration::from_secs(5),
        )
    });
    let ticks = |_: ()| {
        cdp::call_within(
            a,
            None,
            "Runtime.evaluate",
            json!({ "expression": "window.__anim().ticks", "returnByValue": true }),
            Duration::from_secs(5),
        )
        .ok()
        .and_then(|v| v["result"]["value"].as_i64())
    };
    let k0 = ticks(());
    sleep(3000);
    let k1 = ticks(());
    let is_after = on_main_sync(move || pane::is_suspended(a));
    out.insert(
        "suspended".into(),
        json!({ "trySuspend": susp, "isSuspended": is_s, "cdpEvalWhileSuspended": probe.map(|v| v["result"]["value"].clone()), "cdpEvalMs": probe_ms, "timerTicksIn3s": k1.zip(k0).map(|(x, y)| x - y), "isSuspendedAfterCdp": is_after }),
    );
    let _ = on_main_sync(move || pane::resume(a));
    on_main_sync(move || pane::set_visible(a, true));
    sleep(300);
    Value::Object(out)
}

fn wait_ui_report(since: f64, kind: &str, timeout_ms: u64) -> Option<Value> {
    wait_until(Duration::from_millis(timeout_ms), || {
        shared().ui_reports.lock().unwrap().iter().find(|(t, k, _)| *t >= since && k == kind).map(|(_, _, v)| v.clone())
    })
}

fn step_airspace(ctx: &Ctx) -> Value {
    let a = ctx.a;
    let win = main_window();
    let _ = win.set_always_on_top(true);
    on_main_sync(move || pane::show_only(a));
    cdp::navigate(a, &ctx.url("127.0.0.1", "anim.html"));
    apply_layout();
    sleep(900);
    let main = on_main_sync(pane::main_hwnd);
    let scale = win.scale_factor().unwrap_or(1.0);
    let rect = shared().pane_rect.lock().unwrap().unwrap_or_default();
    let pt = |x: f64, y: f64| ((x * scale).round() as i32, (y * scale).round() as i32);
    // Points in CSS px: inside overlay and pane; overlay only (over the sidebar); pane only.
    let overlap = pt(rect.x + 120.0, 180.0);
    let overlay_only = pt(194.0, 180.0);
    let pane_only = pt(rect.x + rect.w - 60.0, rect.y + rect.h - 60.0);
    let sample = |label: &str| -> Value {
        let o = screen::pixel(main, overlap.0, overlap.1);
        let v = screen::pixel(main, overlay_only.0, overlay_only.1);
        let p = screen::pixel(main, pane_only.0, pane_only.1);
        json!({ "label": label,
            "overlapPoint": [screen::hex(o), screen::class(o)],
            "overlayOnlyPoint": [screen::hex(v), screen::class(v)],
            "paneOnlyPoint": [screen::hex(p), screen::class(p)] })
    };
    let mut out = serde_json::Map::new();
    out.insert("points".into(), json!({ "overlap": [overlap.0, overlap.1], "overlayOnly": [overlay_only.0, overlay_only.1], "paneOnly": [pane_only.0, pane_only.1] }));
    out.insert("1-live".into(), sample("live pane, no overlay"));
    let t = shared().ms();
    ui("s8.overlay(true)".into());
    out.insert("overlayReported".into(), json!(wait_ui_report(t, "overlay", 3000)));
    sleep(300);
    out.insert("2-overlay-over-live".into(), sample("overlay drawn by the UI over the live pane"));
    // The freeze-frame: CapturePreview into the UI, then hide the HWND.
    let t_freeze = Instant::now();
    let png: Result<Vec<u8>, String> = on_main(move |tx| pane::capture_preview(a, tx));
    let capture_ms = t_freeze.elapsed().as_millis() as u64;
    let png = match png {
        Ok(b) => b,
        Err(e) => {
            out.insert("capturePreview".into(), json!({ "error": e }));
            let _ = win.set_always_on_top(std::env::var_os("S8_ON_TOP").is_some());
            return Value::Object(out);
        }
    };
    let _ = std::fs::write(shared().out.join("freeze.png"), &png);
    let data = format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(&png));
    let t = shared().ms();
    ui(format!("s8.freeze({})", json!(data)));
    let loaded = wait_ui_report(t, "freeze", 3000);
    on_main_sync(move || {
        pane::set_visible(a, false);
        pane::show_container(false);
    });
    let frozen_ms = t_freeze.elapsed().as_millis() as u64;
    sleep(300);
    out.insert(
        "freeze".into(),
        json!({ "pngBytes": png.len(), "capturePreviewMs": capture_ms, "uiLoaded": loaded, "toFrozenMs": frozen_ms }),
    );
    out.insert("3-overlay-over-frozen".into(), sample("overlay over the frozen image, pane HWND hidden"));
    // Back to live.
    let t_back = Instant::now();
    ui("s8.overlay(false)".into());
    on_main_sync(move || {
        pane::show_container(true);
        pane::set_visible(a, true);
    });
    ui("s8.unfreeze()".into());
    let back_ms = t_back.elapsed().as_millis() as u64;
    sleep(500);
    out.insert("4-live-again".into(), sample("overlay closed, live pane again"));
    out.insert("backToLiveMs".into(), json!(back_ms));
    let _ = win.set_always_on_top(std::env::var_os("S8_ON_TOP").is_some());
    Value::Object(out)
}

/// Row 5.14 (BR-2): a hole in the pane's window (`SetWindowRgn`) with the UI's overlay in it.
fn step_cutouts(ctx: &Ctx) -> Value {
    let a = ctx.a;
    let win = main_window();
    let _ = win.set_always_on_top(true);
    on_main_sync(move || pane::show_only(a));
    cdp::navigate(a, &ctx.url("127.0.0.1", "anim.html"));
    apply_layout();
    sleep(900);
    let main = on_main_sync(pane::main_hwnd);
    let scale = win.scale_factor().unwrap_or(1.0);
    let rect = shared().pane_rect.lock().unwrap().unwrap_or_default();
    let px = |v: f64| (v * scale).round() as i32;
    let (px0, py0) = (px(rect.x), px(rect.y));
    // The hole in CSS px of the window, off the page's own text; outward to whole pixels.
    let (hx, hy, hw, hh, r) = (rect.x + 300.5, rect.y + 60.25, 330.0, 185.0, 12.0);
    let (x0, y0) = ((hx * scale).floor() as i32, (hy * scale).floor() as i32);
    let (x1, y1) = (((hx + hw) * scale).ceil() as i32, ((hy + hh) * scale).ceil() as i32);
    let hole = (x0 - px0, y0 - py0, x1 - x0, y1 - y0, px(r));
    let (w, h) = (px(rect.w), px(rect.h));
    let mid = ((x0 + x1) / 2, (y0 + y1) / 2);
    let inside = [(x0 + 3, mid.1), (x1 - 4, mid.1), (mid.0, y0 + 3), (mid.0, y1 - 4), mid];
    let outside = [(x0 - 3, mid.1), (x1 + 3, mid.1), (mid.0, y0 - 3), (mid.0, y1 + 3)];
    let corners = [(x0 + 1, y0 + 1), (x1 - 2, y0 + 1), (x0 + 1, y1 - 2), (x1 - 2, y1 - 2)];
    let of = |points: &[(i32, i32)]| -> Vec<Value> {
        points
            .iter()
            .map(|p| {
                let c = screen::pixel(main, p.0, p.1);
                let pane = on_main_sync({
                    let p = *p;
                    move || pane::pane_at(p.0, p.1)
                });
                json!([screen::hex(c), screen::class(c), if pane { "pane" } else { "below" }])
            })
            .collect()
    };
    let open = |on: bool| {
        let t = shared().ms();
        let r = if on { json!({ "x": hx, "y": hy, "w": hw, "h": hh }) } else { Value::Null };
        ui(format!("s8.overlayAt({r})"));
        wait_ui_report(t, "overlayAt", 3000)
    };
    let raf = || cdp::eval(a, "window.__anim().raf").ok().and_then(|v| v.as_i64()).unwrap_or(0);
    let rate = || {
        let (n, t) = (raf(), Instant::now());
        sleep(2000);
        ((raf() - n) as f64 / t.elapsed().as_secs_f64()).round()
    };
    let mut out = serde_json::Map::new();
    out.insert("scale".into(), json!(scale));
    out.insert("holePhysical".into(), json!([hole.0, hole.1, hole.2, hole.3, hole.4]));
    out.insert("1-live".into(), json!({ "inside": of(&inside), "outside": of(&outside), "rafPerSec": rate() }));
    let reported = open(true);
    sleep(300);
    out.insert("2-overlay-without-a-hole".into(), json!({ "inside": of(&inside), "overlay": reported }));
    let t = Instant::now();
    let set = on_main_sync(move || pane::set_holes(w, h, &[hole]));
    let set_ms = t.elapsed().as_secs_f64() * 1000.0;
    sleep(120);
    let soon = of(&inside);
    sleep(400);
    out.insert(
        "3-hole".into(),
        json!({ "set": set, "setMs": set_ms, "insideAfter120ms": soon, "inside": of(&inside), "outside": of(&outside), "corners": of(&corners), "rafPerSec": rate() }),
    );
    // A resize keeps the region in the window's own coordinates; a new one follows the size.
    let smaller = (w - 200, h - 120);
    on_main_sync(move || pane::layout(px0, py0, smaller.0, smaller.1));
    sleep(400);
    let kept = json!({ "inside": of(&inside), "outside": of(&outside) });
    let again = on_main_sync(move || pane::set_holes(smaller.0, smaller.1, &[hole]));
    sleep(400);
    let right_of_pane = [(px0 + smaller.0 + 40, mid.1)];
    out.insert(
        "4-resized".into(),
        json!({ "regionKept": kept, "setAgain": again, "inside": of(&inside), "outside": of(&outside), "outsideThePane": of(&right_of_pane) }),
    );
    on_main_sync(move || pane::layout(px0, py0, w, h));
    on_main_sync(move || pane::set_holes(w, h, &[]));
    open(false);
    sleep(400);
    out.insert("5-closed".into(), json!({ "inside": of(&inside), "outside": of(&outside) }));
    // Twenty times open and closed: does a point of the page that is in no hole ever change?
    let stop = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
    let sampler = {
        let stop = stop.clone();
        let points = [outside[1], (px0 + w - 60, py0 + h - 60)];
        std::thread::spawn(move || {
            let (mut all, mut other) = (0u32, Vec::new());
            while !stop.load(std::sync::atomic::Ordering::SeqCst) {
                for p in points {
                    let c = screen::pixel(main, p.0, p.1);
                    all += 1;
                    if screen::class(c) != "pane-green" {
                        other.push(screen::hex(c));
                    }
                }
            }
            (all, other)
        })
    };
    let (mut opened, mut closed, mut frames) = (0, 0, Vec::new());
    for _ in 0..20 {
        open(true);
        let n = raf();
        on_main_sync(move || pane::set_holes(w, h, &[hole]));
        sleep(150);
        let shown = screen::class(screen::pixel(main, mid.0, mid.1)) == "overlay-magenta";
        opened += i32::from(shown && !on_main_sync(move || pane::pane_at(mid.0, mid.1)));
        on_main_sync(move || pane::set_holes(w, h, &[]));
        open(false);
        sleep(150);
        let live = screen::class(screen::pixel(main, mid.0, mid.1)) == "pane-green";
        closed += i32::from(live && on_main_sync(move || pane::pane_at(mid.0, mid.1)));
        frames.push(raf() - n);
    }
    stop.store(true, std::sync::atomic::Ordering::SeqCst);
    let (samples, other) = sampler.join().unwrap_or_default();
    out.insert(
        "6-twenty-cycles".into(),
        json!({ "openedShowedTheOverlay": opened, "closedShowedThePage": closed, "pageSamples": samples, "pageSamplesNotGreen": other.len(), "colours": other.iter().take(8).collect::<Vec<_>>(), "rafPerCycle": frames }),
    );
    let _ = win.set_always_on_top(std::env::var_os("S8_ON_TOP").is_some());
    Value::Object(out)
}

fn key(a: u32, label: &str, modifiers: i64, key: &str, code: &str, vk: i64, text: Option<&str>) -> Value {
    let m = ev_mark();
    let k0 = cdp::eval(a, "window.__keys.length").ok().and_then(|v| v.as_i64()).unwrap_or(0);
    let down_type = if text.is_some() { "keyDown" } else { "rawKeyDown" };
    let mut down =
        json!({ "type": down_type, "modifiers": modifiers, "key": key, "code": code, "windowsVirtualKeyCode": vk });
    if let Some(t) = text {
        down["text"] = json!(t);
    }
    let r1 = cdp::call(a, "Input.dispatchKeyEvent", down);
    let r2 = cdp::call(
        a,
        "Input.dispatchKeyEvent",
        json!({ "type": "keyUp", "modifiers": modifiers, "key": key, "code": code, "windowsVirtualKeyCode": vk }),
    );
    sleep(200);
    let page = cdp::eval(a, &format!("window.__keys.slice({k0})")).unwrap_or(Value::Null);
    json!({
        "chord": label,
        "dispatch": [r1.is_ok(), r2.is_ok()],
        "acceleratorKeyPressed": pane_events_since(m, Some(a), "acceleratorKeyPressed").iter().map(|e| e["detail"].clone()).collect::<Vec<_>>(),
        "pageKeydowns": page,
        "moveFocusRequested": pane_events_since(m, Some(a), "moveFocusRequested").iter().map(|e| e["detail"].clone()).collect::<Vec<_>>(),
    })
}

fn step_focus(ctx: &Ctx) -> Value {
    let a = ctx.a;
    on_main_sync(move || pane::show_only(a));
    cdp::navigate(a, &ctx.url("127.0.0.1", "focus.html"));
    sleep(400);
    *pane::HANDLED_KEYS.lock().unwrap() = vec![0x4C, 0x54, 0x42];
    let mut out = serde_json::Map::new();
    let m = ev_mark();
    let mf = on_main_sync(move || pane::move_focus(a));
    sleep(300);
    out.insert(
        "programmaticFocus".into(),
        json!({ "moveFocus": mf, "gotFocus": pane_events_since(m, Some(a), "gotFocus").len(), "documentHasFocus": cdp::eval(a, "document.hasFocus()").ok() }),
    );
    let focus_a = || {
        if let Ok(n) = cdp::find_ax(a, None, "textbox", "first") {
            let _ = cdp::call(a, "DOM.focus", json!({ "backendNodeId": n }));
        }
    };
    focus_a();
    let mut cdp_keys = Vec::new();
    cdp_keys.push(key(a, "Ctrl+L (handled)", 2, "l", "KeyL", 76, None));
    cdp_keys.push(key(a, "Ctrl+Shift+B (handled)", 10, "B", "KeyB", 66, None));
    cdp_keys.push(key(a, "Ctrl+F (not handled)", 2, "f", "KeyF", 70, None));
    cdp_keys.push(key(a, "F5 (not handled)", 0, "F5", "F5", 116, None));
    cdp_keys.push(key(a, "a (character)", 0, "a", "KeyA", 65, Some("a")));
    if let Ok(n) = cdp::find_ax(a, None, "textbox", "last") {
        let _ = cdp::call(a, "DOM.focus", json!({ "backendNodeId": n }));
    }
    cdp_keys.push(key(a, "Tab from the last field", 0, "Tab", "Tab", 9, None));
    out.insert("cdpKeys".into(), json!(cdp_keys));
    *pane::HANDLED_KEYS.lock().unwrap() = vec![0x75];
    out.insert("postedKeys".into(), posted_keys(a));
    *pane::HANDLED_KEYS.lock().unwrap() = vec![];
    Value::Object(out)
}

/// Keys posted to the pane's own browser window (`PostMessage`), so none can land in another
/// app. Modifier state is the real keyboard's, so only keys without modifiers are sent.
fn posted_keys(a: u32) -> Value {
    let _ = on_main_sync(move || pane::move_focus(a));
    sleep(200);
    let mut rows = Vec::new();
    for (label, vk) in [("F6", 0x75u32), ("Escape", 0x1B), ("F9", 0x78)] {
        let m = ev_mark();
        let k0 = cdp::eval(a, "window.__keys.length").ok().and_then(|v| v.as_i64()).unwrap_or(0);
        let target = on_main_sync(move || pane::post_key(vk));
        sleep(300);
        rows.push(json!({
            "key": label, "postedTo": target,
            "acceleratorKeyPressed": pane_events_since(m, Some(a), "acceleratorKeyPressed").iter().map(|e| e["detail"].clone()).collect::<Vec<_>>(),
            "pageKeydowns": cdp::eval(a, &format!("window.__keys.slice({k0})")).unwrap_or(Value::Null),
        }));
    }
    json!(rows)
}

fn step_memory(ctx: &Ctx) -> Value {
    let (a, b, p) = (ctx.a, ctx.b, ctx.p);
    let mut rows = vec![snap("tab a on anim.html, b and clean idle", ctx)];
    cdp::navigate(b, &ctx.url("127.0.0.1", "ax.html"));
    cdp::navigate(p, &ctx.url("127.0.0.1", "ax.html"));
    sleep(1500);
    rows.push(snap("+ b (acct-b) and clean (InPrivate) on ax.html", ctx));
    let a2 = new_tab("acct-a", false, false);
    if let Ok(t) = a2 {
        cdp::navigate(t, &ctx.url("localhost", "ax.html"));
    }
    sleep(1500);
    rows.push(snap("+ a2: acct-a, second tab, another site (localhost)", ctx));
    let c = new_tab("acct-c", false, false);
    if let Ok(t) = c {
        cdp::navigate(t, &ctx.url("127.0.0.1", "ax.html"));
    }
    sleep(1500);
    rows.push(snap("+ c: a new identity (acct-c) on ax.html", ctx));
    let mut suspended = Vec::new();
    for t in [Some(b), Some(p), a2.clone().ok(), c.clone().ok()].into_iter().flatten() {
        let low = on_main_sync(move || pane::set_memory_target_low(t, true));
        let s: Result<bool, String> = on_main(move |tx| pane::try_suspend(t, tx));
        suspended.push(json!({ "tab": t, "lowTarget": low, "trySuspend": s }));
    }
    sleep(2500);
    rows.push(snap("hidden tabs (b, clean, a2, c) suspended with a low memory target", ctx));
    for t in [a2.ok(), c.ok()].into_iter().flatten() {
        on_main_sync(move || pane::close_tab(t));
    }
    for t in [b, p] {
        let _ = on_main_sync(move || pane::resume(t));
        let _ = on_main_sync(move || pane::set_memory_target_low(t, false));
    }
    sleep(2000);
    rows.push(snap("a2 and c closed, b and clean resumed", ctx));
    let _ = a;
    json!({ "snapshots": rows, "suspend": suspended })
}

fn step_disk(ctx: &Ctx) -> Value {
    let m = ev_mark();
    on_main_sync(pane::close_all_tabs);
    let exited = wait_until(Duration::from_secs(20), || {
        pane_events_since(m, None, "browserProcessExited").into_iter().find(|e| e["detail"]["env"].is_null())
    });
    on_main_sync(pane::drop_env);
    sleep(500);
    let ebw = ctx.pane_udf.join("EBWebView");
    let mut out = serde_json::Map::new();
    out.insert("browserExited".into(), json!(exited.map(|e| e["detail"].clone())));
    let folders: Vec<String> = std::fs::read_dir(&ebw)
        .map(|rd| {
            rd.flatten().filter(|e| e.path().is_dir()).map(|e| e.file_name().to_string_lossy().into_owned()).collect()
        })
        .unwrap_or_default();
    out.insert("ebwebviewFolders".into(), json!(folders));
    out.insert("browserArgs".into(), json!(pane_args()));
    // Local State: which keys protect the cookie store?
    let ls = std::fs::read_to_string(ebw.join("Local State")).ok().and_then(|t| serde_json::from_str::<Value>(&t).ok());
    let os_crypt = ls.as_ref().map(|v| v["os_crypt"].clone()).unwrap_or(Value::Null);
    let keys: Vec<String> = os_crypt.as_object().map(|o| o.keys().cloned().collect()).unwrap_or_default();
    let enc = os_crypt["encrypted_key"].as_str().and_then(|s| base64::engine::general_purpose::STANDARD.decode(s).ok());
    let prefix = enc.as_ref().map(|b| String::from_utf8_lossy(&b[..b.len().min(5)]).into_owned());
    // Same-user DPAPI: does CryptUnprotectData open our own pane's key? Only the length is kept.
    let unwrap = enc.as_ref().filter(|b| b.starts_with(b"DPAPI")).map(|b| dpapi_unwrap_len(&b[5..]));
    out.insert(
        "localState".into(),
        json!({
            "osCryptKeys": keys,
            "appBoundEncryptedKey": os_crypt.get("app_bound_encrypted_key").is_some(),
            "encryptedKeyPrefix": prefix,
            "dpapiUnwrapBySameUser": unwrap,
        }),
    );
    // Cookie databases (copies; python's sqlite3 reads names, hosts and the value prefix only).
    let mut dbs = Vec::new();
    for f in walk(&ebw) {
        if f.file_name().is_some_and(|n| n == "Cookies") {
            let copy = shared().out.join(format!("cookies-copy-{}.db", dbs.len()));
            let _ = std::fs::copy(&f, &copy);
            let script = PathBuf::from(concat!(env!("CARGO_MANIFEST_DIR"), "/scripts/inspect_cookies.py"));
            let r = std::process::Command::new("python").arg("-I").arg(&script).arg(&copy).output();
            let _ = std::fs::remove_file(&copy);
            let rows = r
                .map(|o| {
                    serde_json::from_slice::<Value>(&o.stdout)
                        .unwrap_or_else(|_| json!({ "stderr": String::from_utf8_lossy(&o.stderr) }))
                })
                .unwrap_or_else(|e| json!({ "error": e.to_string() }));
            let rel = f.strip_prefix(&ctx.pane_udf).map(|p| p.display().to_string()).unwrap_or_default();
            dbs.push(json!({ "file": rel, "rows": rows }));
        }
    }
    out.insert("cookieDatabases".into(), json!(dbs));
    // The InPrivate marker must be nowhere on disk; the acct-a marker must be somewhere.
    let mut hits_inpriv = Vec::new();
    let mut hits_a = 0;
    for f in walk(&ctx.pane_udf) {
        if let Ok(bytes) = std::fs::read(&f) {
            if contains(&bytes, b"inpriv_probe") {
                hits_inpriv.push(f.strip_prefix(&ctx.pane_udf).map(|p| p.display().to_string()).unwrap_or_default());
            }
            if contains(&bytes, b"disk_probe_a") {
                hits_a += 1;
            }
        }
    }
    out.insert("inPrivateMarkerFiles".into(), json!(hits_inpriv));
    out.insert("acctAMarkerFiles".into(), json!(hits_a));
    let clean = ebw.join("WV2Profile_clean");
    let files = walk(&clean);
    let visited = files.iter().filter(|f| std::fs::read(f).is_ok_and(|b| contains(&b, b"ax.html"))).count();
    let visited_b = walk(&ebw.join("WV2Profile_acct-b"))
        .iter()
        .filter(|f| std::fs::read(f).is_ok_and(|b| contains(&b, b"ax.html")))
        .count();
    out.insert("inPrivateFolder".into(), json!({ "exists": clean.is_dir(), "files": files.len(), "bytes": files.iter().filter_map(|f| std::fs::metadata(f).ok()).map(|m| m.len()).sum::<u64>(), "filesNamingAVisitedPage": visited, "sameForNormalProfileB": visited_b }));
    Value::Object(out)
}

fn contains(h: &[u8], n: &[u8]) -> bool {
    h.windows(n.len()).any(|w| w == n)
}

fn walk(root: &Path) -> Vec<PathBuf> {
    let mut out = Vec::new();
    let mut stack = vec![root.to_path_buf()];
    while let Some(d) = stack.pop() {
        if let Ok(rd) = std::fs::read_dir(&d) {
            for e in rd.flatten() {
                let p = e.path();
                match e.file_type() {
                    Ok(t) if t.is_dir() => stack.push(p),
                    Ok(t) if t.is_file() => out.push(p),
                    _ => {}
                }
            }
        }
    }
    out
}

fn dpapi_unwrap_len(blob: &[u8]) -> Value {
    use windows::Win32::Foundation::{HLOCAL, LocalFree};
    use windows::Win32::Security::Cryptography::{CRYPT_INTEGER_BLOB, CryptUnprotectData};
    unsafe {
        let input = CRYPT_INTEGER_BLOB { cbData: blob.len() as u32, pbData: blob.as_ptr() as *mut u8 };
        let mut output = CRYPT_INTEGER_BLOB::default();
        match CryptUnprotectData(&input, None, None, None, None, 0, &mut output) {
            Ok(()) => {
                let len = output.cbData;
                // Zero the key before freeing it; nothing of it is kept.
                std::ptr::write_bytes(output.pbData, 0, len as usize);
                let _ = LocalFree(Some(HLOCAL(output.pbData.cast())));
                json!({ "ok": true, "keyBytes": len })
            }
            Err(e) => json!({ "ok": false, "error": e.to_string() }),
        }
    }
}
