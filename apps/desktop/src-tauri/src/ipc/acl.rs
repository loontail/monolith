//! The app ACL.
//!
//! Tauri 2.12.7 checks an app command against the capabilities only when the app has an ACL
//! manifest or the request comes from a remote origin (`Webview::on_message`). Without a
//! manifest, any webview showing a local page (the app origin, a page relative to `devUrl`,
//! a Tauri-registered custom protocol) could call every app command. So:
//!
//! - build.rs declares every command of `ipc/acl_commands.rs` in the app manifest
//!   (`tauri_build::AppManifest::commands`) and groups their `allow-<command>` permissions in
//!   a generated `app-commands` set;
//! - capabilities/default.json grants that set and the core permissions by webview label to
//!   `main` (not by window label, which would include a child webview in the main window),
//!   for local pages only (no `remote` URLs).
//!
//! What stays open: a frame inside the main webview carries the label `main`, and a frame
//! served by a Tauri-registered protocol counts as local, so it passes this ACL.
//! Viewer frames must come from a host Tauri does not register, which
//! Tauri classifies as remote; the last test pins that behaviour.
//!
//! The tests build the app with its real config and capabilities on Tauri's mock runtime and
//! send IPC as a page would. The invoke handler answers every command with "ran", so an
//! answer means the request passed the ACL and nothing real runs.

use serde_json::{Value, json};
use tauri::ipc::{CallbackFn, InvokeBody, Origin};
use tauri::test::{INVOKE_KEY, MockRuntime, get_ipc_response, mock_builder};
use tauri::webview::InvokeRequest;
use tauri::{App, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

include!("acl_commands.rs");

/// The app origin: `http://tauri.localhost` on Windows, `tauri://localhost` elsewhere.
const APP_ORIGIN: &str = if cfg!(windows) { "http://tauri.localhost/" } else { "tauri://localhost/" };

/// Core plugin commands the main webview uses (window controls, events, app info).
const CORE_COMMANDS: [&str; 4] =
    ["plugin:window|minimize", "plugin:window|start_dragging", "plugin:event|listen", "plugin:app|version"];

/// The commands the generated bindings call, in their order (`TAURI_INVOKE("<name>"`).
fn bound_commands() -> Vec<String> {
    let text = super::bindings::render(&super::specta_builder()).unwrap();
    text.split("TAURI_INVOKE(\"").skip(1).map(|rest| rest.split('"').next().unwrap().to_owned()).collect()
}

fn app() -> App<MockRuntime> {
    mock_builder()
        .invoke_handler(|invoke| {
            invoke.resolver.resolve("ran");
            true
        })
        .build(crate::context())
        .unwrap()
}

fn webview(app: &App<MockRuntime>, label: &str) -> WebviewWindow<MockRuntime> {
    WebviewWindowBuilder::new(app, label, WebviewUrl::default()).build().unwrap()
}

/// Sends `cmd` with the valid invoke key, as a page at `url` in `webview` would.
fn invoke(webview: &WebviewWindow<MockRuntime>, cmd: &str, url: &str) -> Result<Value, Value> {
    let request = InvokeRequest {
        cmd: cmd.to_owned(),
        callback: CallbackFn(0),
        error: CallbackFn(1),
        url: url.parse().unwrap(),
        body: InvokeBody::default(),
        headers: Default::default(),
        invoke_key: INVOKE_KEY.to_owned(),
    };
    get_ipc_response(webview, request).map(|body| body.deserialize::<Value>().unwrap())
}

#[track_caller]
fn assert_refused(response: Result<Value, Value>, what: &str) {
    match response {
        Err(Value::String(message)) if message.contains("not allowed") => {}
        other => panic!("{what}: expected an ACL refusal, got {other:?}"),
    }
}

#[test]
fn the_acl_list_is_the_command_list() {
    let bound = bound_commands();
    let listed: Vec<String> = APP_COMMANDS.iter().map(|c| (*c).to_owned()).collect();
    let missing: Vec<&String> = bound.iter().filter(|c| !listed.contains(c)).collect();
    let extra: Vec<&String> = listed.iter().filter(|c| !bound.contains(c)).collect();
    assert!(
        missing.is_empty() && extra.is_empty(),
        "src/ipc/acl_commands.rs differs from collect_commands!: add {missing:?}, remove {extra:?}"
    );
    assert_eq!(listed, bound, "keep src/ipc/acl_commands.rs in the order of collect_commands!");
}

#[test]
fn the_main_webview_reaches_every_app_command() {
    let app = app();
    let main = webview(&app, "main");
    for cmd in APP_COMMANDS {
        assert_eq!(invoke(&main, cmd, APP_ORIGIN), Ok(json!("ran")), "{cmd}");
    }
    assert_eq!(invoke(&main, "plugin:app|version", APP_ORIGIN), Ok(json!(crate::VERSION)));
}

/// The tray and its menu are the core's own (tray.rs): the `tray-icon` feature registers their
/// plugins, and the capability grants neither, so no page can make, read or change one.
#[test]
fn the_page_reaches_no_tray_and_no_menu_command() {
    let app = app();
    let main = webview(&app, "main");
    for cmd in [
        "plugin:tray|new",
        "plugin:tray|get_by_id",
        "plugin:tray|remove_by_id",
        "plugin:tray|set_icon",
        "plugin:tray|set_menu",
        "plugin:tray|set_tooltip",
        "plugin:tray|set_visible",
        "plugin:menu|new",
        "plugin:menu|create_default",
        "plugin:menu|popup",
        "plugin:menu|set_as_app_menu",
        "plugin:menu|set_as_window_menu",
    ] {
        assert_refused(invoke(&main, cmd, APP_ORIGIN), cmd);
    }
}

/// The updater's own commands (check, download, install) are in no capability: the page reaches
/// the update only through the app's commands (updates.rs), which install on a click and quit
/// through the quit flow.
#[test]
fn the_page_reaches_no_updater_command() {
    let app = mock_builder()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .invoke_handler(|invoke| {
            invoke.resolver.resolve("ran");
            true
        })
        .build(crate::context())
        .unwrap();
    let main = webview(&app, "main");
    for cmd in [
        "plugin:updater|check",
        "plugin:updater|download",
        "plugin:updater|install",
        "plugin:updater|download_and_install",
    ] {
        assert_refused(invoke(&main, cmd, APP_ORIGIN), cmd);
    }
    assert_eq!(invoke(&main, "app_update_install", APP_ORIGIN), Ok(json!("ran")));
}

#[test]
fn a_second_webview_with_a_local_page_reaches_no_command() {
    let app = app();
    let _main = webview(&app, "main");
    let browser = webview(&app, "browser");
    let dev_url = app.config().build.dev_url.clone().expect("tauri.conf.json has a devUrl");
    for url in [APP_ORIGIN, dev_url.as_str()] {
        for cmd in APP_COMMANDS.iter().chain(&CORE_COMMANDS) {
            assert_refused(invoke(&browser, cmd, url), &format!("{cmd} from {url}"));
        }
    }
}

#[test]
fn the_manifest_refuses_a_command_it_does_not_list() {
    // Without an app manifest this request would reach the invoke handler.
    let app = app();
    let main = webview(&app, "main");
    assert_refused(invoke(&main, "not_a_monolith_command", APP_ORIGIN), "an unlisted command");
}

#[test]
fn a_child_webview_in_the_main_window_gets_nothing() {
    // `Window::add_child` needs Tauri's `unstable` feature (only behind `browser-pane`),
    // so this asks the authority `on_message` consults, for the labels such a webview would have.
    let mut context = crate::context::<MockRuntime>();
    let authority = context.runtime_authority_mut();
    for cmd in APP_COMMANDS.iter().chain(&CORE_COMMANDS) {
        assert!(authority.resolve_access(cmd, "main", "main", &Origin::Local).is_some(), "{cmd} from main");
        assert!(authority.resolve_access(cmd, "main", "browser", &Origin::Local).is_none(), "{cmd} from a child");
    }
}

/// The app as production builds it: its real config and capabilities, and the custom
/// protocols `crate::protocols` registers (`monolith-fs`).
fn app_with_protocols() -> (App<MockRuntime>, tempfile::TempDir) {
    let tmp = tempfile::tempdir().unwrap();
    let spec = monolith_workspace::DenyRulesSpec {
        data_root: tmp.path().join("home"),
        data_root_allowed: vec![],
        denied_trees: vec![],
        view_only_trees: vec![],
        config_dirs: vec![],
        user_home: None,
        names_anywhere: vec![],
        config_entry_protected: std::sync::Arc::new(|_: &std::path::Path| false),
    };
    let workspace = std::sync::Arc::new(monolith_workspace::Workspace::new(&spec));
    let app = crate::protocols(mock_builder(), workspace)
        .invoke_handler(|invoke| {
            invoke.resolver.resolve("ran");
            true
        })
        .build(crate::context())
        .unwrap();
    (app, tmp)
}

#[test]
fn viewer_frames_get_nothing_even_with_the_invoke_key() {
    // A viewer frame carries the label `main` and, on Windows, the
    // invoke key. Its pages come from the view origin (`http://monolith-view.localhost`,
    // `monolith-view://localhost` on macOS), which no Tauri protocol serves, so its IPC is remote
    // and refused for every app and core command, with the real key. The control: a host Tauri
    // does serve (`monolith-fs`) is local and would pass, so registering the view host as a Tauri
    // protocol fails this test. Rerun on every Tauri upgrade; the live probe
    // (scripts/frame-probe.mjs) checks the same in WebView2.
    let (app, _tmp) = app_with_protocols();
    let main = webview(&app, "main");
    let view = crate::viewproto::ORIGIN;
    for page in ["/pdf/index.html", "/html/index.html", "/pdf/pdfjs/pdf.worker.min.mjs"] {
        let url = format!("{view}{page}");
        for cmd in APP_COMMANDS.iter().chain(&CORE_COMMANDS) {
            assert_refused(invoke(&main, cmd, &url), &format!("{cmd} from {url}"));
        }
    }
    for url in ["https://monolith-view.localhost/pdf/index.html", "http://monolith-view.localhost:8080/"] {
        assert_refused(invoke(&main, "app_info", url), url);
    }
    assert_eq!(
        invoke(&main, "app_info", &format!("{}/r/x/page.html", monolith_workspace::FS_ORIGIN)),
        Ok(json!("ran")),
        "control: a host Tauri serves is a local origin (why no document from it may run script, T18)"
    );
}

#[test]
fn pages_from_hosts_tauri_does_not_serve_get_nothing_even_in_main() {
    // Viewer frames rely on this: a host Tauri does not register is
    // remote, and no capability lists remote URLs. Re-run on every Tauri upgrade.
    let app = app();
    let main = webview(&app, "main");
    for url in ["http://monolith-view.localhost/index.html", "http://127.0.0.1:9/", "https://example.com/"] {
        for cmd in APP_COMMANDS.iter().chain(&CORE_COMMANDS) {
            assert_refused(invoke(&main, cmd, url), &format!("{cmd} from {url}"));
        }
    }
}
