//! OpenDocument files: text (ODT) and presentations (ODP) as an outline, and spreadsheets (ODS)
//! cell by cell for `sheet.rs`. Repeated rows and columns are counted, not expanded, so a row
//! that says it repeats a million times costs nothing. Scripts, macros and remote pictures are
//! never run or loaded.

use std::collections::HashMap;

use monolith_core::preview::{DocAlign, DocBlock, DocCell, DocRun, DocSection, DocumentFormat, DocumentPreview};
use monolith_core::workspace::FsErrorCode;

use crate::Result;
use crate::docx::{Budget, finish_rows, link_address, marker, push_run};
use crate::package::{Package, Rel, resolve};
use crate::sheet::{SHEET_CAP, SheetBuilder, SheetMeta};
use crate::xml::{Tag, Tok, Xml};

const SLIDE_CAP: usize = 1000;

/// The manifest says some part is encrypted.
pub fn encrypted(p: &Package) -> Result<bool> {
    Ok(p.xml("META-INF/manifest.xml")?.is_some_and(|m| m.contains("encryption-data")))
}

pub fn read(bytes: Vec<u8>) -> Result<DocumentPreview> {
    crate::guarded(|| {
        let p = Package::open(bytes)?;
        if encrypted(&p)? {
            return Err(FsErrorCode::Encrypted);
        }
        let text = p.xml("content.xml")?.ok_or(FsErrorCode::Damaged)?;
        let mut b = Budget::new();
        let mut r = Reader::new(&mut b);
        // Shared styles first, so the document's own win.
        if let Ok(Some(styles)) = p.xml("styles.xml") {
            let _ = r.styles(&styles);
        }
        let end = r.run(&text);
        let (slides, mut sections) = (r.slides, std::mem::take(&mut r.sections));
        if end.is_err() {
            if sections.iter().all(|s| s.blocks.is_empty()) {
                return Err(FsErrorCode::Damaged);
            }
            b.truncated = true;
        }
        sections.retain(|s| slides || !s.blocks.is_empty() || !s.footnotes.is_empty());
        if sections.is_empty() && !slides {
            sections.push(DocSection::default());
        }
        let (title, author) = meta(&p);
        let macros = p.names().any(|n| n.starts_with("Basic/") && n.ends_with(".xml") && !n.ends_with("script-lc.xml"))
            || p.names().any(|n| n.starts_with("Scripts/") && !n.ends_with('/'));
        Ok(DocumentPreview {
            format: if slides { DocumentFormat::Odp } else { DocumentFormat::Odt },
            title,
            author,
            sections,
            notes: b.notes(macros),
        })
    })
}

fn meta(p: &Package) -> (Option<String>, Option<String>) {
    let (mut title, mut author) = (None, None);
    if let Ok(Some(text)) = p.xml("meta.xml") {
        let mut x = Xml::new(&text);
        while let Ok(Some(t)) = x.next() {
            if let Tok::Start(t) = t {
                match t.name() {
                    "title" if title.is_none() => title = x.text(300).ok().filter(|s| !s.trim().is_empty()),
                    "initial-creator" if author.is_none() => author = x.text(300).ok().filter(|s| !s.trim().is_empty()),
                    _ => {}
                }
            }
        }
    }
    (title, author)
}

#[derive(Clone, Default)]
struct Style {
    bold: bool,
    italic: bool,
    underline: bool,
    strike: bool,
    mono: bool,
    align: DocAlign,
}

#[derive(Default)]
struct Table {
    rows: Vec<Vec<DocCell>>,
    row: Vec<DocCell>,
    cell: Option<DocCell>,
}

struct Reader<'a> {
    b: &'a mut Budget,
    styles: HashMap<String, Style>,
    /// Number formats of a list style, by level.
    lists: HashMap<String, HashMap<u8, String>>,
    sections: Vec<DocSection>,
    slides: bool,
    tables: Vec<Table>,
    /// Open lists: their style and the count of items so far.
    open_lists: Vec<(String, u32)>,
    /// An item's first paragraph carries the marker.
    item_start: bool,
    in_note: bool,
    note_count: usize,
    notes_page: bool,
    title_frame: bool,
}

struct Para {
    heading: Option<u8>,
    align: DocAlign,
    runs: Vec<DocRun>,
    looks: Vec<DocRun>,
}

fn size_px(v: Option<String>) -> u32 {
    let Some(v) = v else { return 0 };
    let split = v.find(|c: char| c.is_ascii_alphabetic()).unwrap_or(v.len());
    let n: f64 = v[..split].parse().unwrap_or(0.0);
    let per = match &v[split..] {
        "cm" => 96.0 / 2.54,
        "mm" => 96.0 / 25.4,
        "in" => 96.0,
        "pt" => 96.0 / 72.0,
        "px" => 1.0,
        _ => 0.0,
    };
    (n * per).clamp(0.0, 4000.0) as u32
}

impl<'a> Reader<'a> {
    fn new(b: &'a mut Budget) -> Reader<'a> {
        Reader {
            b,
            styles: HashMap::new(),
            lists: HashMap::new(),
            sections: vec![DocSection::default()],
            slides: false,
            tables: Vec::new(),
            open_lists: Vec::new(),
            item_start: false,
            in_note: false,
            note_count: 0,
            notes_page: false,
            title_frame: false,
        }
    }

    fn style_tag(&mut self, t: &Tag<'_>, style: &mut Option<String>, list: &mut Option<String>) {
        match t.name() {
            "style" => {
                *style = t.attr("name");
                if let Some(s) = style
                    && self.styles.len() < 20_000
                {
                    let parent =
                        t.attr("parent-style-name").and_then(|p| self.styles.get(&p).cloned()).unwrap_or_default();
                    self.styles.insert(s.clone(), parent);
                }
            }
            "text-properties" => {
                if let Some(s) = style.as_ref().and_then(|s| self.styles.get_mut(s)) {
                    if let Some(v) = t.attr("font-weight") {
                        s.bold = v == "bold" || v.parse::<u32>().is_ok_and(|n| n >= 600);
                    }
                    if let Some(v) = t.attr("font-style") {
                        s.italic = v != "normal";
                    }
                    if let Some(v) = t.attr("text-underline-style") {
                        s.underline = v != "none";
                    }
                    if let Some(v) = t.attr("text-line-through-style") {
                        s.strike = v != "none";
                    }
                    if let Some(v) = t.attr("font-name") {
                        let v = v.to_ascii_lowercase();
                        s.mono = ["courier", "mono", "consolas"].iter().any(|m| v.contains(m));
                    }
                }
            }
            "paragraph-properties" => {
                if let Some(s) = style.as_ref().and_then(|s| self.styles.get_mut(s))
                    && let Some(v) = t.attr("text-align")
                {
                    s.align = match v.as_str() {
                        "center" => DocAlign::Center,
                        "end" | "right" => DocAlign::End,
                        _ => DocAlign::Start,
                    };
                }
            }
            "list-style" => *list = t.attr("name"),
            "list-level-style-number" => {
                if let (Some(l), Some(n)) = (list.as_ref(), t.attr("level").and_then(|v| v.parse::<u8>().ok()))
                    && self.lists.len() < 5000
                {
                    let f = t.attr("num-format").filter(|f| !f.is_empty()).unwrap_or_else(|| "none".into());
                    self.lists.entry(l.clone()).or_default().insert(n.min(10), f);
                }
            }
            _ => {}
        }
    }

    fn styles(&mut self, text: &str) -> Result<()> {
        let mut x = Xml::new(text);
        let (mut style, mut list) = (None, None);
        while let Some(t) = x.next()? {
            if let Tok::Start(t) = t {
                self.style_tag(&t, &mut style, &mut list);
            }
        }
        Ok(())
    }

    fn section(&mut self) -> &mut DocSection {
        if self.sections.is_empty() {
            self.sections.push(DocSection::default());
        }
        let last = self.sections.len() - 1;
        &mut self.sections[last]
    }

    fn emit(&mut self, block: DocBlock) {
        if !self.b.block() {
            return;
        }
        if let Some(c) = self.tables.iter_mut().rev().find_map(|t| t.cell.as_mut()) {
            c.blocks.push(block);
            return;
        }
        let aside = self.in_note || self.notes_page;
        let s = self.section();
        if aside { s.footnotes.push(block) } else { s.blocks.push(block) }
    }

    fn look(&self, style: Option<String>, base: &DocRun) -> DocRun {
        let mut l = base.clone();
        if let Some(s) = style.and_then(|s| self.styles.get(&s)) {
            l.bold |= s.bold;
            l.italic |= s.italic;
            l.underline |= s.underline;
            l.strike |= s.strike;
            l.mono |= s.mono;
        }
        l
    }

    fn end_para(&mut self, p: Para) {
        if self.slides && !self.in_note && !self.notes_page && self.title_frame {
            let text: String = p.runs.iter().map(|r| r.text.as_str()).collect();
            let text = text.trim();
            if !text.is_empty() {
                let title = self.section().title.get_or_insert_with(String::new);
                if !title.is_empty() {
                    title.push(' ');
                }
                title.push_str(text);
            }
            return;
        }
        let block = if let Some(level) = p.heading.filter(|_| !p.runs.is_empty()) {
            DocBlock::Heading { level, runs: p.runs }
        } else if let Some((style, n)) = self.open_lists.last() {
            let depth = self.open_lists.len();
            let format = self.lists.get(style).and_then(|l| l.get(&(depth as u8))).map_or("bullet", String::as_str);
            let mark = if self.item_start { marker(format, *n) } else { String::new() };
            self.item_start = false;
            DocBlock::ListItem { level: (depth - 1).min(8) as u8, marker: mark, runs: p.runs }
        } else {
            DocBlock::Paragraph { align: p.align, runs: p.runs }
        };
        self.emit(block);
    }

    fn run(&mut self, text: &str) -> Result<()> {
        let mut x = Xml::new(text);
        let (mut style, mut list) = (None, None);
        let mut paras: Vec<Para> = Vec::new();
        let mut frame = (0u32, 0u32);
        let mut alt = String::new();
        while let Some(t) = x.next()? {
            if self.b.full() {
                self.b.truncated = true;
                break;
            }
            match t {
                Tok::Text(t) => {
                    if let Some(p) = paras.last_mut() {
                        // White space collapses, as the format says.
                        let one: String = collapse(&t, p.runs.last().is_none_or(|r| r.text.ends_with([' ', '\n'])));
                        let t = self.b.take(&one);
                        let look = p.looks.last().cloned().unwrap_or_default();
                        push_run(&mut p.runs, &look, &t);
                    }
                }
                Tok::Start(t) => match t.name() {
                    "tracked-changes" => {
                        self.b.deleted += 1;
                        x.skip()?;
                    }
                    "annotation" => {
                        self.b.comments += 1;
                        x.skip()?;
                    }
                    "scripts" | "forms" | "table-of-content-source" | "settings" | "event-listeners" => x.skip()?,
                    "style" | "text-properties" | "paragraph-properties" | "list-style" | "list-level-style-number" => {
                        self.style_tag(&t, &mut style, &mut list);
                    }
                    "page" if t.attr("name").is_some() || t.attr("master-page-name").is_some() => {
                        if !self.slides {
                            self.slides = true;
                            self.sections.clear();
                        }
                        if self.sections.len() >= SLIDE_CAP {
                            self.b.truncated = true;
                            break;
                        }
                        self.sections.push(DocSection::default());
                    }
                    "notes" => self.notes_page = true,
                    "h" | "p" => {
                        if paras.len() >= 16 {
                            x.skip()?;
                            continue;
                        }
                        let s = t.attr("style-name");
                        let heading = (t.name() == "h").then(|| {
                            t.attr("outline-level").and_then(|v| v.parse::<u8>().ok()).unwrap_or(1).clamp(1, 6)
                        });
                        let align = s.as_ref().and_then(|s| self.styles.get(s)).map_or(DocAlign::Start, |s| s.align);
                        let base = if heading.is_some() { DocRun::default() } else { self.look(s, &DocRun::default()) };
                        paras.push(Para { heading, align, runs: Vec::new(), looks: vec![base] });
                    }
                    "span" => {
                        let s = t.attr("style-name");
                        if let Some(base) = paras.last().and_then(|p| p.looks.last().cloned()) {
                            let l = self.look(s, &base);
                            if let Some(p) = paras.last_mut() {
                                p.looks.push(l);
                            }
                        }
                    }
                    "a" => {
                        if let Some(p) = paras.last_mut() {
                            let mut l = p.looks.last().cloned().unwrap_or_default();
                            l.href = t.attr("href").and_then(|h| link_address(&h));
                            p.looks.push(l);
                        }
                    }
                    "s" => {
                        if let Some(p) = paras.last_mut() {
                            let n = t.attr("c").and_then(|v| v.parse::<usize>().ok()).unwrap_or(1).clamp(1, 200);
                            let look = p.looks.last().cloned().unwrap_or_default();
                            push_run(&mut p.runs, &look, &" ".repeat(n));
                        }
                    }
                    "tab" | "line-break" => {
                        if let Some(p) = paras.last_mut() {
                            let look = p.looks.last().cloned().unwrap_or_default();
                            push_run(&mut p.runs, &look, if t.name() == "tab" { "\t" } else { "\n" });
                        }
                    }
                    "list" => {
                        let s = t
                            .attr("style-name")
                            .or_else(|| self.open_lists.last().map(|(s, _)| s.clone()))
                            .unwrap_or_default();
                        if self.open_lists.len() < 32 {
                            self.open_lists.push((s, 0));
                        } else {
                            x.skip()?;
                        }
                    }
                    "list-item" => {
                        if let Some(l) = self.open_lists.last_mut() {
                            l.1 += 1;
                        }
                        self.item_start = true;
                    }
                    "note" => self.note_count += 1,
                    "note-citation" => {
                        let n = self.note_count;
                        x.skip()?;
                        if let Some(p) = paras.last_mut() {
                            push_run(&mut p.runs, &DocRun::default(), &format!("[{n}]"));
                        }
                    }
                    "note-body" => self.in_note = true,
                    "frame" => {
                        frame = (size_px(t.attr("width")), size_px(t.attr("height")));
                        alt.clear();
                        self.title_frame = t.attr("class").as_deref() == Some("title");
                    }
                    "image" => {
                        if let Some(href) = t.attr("href") {
                            let external = href.contains("://")
                                || href.starts_with("//")
                                || href.starts_with("../")
                                || href.starts_with('/');
                            let target = if external { href } else { resolve("", &href) };
                            let rel = Rel { kind: "image".into(), target, external };
                            if let Some(block) = self.b.image(Some(&rel), alt.clone(), frame) {
                                self.emit(block);
                            }
                        }
                        x.skip()?;
                    }
                    "desc" | "title" => {
                        let t = x.text(500)?;
                        if alt.is_empty() {
                            alt = t;
                        }
                    }
                    "object" | "object-ole" | "plugin" | "applet" | "floating-frame" => {
                        self.b.not_shown += 1;
                        x.skip()?;
                    }
                    "table" if t.attr("name").is_some() || t.attr("style-name").is_some() => {
                        if self.tables.len() >= 4 {
                            self.b.truncated = true;
                            x.skip()?;
                        } else {
                            self.tables.push(Table::default());
                        }
                    }
                    "table-row" => {
                        if let Some(t) = self.tables.last_mut() {
                            t.row.clear();
                        }
                    }
                    "table-cell" | "covered-table-cell" => {
                        let span = |k: &str| t.attr(k).and_then(|v| v.parse::<u32>().ok()).unwrap_or(1).clamp(1, 64);
                        let covered = t.name() == "covered-table-cell";
                        let cell = DocCell {
                            blocks: Vec::new(),
                            colspan: span("number-columns-spanned"),
                            rowspan: if covered { 0 } else { span("number-rows-spanned") },
                        };
                        if let Some(t) = self.tables.last_mut() {
                            t.cell = Some(cell);
                        }
                    }
                    _ => {}
                },
                Tok::End(n) => match n.as_str() {
                    "h" | "p" => {
                        if let Some(p) = paras.pop() {
                            self.end_para(p);
                        }
                    }
                    "span" | "a" => {
                        if let Some(p) = paras.last_mut()
                            && p.looks.len() > 1
                        {
                            p.looks.pop();
                        }
                    }
                    "list" => {
                        self.open_lists.pop();
                    }
                    "note-body" => self.in_note = false,
                    "notes" => self.notes_page = false,
                    "frame" => self.title_frame = false,
                    "table-cell" | "covered-table-cell" => {
                        let room = self.b.block();
                        if let Some(t) = self.tables.last_mut()
                            && let Some(c) = t.cell.take()
                            && t.row.len() < 256
                            && room
                        {
                            t.row.push(c);
                        }
                    }
                    "table-row" => {
                        let room = self.b.block();
                        if let Some(t) = self.tables.last_mut() {
                            let row = std::mem::take(&mut t.row);
                            if !row.is_empty() && room {
                                t.rows.push(row);
                            }
                        }
                    }
                    "table" => {
                        if let Some(t) = self.tables.pop() {
                            self.emit(DocBlock::Table { rows: finish_rows(t.rows) });
                        }
                    }
                    _ => {}
                },
            }
        }
        while let Some(p) = paras.pop() {
            self.end_para(p);
        }
        Ok(())
    }
}

/// Runs of white space become one space; none at the start of a line.
fn collapse(s: &str, at_start: bool) -> String {
    let mut out = String::with_capacity(s.len());
    let mut space = at_start;
    for c in s.chars() {
        if c.is_ascii_whitespace() {
            if !space {
                out.push(' ');
            }
            space = true;
        } else {
            out.push(c);
            space = false;
        }
    }
    out
}

// --- Spreadsheets --------------------------------------------------------------------------

/// The sheets of an ODS's `content.xml`.
pub fn sheet_names(content: &str) -> Result<Vec<SheetMeta>> {
    let mut out = Vec::new();
    let mut hidden: HashMap<String, bool> = HashMap::new();
    let mut style = None;
    let mut spreadsheet = false;
    let mut x = Xml::new(content);
    while let Some(t) = x.next()? {
        if let Tok::Start(t) = t {
            match t.name() {
                "spreadsheet" => spreadsheet = true,
                "style" => style = t.attr("name"),
                "table-properties" => {
                    if let Some(s) = &style
                        && t.attr("display").as_deref() == Some("false")
                    {
                        hidden.insert(s.clone(), true);
                    }
                }
                "table" if t.attr("name").is_some() => {
                    if out.len() < SHEET_CAP {
                        let hidden = t.attr("style-name").is_some_and(|s| hidden.contains_key(&s));
                        out.push(SheetMeta { name: t.attr("name").unwrap_or_default(), hidden });
                    }
                    x.skip()?;
                }
                _ => {}
            }
        }
    }
    if spreadsheet { Ok(out) } else { Err(FsErrorCode::Unsupported) }
}

/// Rows and columns a repeat with content fills at most.
const REPEAT_ROWS: u32 = 1000;
const REPEAT_COLS: u32 = 256;

/// Reads one sheet's cells.
pub fn read_sheet(content: &str, index: usize, out: &mut SheetBuilder) -> Result<()> {
    let mut x = Xml::new(content);
    let mut seen = 0usize;
    loop {
        match x.next()? {
            None => return Err(FsErrorCode::NotFound),
            Some(Tok::Start(t)) if t.name() == "table" && t.attr("name").is_some() => {
                if seen == index {
                    break;
                }
                seen += 1;
                x.skip()?;
            }
            Some(_) => {}
        }
    }
    let repeat = |t: &Tag<'_>, k: &str| t.attr(k).and_then(|v| v.parse::<u32>().ok()).unwrap_or(1).max(1);
    let mut row = 0u32;
    let mut row_repeat = 1u32;
    let mut col = 0u32;
    let mut cells: Vec<(u32, u32, String, bool)> = Vec::new();
    while let Some(t) = x.next()? {
        if out.full() {
            break;
        }
        match t {
            Tok::Start(t) => match t.name() {
                "table-row" => {
                    row_repeat = repeat(&t, "number-rows-repeated");
                    col = 0;
                    cells.clear();
                }
                "table-cell" | "covered-table-cell" => {
                    let n = repeat(&t, "number-columns-repeated");
                    let kind = t.attr("value-type");
                    let value = t.attr("value");
                    let date = t.attr("date-value");
                    let time = t.attr("time-value");
                    let boolean = t.attr("boolean-value");
                    let text = cell_text(&mut x)?;
                    let (v, numeric) = match kind.as_deref() {
                        Some("float" | "currency" | "percentage") => match value.and_then(|v| v.parse::<f64>().ok()) {
                            Some(f) => (crate::text::number(f), true),
                            None => (text, false),
                        },
                        Some("date") => (date.map_or(text, |d| d.replace('T', " ")), false),
                        Some("time") if text.is_empty() => (time.unwrap_or_default(), false),
                        Some("boolean") => (boolean.map_or(text, |b| b.to_ascii_uppercase()), false),
                        _ => (text, false),
                    };
                    // Past the columns shown nothing is kept, however often it repeats.
                    let room = (crate::sheet::COLUMN_CAP as u32).saturating_sub(col);
                    if !v.is_empty() {
                        let k = n.min(REPEAT_COLS).min(room);
                        if k < n {
                            out.cut();
                        }
                        if k > 0 && cells.len() < crate::sheet::COLUMN_CAP {
                            cells.push((col, k, v, numeric));
                        }
                    }
                    col = col.saturating_add(n);
                }
                "shapes" | "named-expressions" => x.skip()?,
                // A sheet inside a cell is not a row of this one.
                "table" => x.skip()?,
                _ => {}
            },
            Tok::End(n) => match n.as_str() {
                "table-row" => {
                    if !cells.is_empty() {
                        let rows = row_repeat.min(REPEAT_ROWS);
                        if rows < row_repeat {
                            out.cut();
                        }
                        for r in 0..rows {
                            for (c, k, v, numeric) in &cells {
                                for i in 0..*k {
                                    out.push(row.saturating_add(r), c.saturating_add(i), v, *numeric);
                                }
                            }
                            if out.full() {
                                break;
                            }
                        }
                    }
                    row = row.saturating_add(row_repeat);
                    // Past the last row there is nothing to show.
                    if row >= crate::sheet::ROW_CAP {
                        out.cut();
                        break;
                    }
                }
                "table" => break,
                _ => {}
            },
            Tok::Text(_) => {}
        }
    }
    Ok(())
}

/// The text of a cell's paragraphs, to the cell's end (a comment is left out).
fn cell_text(x: &mut Xml<'_>) -> Result<String> {
    let mut out = String::new();
    let mut depth = 1usize;
    let mut first = true;
    let mut in_p = 0usize;
    while depth > 0 {
        match x.next()? {
            None => break,
            Some(Tok::Start(t)) => match t.name() {
                "annotation" | "frame" | "custom-shape" | "table" => x.skip()?,
                name => {
                    match name {
                        "p" => {
                            in_p += 1;
                            if !first && out.len() < 64 << 10 {
                                out.push('\n');
                            }
                            first = false;
                        }
                        "s" if in_p > 0 => out.push(' '),
                        _ => {}
                    }
                    depth += 1;
                }
            },
            Some(Tok::End(n)) => {
                if n == "p" {
                    in_p = in_p.saturating_sub(1);
                }
                depth -= 1;
            }
            Some(Tok::Text(t)) => {
                if in_p > 0 && out.len() < 64 << 10 {
                    out.push_str(&t);
                }
            }
        }
    }
    Ok(out)
}

#[cfg(test)]
pub(crate) mod fixture {
    use crate::zip::fixture::package;

    pub const STYLES: &str = r#"<style:style style:name="B"><style:text-properties fo:font-weight="bold"/></style:style><style:style style:name="C"><style:paragraph-properties fo:text-align="center"/></style:style><text:list-style style:name="L"><text:list-level-style-number text:level="1" style:num-format="1"/></text:list-style>"#;

    pub fn odt(body: &str) -> Vec<u8> {
        package(&[
            ("mimetype", "application/vnd.oasis.opendocument.text"),
            (
                "content.xml",
                &format!(
                    "<office:document-content><office:automatic-styles>{STYLES}</office:automatic-styles><office:body><office:text>{body}</office:text></office:body></office:document-content>"
                ),
            ),
            ("meta.xml", "<m><dc:title>Doc</dc:title><meta:initial-creator>Me</meta:initial-creator></m>"),
        ])
    }

    pub fn ods(tables: &str) -> Vec<u8> {
        package(&[(
            "content.xml",
            &format!(
                r#"<office:document-content><office:automatic-styles><style:style style:name="off"><style:table-properties table:display="false"/></style:style></office:automatic-styles><office:body><office:spreadsheet>{tables}</office:spreadsheet></office:body></office:document-content>"#
            ),
        )])
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use monolith_core::preview::{DataFormat, PreviewNote, PreviewNoteCode};

    use super::fixture::{ods, odt};
    use super::*;
    use crate::sheet::Workbook;
    use crate::zip::fixture::package;

    fn run(text: &str) -> DocRun {
        DocRun { text: text.into(), ..DocRun::default() }
    }

    #[test]
    fn a_text_document() {
        let d = read(odt(
            r#"<text:h text:outline-level="2">Head</text:h>
            <text:p text:style-name="C">two  <text:span text:style-name="B">bold</text:span><text:s text:c="2"/>end<text:note><text:note-citation>1</text:note-citation><text:note-body><text:p>foot</text:p></text:note-body></text:note></text:p>
            <text:list text:style-name="L"><text:list-item><text:p>one</text:p></text:list-item><text:list-item><text:p>two</text:p><text:list><text:list-item><text:p>in</text:p></text:list-item></text:list></text:list-item></text:list>
            <text:p><draw:frame svg:width="2.54cm" svg:height="1in"><draw:image xlink:href="Pictures/a.png"/></draw:frame><draw:frame><draw:image xlink:href="https://track.example/x.png"/></draw:frame><text:a xlink:href="https://example.com">link</text:a><office:annotation><text:p>comment</text:p></office:annotation></text:p>
            <table:table table:name="T"><table:table-row><table:table-cell table:number-columns-spanned="2"><text:p>a</text:p></table:table-cell><table:covered-table-cell/></table:table-row></table:table>"#,
        ))
        .unwrap();
        assert_eq!((d.format, d.title.as_deref(), d.author.as_deref()), (DocumentFormat::Odt, Some("Doc"), Some("Me")));
        let s = &d.sections[0];
        assert_eq!(s.blocks[0], DocBlock::Heading { level: 2, runs: vec![run("Head")] });
        assert_eq!(
            s.blocks[1],
            DocBlock::Paragraph {
                align: DocAlign::Center,
                runs: vec![run("two "), DocRun { bold: true, ..run("bold") }, run("  end[1]")]
            }
        );
        let items: Vec<(u8, &str)> = s.blocks[2..5]
            .iter()
            .map(|b| match b {
                DocBlock::ListItem { level, marker, .. } => (*level, marker.as_str()),
                _ => panic!("{b:?}"),
            })
            .collect();
        assert_eq!(items, [(0, "1."), (0, "2."), (1, "")]);
        assert_eq!(
            s.blocks[5],
            DocBlock::Image { part: "Pictures/a.png".into(), alt: String::new(), width: 96, height: 96 }
        );
        assert!(matches!(s.blocks[6], DocBlock::RemoteImage { .. }));
        let DocBlock::Paragraph { runs, .. } = &s.blocks[7] else { panic!() };
        assert_eq!(runs[0].href.as_deref(), Some("https://example.com"));
        assert!(matches!(&s.blocks[8], DocBlock::Table { rows } if rows[0].len() == 1 && rows[0][0].colspan == 2));
        assert_eq!(s.footnotes.len(), 1);
        assert_eq!(
            d.notes,
            [
                PreviewNote::new(PreviewNoteCode::RemoteBlocked, 1),
                PreviewNote::new(PreviewNoteCode::CommentsNotShown, 1)
            ]
        );
    }

    #[test]
    fn a_presentation() {
        let d = read(package(&[(
            "content.xml",
            r#"<c><office:presentation><draw:page draw:name="p1"><draw:frame presentation:class="title"><draw:text-box><text:p>Hello</text:p></draw:text-box></draw:frame><draw:frame><draw:text-box><text:list><text:list-item><text:p>point</text:p></text:list-item></text:list></draw:text-box></draw:frame><presentation:notes><text:p>speak</text:p></presentation:notes></draw:page><draw:page draw:name="p2"/></office:presentation></c>"#,
        )]))
        .unwrap();
        assert_eq!((d.format, d.sections.len()), (DocumentFormat::Odp, 2));
        assert_eq!(d.sections[0].title.as_deref(), Some("Hello"));
        assert_eq!(d.sections[0].blocks.len(), 1);
        assert_eq!(d.sections[0].footnotes.len(), 1);
    }

    #[test]
    fn a_spreadsheet() {
        let w = Workbook::open(ods(
            r#"<table:table table:name="One"><table:table-column/><table:table-row><table:table-cell office:value-type="string"><text:p>a</text:p><text:p>b</text:p></table:table-cell><table:table-cell office:value-type="float" office:value="1.50" table:formula="of:=SUM(1)"><text:p>1,50</text:p></table:table-cell></table:table-row><table:table-row table:number-rows-repeated="3"><table:table-cell/></table:table-row><table:table-row><table:table-cell table:number-columns-repeated="2" office:value-type="date" office:date-value="2024-03-01T10:00:00"><text:p>x</text:p></table:table-cell><table:table-cell office:value-type="boolean" office:boolean-value="true"><text:p>T</text:p></table:table-cell></table:table-row></table:table><table:table table:name="Two" table:style-name="off"/>"#,
        ))
        .unwrap();
        let t = w.tables();
        assert_eq!(t.format, DataFormat::Ods);
        assert_eq!(t.tables.iter().map(|t| t.hidden).collect::<Vec<_>>(), [false, true]);
        let p = w.sheet(0).unwrap().page(0, 10);
        let s = |v: &str| Some(v.to_string());
        assert_eq!(p.total_rows, 5);
        assert_eq!(p.rows[0], [s("a\nb"), s("1.5"), None]);
        assert_eq!(p.rows[4], [s("2024-03-01 10:00:00"), s("2024-03-01 10:00:00"), s("TRUE")]);
    }

    #[test]
    fn repeats_are_counted_not_expanded() {
        let w = Workbook::open(ods(
            r#"<table:table table:name="S"><table:table-row table:number-rows-repeated="4294967295"><table:table-cell table:number-columns-repeated="4294967295" office:value-type="string"><text:p>x</text:p></table:table-cell></table:table-row><table:table-row table:number-rows-repeated="1048576"/><table:table-row><table:table-cell><text:p>end</text:p></table:table-cell></table:table-row></table:table>"#,
        ))
        .unwrap();
        let sh = w.sheet(0).unwrap();
        // Cells past the columns shown, each repeated, in many rows: skipped, not walked.
        let cell = r#"<table:table-cell table:number-columns-repeated="256" office:value-type="float" office:value="1"><text:p>1</text:p></table:table-cell>"#;
        let row = format!(
            r#"<table:table-row table:number-rows-repeated="1000"><table:table-cell table:number-columns-repeated="600"/>{}</table:table-row>"#,
            cell.repeat(200)
        );
        let far =
            Workbook::open(ods(&format!(r#"<table:table table:name="S">{}</table:table>"#, row.repeat(900)))).unwrap();
        let t0 = std::time::Instant::now();
        assert_eq!(far.sheet(0).unwrap().page(0, 1).rows.len(), 0);
        assert!(t0.elapsed() < std::time::Duration::from_secs(10), "{:?}", t0.elapsed());
        assert!(sh.page(0, 1).notes.iter().any(|n| n.code == PreviewNoteCode::Truncated));
        assert!(sh.weight() < 64 << 20);
    }

    #[test]
    fn encrypted_and_broken_files() {
        let enc = package(&[("content.xml", "x"), ("META-INF/manifest.xml", "<manifest:encryption-data/>")]);
        assert_eq!(read(enc.clone()).err(), Some(FsErrorCode::Encrypted));
        assert_eq!(Workbook::open(enc).err(), Some(FsErrorCode::Encrypted));
        assert_eq!(read(package(&[("content.xml", "<a></b>")])).err(), Some(FsErrorCode::Damaged));
        assert_eq!(Workbook::open(package(&[("content.xml", "<a/>")])).err(), Some(FsErrorCode::Unsupported));
        let xxe = r#"<!DOCTYPE r [<!ENTITY x SYSTEM "file:///C:/Windows/win.ini">]><office:body><text:p>&x;</text:p></office:body>"#;
        let d = read(package(&[("content.xml", xxe)])).unwrap();
        assert_eq!(d.sections[0].blocks, [DocBlock::Paragraph { align: DocAlign::Start, runs: vec![run("&x;")] }]);
        assert!(read(package(&[("content.xml", &"<text:list>".repeat(100_000))])).is_err());
        // Macros are named, not read.
        let d =
            read(package(&[("content.xml", "<text:p>x</text:p>"), ("Basic/Standard/Module1.xml", "Sub x")])).unwrap();
        assert!(d.notes.iter().any(|n| n.code == PreviewNoteCode::Macros));
    }
}
