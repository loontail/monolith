//! Runner-side CDP helpers: every call goes through `ICoreWebView2::CallDevToolsProtocolMethod`
//! (or `…ForSession` for flattened child targets) on the main thread. No TCP port exists.

use std::time::{Duration, Instant};

use serde_json::{Value, json};

use crate::pane::{self, on_main_sync, on_main_within};
use crate::shared;

pub fn call(tab: u32, method: &str, params: Value) -> Result<Value, String> {
    call_in(tab, None, method, params)
}

pub fn call_in(tab: u32, session: Option<&str>, method: &str, params: Value) -> Result<Value, String> {
    call_within(tab, session, method, params, Duration::from_secs(20))
}

/// A CDP call that gives up after `dur` (the answer may still arrive later and is dropped).
pub fn call_within(
    tab: u32,
    session: Option<&str>,
    method: &str,
    params: Value,
    dur: Duration,
) -> Result<Value, String> {
    let (m, p, s) = (method.to_string(), params.to_string(), session.map(str::to_owned));
    let raw: Result<String, String> = on_main_within(dur, move |tx| pane::cdp_call(tab, s, m, p, tx))
        .unwrap_or_else(|| Err(format!("no answer within {} ms", dur.as_millis())));
    let raw = raw.map_err(|e| format!("{method}: {e}"))?;
    serde_json::from_str(&raw).map_err(|e| format!("{method}: bad JSON {e}"))
}

pub fn subscribe(tab: u32, names: &[&str]) -> Result<(), String> {
    let names: Vec<String> = names.iter().map(|s| s.to_string()).collect();
    on_main_sync(move || {
        for n in names {
            pane::cdp_subscribe(tab, n)?;
        }
        Ok(())
    })
}

/// Index into the CDP event log, for "events since".
pub fn mark() -> usize {
    shared().cdp_events.lock().unwrap().len()
}

pub fn events_since(mark: usize, tab: u32, method: &str) -> Vec<Value> {
    shared().cdp_events.lock().unwrap()[mark..]
        .iter()
        .filter(|e| e["tab"] == tab && e["method"] == method)
        .cloned()
        .collect()
}

pub fn ev_mark() -> usize {
    shared().events.lock().unwrap().len()
}

pub fn pane_events_since(mark: usize, tab: Option<u32>, kind: &str) -> Vec<Value> {
    shared().events.lock().unwrap()[mark..]
        .iter()
        .filter(|e| e["kind"] == kind && tab.is_none_or(|t| e["tab"] == t))
        .cloned()
        .collect()
}

pub fn wait_until<T>(timeout: Duration, mut f: impl FnMut() -> Option<T>) -> Option<T> {
    let t0 = Instant::now();
    loop {
        if let Some(v) = f() {
            return Some(v);
        }
        if t0.elapsed() > timeout {
            return None;
        }
        std::thread::sleep(Duration::from_millis(25));
    }
}

/// `Page.navigate` and wait for the WebView2 NavigationCompleted that follows.
pub fn navigate(tab: u32, url: &str) -> Value {
    let m = ev_mark();
    let t0 = Instant::now();
    let r = call(tab, "Page.navigate", json!({ "url": url }));
    let done = wait_until(Duration::from_secs(20), || pane_events_since(m, Some(tab), "navigationCompleted").pop());
    json!({
        "url": url,
        "ms": t0.elapsed().as_millis() as u64,
        "pageNavigate": r.unwrap_or_else(|e| json!({ "error": e })),
        "completed": done.map(|d| d["detail"].clone()),
    })
}

/// `Runtime.evaluate` in the main world, by value (test verification on our own pages).
pub fn eval(tab: u32, expr: &str) -> Result<Value, String> {
    let r = call(tab, "Runtime.evaluate", json!({ "expression": expr, "returnByValue": true, "awaitPromise": true }))?;
    if let Some(ex) = r.get("exceptionDetails") {
        return Err(format!("exception: {}", ex["text"]));
    }
    Ok(r["result"]["value"].clone())
}

pub fn eval_in(tab: u32, session: &str, expr: &str) -> Result<Value, String> {
    let r = call_in(
        tab,
        Some(session),
        "Runtime.evaluate",
        json!({ "expression": expr, "returnByValue": true, "awaitPromise": true }),
    )?;
    Ok(r["result"]["value"].clone())
}

/// Centre of a node's first content quad, in CSS px of the viewport.
pub fn node_center(tab: u32, backend: i64) -> Result<(f64, f64), String> {
    let _ = call(tab, "DOM.scrollIntoViewIfNeeded", json!({ "backendNodeId": backend }));
    let q = call(tab, "DOM.getContentQuads", json!({ "backendNodeId": backend }))?;
    let quad = q["quads"][0].as_array().ok_or("no quad")?;
    let xs: Vec<f64> = quad.iter().step_by(2).filter_map(Value::as_f64).collect();
    let ys: Vec<f64> = quad.iter().skip(1).step_by(2).filter_map(Value::as_f64).collect();
    Ok((xs.iter().sum::<f64>() / xs.len() as f64, ys.iter().sum::<f64>() / ys.len() as f64))
}

/// The hit-test: which backend node is at (x, y)?
pub fn node_at(tab: u32, x: f64, y: f64) -> Result<i64, String> {
    let r = call(
        tab,
        "DOM.getNodeForLocation",
        json!({ "x": x.round() as i64, "y": y.round() as i64, "includeUserAgentShadowDOM": false }),
    )?;
    r["backendNodeId"].as_i64().ok_or_else(|| "no node".into())
}

pub fn click_at(tab: u32, x: f64, y: f64) -> Result<(), String> {
    for kind in ["mouseMoved", "mousePressed", "mouseReleased"] {
        call(
            tab,
            "Input.dispatchMouseEvent",
            json!({ "type": kind, "x": x, "y": y, "button": if kind == "mouseMoved" { "none" } else { "left" }, "clickCount": 1 }),
        )?;
    }
    Ok(())
}

/// The AX tree as (role, name, backendDOMNodeId, ignored) rows.
pub fn ax_nodes(tab: u32, session: Option<&str>) -> Result<(Vec<(String, String, i64, bool)>, usize), String> {
    let r = call_in(tab, session, "Accessibility.getFullAXTree", json!({}))?;
    let size = r.to_string().len();
    let nodes = r["nodes"].as_array().cloned().unwrap_or_default();
    Ok((
        nodes
            .iter()
            .map(|n| {
                (
                    n["role"]["value"].as_str().unwrap_or("").to_string(),
                    n["name"]["value"].as_str().unwrap_or("").to_string(),
                    n["backendDOMNodeId"].as_i64().unwrap_or(0),
                    n["ignored"].as_bool().unwrap_or(false),
                )
            })
            .collect(),
        size,
    ))
}

/// A node's backend id by AX role and name.
pub fn find_ax(tab: u32, session: Option<&str>, role: &str, name: &str) -> Result<i64, String> {
    let (nodes, _) = ax_nodes(tab, session)?;
    nodes
        .iter()
        .find(|(r, n, _, ignored)| r == role && n == name && !ignored)
        .map(|(_, _, b, _)| *b)
        .ok_or_else(|| format!("no {role} {name:?}"))
}

/// Rendered text from DOMSnapshot layout text (no page JS): display:none text is absent.
pub fn rendered_text(tab: u32) -> Result<(String, Vec<String>), String> {
    let r = call(tab, "DOMSnapshot.captureSnapshot", json!({ "computedStyles": [] }))?;
    let strings: Vec<String> = r["strings"]
        .as_array()
        .cloned()
        .unwrap_or_default()
        .iter()
        .map(|s| s.as_str().unwrap_or("").to_string())
        .collect();
    let mut text = Vec::new();
    for doc in r["documents"].as_array().cloned().unwrap_or_default() {
        for idx in doc["layout"]["text"].as_array().cloned().unwrap_or_default() {
            if let Some(i) = idx.as_i64()
                && i >= 0
                && let Some(s) = strings.get(i as usize)
            {
                text.push(s.clone());
            }
        }
    }
    Ok((text.join(" "), strings))
}
