//! Jupyter notebooks (nbformat 3 and 4), read-only: cells and the outputs they kept, cut at
//! caps. JavaScript and widget outputs are named and left out; HTML is handed on as source for
//! a viewer frame without scripts; pictures are checked to be what their type says.

use dardanus_core::preview::{
    NotebookCell, NotebookCellKind, NotebookImage, NotebookOutput, NotebookPreview, PreviewNote, PreviewNoteCode,
};
use dardanus_core::workspace::FsErrorCode;
use serde_json::{Map, Value};

use crate::Result;

/// The largest notebook read.
pub const FILE_CAP: u64 = 32 << 20;
const CELL_CAP: usize = 5000;
const OUTPUT_CAP: usize = 200;
const SOURCE_CAP: usize = 512 << 10;
const TEXT_CAP: usize = 128 << 10;
const HTML_CAP: usize = 1 << 20;
const IMAGE_CAP: usize = 8 << 20;
/// Everything sent to the UI, in bytes.
const TOTAL_CAP: usize = 32 << 20;

pub fn read(bytes: &[u8]) -> Result<NotebookPreview> {
    crate::guarded(|| {
        if bytes.len() as u64 > FILE_CAP {
            return Err(FsErrorCode::TooLarge);
        }
        let bytes = bytes.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(bytes);
        // serde_json stops at 128 nested values.
        let root: Value = serde_json::from_slice(bytes).map_err(|_| FsErrorCode::Damaged)?;
        let mut s = State { left: TOTAL_CAP, cut: 0, blocked: 0 };
        let nb = notebook(&root, &mut s)?;
        Ok(nb)
    })
}

struct State {
    left: usize,
    cut: usize,
    blocked: usize,
}

impl State {
    /// A text under its cap and the notebook's budget.
    fn text(&mut self, mut t: String, cap: usize) -> String {
        if crate::cut(&mut t, cap) {
            self.cut += 1;
        }
        if t.len() > self.left {
            self.cut += 1;
            return String::new();
        }
        self.left -= t.len();
        t
    }
}

/// A string, or a list of lines.
fn joined(v: Option<&Value>) -> Option<String> {
    match v? {
        Value::String(s) => Some(s.clone()),
        Value::Array(a) => Some(a.iter().filter_map(Value::as_str).collect()),
        _ => None,
    }
}

fn notebook(root: &Value, s: &mut State) -> Result<NotebookPreview> {
    let obj = root.as_object().ok_or(FsErrorCode::Damaged)?;
    let cells = obj
        .get("cells")
        .and_then(Value::as_array)
        .or_else(|| {
            // nbformat 3 kept them in worksheets.
            obj.get("worksheets")?.as_array()?.first()?.get("cells")?.as_array()
        })
        .ok_or(FsErrorCode::Damaged)?;
    let meta = obj.get("metadata");
    let language = meta
        .and_then(|m| m.pointer("/language_info/name").or_else(|| m.pointer("/kernelspec/language")))
        .and_then(Value::as_str)
        .unwrap_or("")
        .chars()
        .take(64)
        .collect();
    let kernel = meta
        .and_then(|m| m.pointer("/kernelspec/display_name"))
        .and_then(Value::as_str)
        .map(|k| k.chars().take(128).collect());
    let out: Vec<NotebookCell> = cells.iter().take(CELL_CAP).filter_map(|c| cell(c, s)).collect();
    let mut notes = Vec::new();
    if cells.len() > CELL_CAP || s.cut > 0 {
        notes.push(PreviewNote::new(PreviewNoteCode::Truncated, s.cut));
    }
    if s.blocked > 0 {
        notes.push(PreviewNote::new(PreviewNoteCode::ActiveBlocked, s.blocked));
    }
    Ok(NotebookPreview { language, kernel, cells: out, notes })
}

fn cell(c: &Value, s: &mut State) -> Option<NotebookCell> {
    let c = c.as_object()?;
    let kind = match c.get("cell_type").and_then(Value::as_str) {
        Some("markdown" | "heading") => NotebookCellKind::Markdown,
        Some("code") => NotebookCellKind::Code,
        _ => NotebookCellKind::Raw,
    };
    let source = joined(c.get("source").or_else(|| c.get("input"))).unwrap_or_default();
    let source = match c.get("level").and_then(Value::as_u64) {
        Some(n) if c.get("cell_type").and_then(Value::as_str) == Some("heading") => {
            format!("{} {source}", "#".repeat((n.clamp(1, 6)) as usize))
        }
        _ => source,
    };
    let list = c.get("outputs").and_then(Value::as_array);
    if list.is_some_and(|l| l.len() > OUTPUT_CAP) {
        s.cut += 1;
    }
    let outputs = list.map(|l| l.iter().take(OUTPUT_CAP).filter_map(|o| output(o, s)).collect()).unwrap_or_default();
    let attachments = c
        .get("attachments")
        .and_then(Value::as_object)
        .map(|a| a.iter().take(64).filter_map(|(name, v)| image_of(v.as_object()?, name, s)).collect())
        .unwrap_or_default();
    Some(NotebookCell {
        kind,
        source: s.text(source, SOURCE_CAP),
        execution_count: count(c.get("execution_count").or_else(|| c.get("prompt_number"))),
        outputs,
        attachments,
    })
}

fn count(v: Option<&Value>) -> Option<u32> {
    v?.as_u64().and_then(|n| u32::try_from(n).ok())
}

fn output(o: &Value, s: &mut State) -> Option<NotebookOutput> {
    let o = o.as_object()?;
    match o.get("output_type").and_then(Value::as_str)? {
        "stream" => Some(NotebookOutput::Stream {
            error: o.get("name").or_else(|| o.get("stream")).and_then(Value::as_str) == Some("stderr"),
            text: s.text(joined(o.get("text"))?, TEXT_CAP),
        }),
        "error" | "pyerr" => {
            let text = |k: &str| o.get(k).and_then(Value::as_str).unwrap_or("").to_string();
            let traceback = o
                .get("traceback")
                .and_then(Value::as_array)
                .map(|a| a.iter().filter_map(Value::as_str).collect::<Vec<_>>().join("\n"))
                .unwrap_or_default();
            Some(NotebookOutput::Error {
                name: s.text(text("ename"), 1000),
                value: s.text(text("evalue"), TEXT_CAP),
                traceback: s.text(traceback, TEXT_CAP),
            })
        }
        "execute_result" | "display_data" | "pyout" => {
            // nbformat 3 put the forms right into the output.
            let old = o.get("data").is_none();
            let data = o.get("data").and_then(Value::as_object).unwrap_or(o);
            Some(forms(data, old, count(o.get("execution_count").or_else(|| o.get("prompt_number"))), s))
        }
        _ => None,
    }
}

fn forms(data: &Map<String, Value>, old: bool, execution_count: Option<u32>, s: &mut State) -> NotebookOutput {
    let key = |new: &'static str, old_key: &'static str| if old { data.get(old_key) } else { data.get(new) };
    let text = joined(key("text/plain", "text")).map(|t| s.text(t, TEXT_CAP));
    let markdown = joined(data.get("text/markdown")).map(|t| s.text(t, TEXT_CAP));
    let latex = joined(key("text/latex", "latex")).map(|t| s.text(t, TEXT_CAP));
    let html = joined(key("text/html", "html")).map(|t| s.text(t, HTML_CAP)).filter(|t| !t.is_empty());
    let svg = joined(key("image/svg+xml", "svg")).filter(|t| t.len() <= HTML_CAP).map(|t| s.text(t, HTML_CAP));
    let json =
        data.get("application/json").and_then(|v| serde_json::to_string_pretty(v).ok()).map(|t| s.text(t, TEXT_CAP));
    let mut blocked: Vec<String> = data
        .keys()
        .filter(|k| {
            let k = k.to_ascii_lowercase();
            k == "javascript" && old || k.contains("javascript") || k.starts_with("application/vnd.")
        })
        .map(|k| k.chars().take(100).collect())
        .collect();
    blocked.truncate(8);
    s.blocked += blocked.len();
    NotebookOutput::Data {
        execution_count,
        text,
        markdown,
        latex,
        image: image_of(data, "", s),
        svg: svg.filter(|t| !t.is_empty()),
        html,
        json,
        blocked,
    }
}

/// The first picture form, as clean base64 whose first bytes match its type.
fn image_of(data: &Map<String, Value>, name: &str, s: &mut State) -> Option<NotebookImage> {
    for (mime, old, magic) in [
        ("image/png", "png", &b"iVBORw0KGgo"[..]),
        ("image/jpeg", "jpeg", b"/9j/"),
        ("image/gif", "gif", b"R0lGOD"),
        ("image/webp", "webp", b"UklGR"),
    ] {
        let Some(raw) = joined(data.get(mime).or_else(|| data.get(old))) else { continue };
        let clean: String = raw.chars().filter(|c| !c.is_ascii_whitespace()).collect();
        let ok = clean.as_bytes().starts_with(magic)
            && clean.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'+' | b'/' | b'='));
        if !ok {
            continue;
        }
        if clean.len() > IMAGE_CAP || clean.len() > s.left {
            s.cut += 1;
            continue;
        }
        s.left -= clean.len();
        return Some(NotebookImage { name: name.chars().take(200).collect(), mime: mime.to_string(), data: clean });
    }
    None
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    const PNG: &str =
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

    fn nb(cells: &str) -> NotebookPreview {
        read(format!(r#"{{"nbformat":4,"metadata":{{"kernelspec":{{"display_name":"Python 3","language":"python"}}}},"cells":[{cells}]}}"#).as_bytes())
            .unwrap()
    }

    #[test]
    fn cells_and_outputs() {
        let n = nb(&format!(
            r##"{{"cell_type":"markdown","source":["# Title\n","text $x$"],"attachments":{{"a.png":{{"image/png":"{PNG}"}}}}}},
            {{"cell_type":"code","execution_count":3,"source":"print(1)","outputs":[
              {{"output_type":"stream","name":"stderr","text":["warn\n","more"]}},
              {{"output_type":"execute_result","execution_count":3,"data":{{"text/plain":"42","text/html":"<b>42</b>","image/png":"{PNG}\n","text/latex":"$x$","application/json":{{"a":1}}}}}},
              {{"output_type":"error","ename":"ValueError","evalue":"bad","traceback":["\u001b[31mTraceback\u001b[0m","line"]}}]}},
            {{"cell_type":"raw","source":"raw"}}"##
        ));
        assert_eq!((n.language.as_str(), n.kernel.as_deref()), ("python", Some("Python 3")));
        assert_eq!(n.cells.len(), 3);
        assert_eq!(n.cells[0].source, "# Title\ntext $x$");
        assert_eq!(n.cells[0].attachments[0].name, "a.png");
        assert_eq!(n.cells[1].execution_count, Some(3));
        assert_eq!(n.cells[1].outputs[0], NotebookOutput::Stream { error: true, text: "warn\nmore".into() });
        let NotebookOutput::Data { text, html, image, latex, json, blocked, .. } = &n.cells[1].outputs[1] else {
            panic!()
        };
        assert_eq!((text.as_deref(), html.as_deref(), latex.as_deref()), (Some("42"), Some("<b>42</b>"), Some("$x$")));
        assert_eq!(image.as_ref().unwrap().data, PNG);
        assert!(json.as_deref().unwrap().contains("\"a\": 1") && blocked.is_empty());
        assert!(
            matches!(&n.cells[1].outputs[2], NotebookOutput::Error { traceback, .. } if traceback.contains("\u{1b}[31m"))
        );
    }

    #[test]
    fn javascript_and_widgets_are_named_and_never_sent() {
        let n = nb(r#"{"cell_type":"code","source":"","outputs":[{"output_type":"display_data","data":{
              "application/javascript":"window.__ran = 1","text/plain":"<IPython.core.display.Javascript object>",
              "application/vnd.jupyter.widget-view+json":{"model_id":"x"}}}]}"#);
        let NotebookOutput::Data { blocked, text, html, .. } = &n.cells[0].outputs[0] else { panic!() };
        assert_eq!(blocked, &["application/javascript", "application/vnd.jupyter.widget-view+json"]);
        assert!(text.is_some() && html.is_none());
        assert_eq!(n.notes, [PreviewNote::new(PreviewNoteCode::ActiveBlocked, 2)]);
        assert!(!format!("{n:?}").contains("__ran"), "the script's source is not sent");
    }

    #[test]
    fn pictures_must_be_what_they_say() {
        for data in ["PGh0bWw+", "iVBORw0KGgo\\\"onerror=", "data:text/html,x"] {
            let n = nb(&format!(
                r#"{{"cell_type":"code","source":"","outputs":[{{"output_type":"display_data","data":{{"image/png":"{data}"}}}}]}}"#
            ));
            let NotebookOutput::Data { image, .. } = &n.cells[0].outputs[0] else { panic!() };
            assert!(image.is_none(), "{data}");
        }
    }

    #[test]
    fn old_notebooks() {
        let n = read(
            br#"{"nbformat":3,"worksheets":[{"cells":[{"cell_type":"heading","level":2,"source":["H"]},
              {"cell_type":"code","input":["x"],"prompt_number":7,"outputs":[{"output_type":"pyout","text":["1"],"javascript":"alert(1)"}]}]}]}"#,
        )
        .unwrap();
        assert_eq!(n.cells[0].source, "## H");
        assert_eq!((n.cells[1].source.as_str(), n.cells[1].execution_count), ("x", Some(7)));
        let NotebookOutput::Data { text, blocked, .. } = &n.cells[1].outputs[0] else { panic!() };
        assert_eq!((text.as_deref(), blocked.len()), (Some("1"), 1));
    }

    #[test]
    fn caps_and_broken_files() {
        let long = "x".repeat(SOURCE_CAP + 10);
        let n = nb(&format!(r#"{{"cell_type":"code","source":"{long}","outputs":[]}}"#));
        assert_eq!(n.cells[0].source.len(), SOURCE_CAP);
        assert!(n.notes.iter().any(|n| n.code == PreviewNoteCode::Truncated));
        let many: Vec<&str> = vec![r#"{"cell_type":"raw","source":""}"#; CELL_CAP + 5];
        assert_eq!(nb(&many.join(",")).cells.len(), CELL_CAP);
        for bad in ["", "null", "[]", "{}", r#"{"cells":3}"#, r#"{"cells":[1,null,{"#] {
            assert_eq!(read(bad.as_bytes()).err(), Some(FsErrorCode::Damaged), "{bad}");
        }
        let deep = format!("{}{}", "[".repeat(100_000), "]".repeat(100_000));
        assert_eq!(read(format!(r#"{{"cells":{deep}}}"#).as_bytes()).err(), Some(FsErrorCode::Damaged));
        assert_eq!(nb(r#"1,null,{"cell_type":5},{"cell_type":"code","outputs":[null,{"output_type":"x"},{"output_type":"stream","text":5}]}"#).cells.len(), 2);
    }
}
