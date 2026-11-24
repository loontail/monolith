//! `browser-pane.exe --probe-udf <folder>`: another process of the same user tries to open
//! a WebView2 environment, and a webview in it, on the pane's data folder while the pane
//! holds it with `ExclusiveUserDataFolderAccess`. Prints one JSON line and exits.

use std::sync::mpsc;

use serde_json::json;
use webview2_com::Microsoft::Web::WebView2::Win32::*;
use webview2_com::*;
use windows::Win32::System::Com::{COINIT_APARTMENTTHREADED, CoInitializeEx};
use windows::Win32::UI::HiDpi::{DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2, SetProcessDpiAwarenessContext};
use windows::Win32::UI::WindowsAndMessaging::{CreateWindowExW, WINDOW_EX_STYLE, WS_POPUP};
use windows::core::{HSTRING, PCWSTR, w};

pub fn run(folder: &str, args: &str) {
    let out = (|| -> serde_json::Value {
        unsafe {
            // The same DPI awareness as the Tauri process: WebView2 compares it too.
            let _ = SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
            let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
        }
        let (tx, rx) = mpsc::channel();
        let options = CoreWebView2EnvironmentOptions::default();
        unsafe {
            options.set_additional_browser_arguments(args.to_string());
            options.set_language("en-US".into());
            options.set_is_custom_crash_reporting_enabled(true);
        }
        let options: ICoreWebView2EnvironmentOptions = options.into();
        let handler = CreateCoreWebView2EnvironmentCompletedHandler::create(Box::new(move |hr, env| {
            let _ = tx.send(hr.map(|_| env).map_err(|e| format!("{e}")));
            Ok(())
        }));
        let r = unsafe {
            CreateCoreWebView2EnvironmentWithOptions(PCWSTR::null(), &HSTRING::from(folder), &options, &handler)
        };
        if let Err(e) = r {
            return json!({ "environment": format!("refused at the call: {e}") });
        }
        let env = match wait_with_pump(rx) {
            Ok(Ok(Some(env))) => env,
            Ok(Ok(None)) => return json!({ "environment": "no environment" }),
            Ok(Err(e)) => return json!({ "environment": format!("refused: {e}") }),
            Err(e) => return json!({ "environment": format!("wait: {e}") }),
        };
        // The environment object can exist; a webview needs the browser process.
        let parent = unsafe {
            CreateWindowExW(WINDOW_EX_STYLE(0), w!("STATIC"), w!(""), WS_POPUP, 0, 0, 100, 100, None, None, None, None)
        };
        let Ok(parent) = parent else { return json!({ "environment": "created", "controller": "no window" }) };
        let (tx, rx) = mpsc::channel();
        let h = CreateCoreWebView2ControllerCompletedHandler::create(Box::new(move |hr, c| {
            let _ = tx.send(hr.map(|_| c.is_some()).map_err(|e| format!("{e}")));
            Ok(())
        }));
        if let Err(e) = unsafe { env.CreateCoreWebView2Controller(parent, &h) } {
            return json!({ "environment": "created", "controller": format!("refused at the call: {e}") });
        }
        match wait_with_pump(rx) {
            Ok(Ok(true)) => json!({ "environment": "created", "controller": "created" }),
            Ok(Ok(false)) => json!({ "environment": "created", "controller": "none" }),
            Ok(Err(e)) => json!({ "environment": "created", "controller": format!("refused: {e}") }),
            Err(e) => json!({ "environment": "created", "controller": format!("wait: {e}") }),
        }
    })();
    println!("{out}");
}
