//! Word documents (DOCX) as an outline: headings, paragraphs, lists, tables, pictures and
//! footnotes. The layout, headers and footers are not kept. Remote pictures are named and never
//! loaded; tracked deletions and comments are left out; macros, embedded objects and field codes
//! are not read.

use std::collections::HashMap;

use monolith_core::preview::{
    DocAlign, DocBlock, DocCell, DocRun, DocSection, DocumentFormat, DocumentPreview, PreviewNote, PreviewNoteCode,
};
use monolith_core::workspace::FsErrorCode;

use crate::Result;
use crate::package::{Package, Rel};
use crate::xml::{Tag, Tok, Xml};

/// Blocks (table rows and cells count too), characters and pictures of one document.
const BLOCK_CAP: usize = 40_000;
const TEXT_CAP: usize = 8 << 20;
const IMAGE_CAP: usize = 1000;
/// Tables inside tables.
const NEST_CAP: usize = 4;
const CELLS_PER_ROW: usize = 256;

/// The caps and the notes of one document (also used by pptx.rs and odf.rs).
pub(crate) struct Budget {
    pub blocks: usize,
    pub text: usize,
    pub images: usize,
    pub truncated: bool,
    pub remote: usize,
    pub not_shown: usize,
    pub deleted: usize,
    pub comments: usize,
    pub unreadable: usize,
}

impl Budget {
    pub fn new() -> Budget {
        Budget {
            blocks: BLOCK_CAP,
            text: TEXT_CAP,
            images: IMAGE_CAP,
            truncated: false,
            remote: 0,
            not_shown: 0,
            deleted: 0,
            comments: 0,
            unreadable: 0,
        }
    }

    pub fn full(&self) -> bool {
        self.blocks == 0 || self.text == 0
    }

    pub fn block(&mut self) -> bool {
        if self.blocks == 0 {
            self.truncated = true;
            return false;
        }
        self.blocks -= 1;
        true
    }

    /// Text under the document's budget.
    pub fn take(&mut self, s: &str) -> String {
        if s.len() <= self.text {
            self.text -= s.len();
            return s.to_string();
        }
        self.truncated = true;
        let mut end = self.text;
        while !s.is_char_boundary(end) {
            end -= 1;
        }
        self.text = 0;
        s[..end].to_string()
    }

    pub fn notes(&self, macros: bool) -> Vec<PreviewNote> {
        let mut out = Vec::new();
        let mut add = |code, n: usize| {
            if n > 0 {
                out.push(PreviewNote::new(code, n));
            }
        };
        add(PreviewNoteCode::RemoteBlocked, self.remote);
        add(PreviewNoteCode::ImagesNotShown, self.not_shown);
        add(PreviewNoteCode::DeletedText, self.deleted);
        add(PreviewNoteCode::CommentsNotShown, self.comments);
        add(PreviewNoteCode::Unreadable, self.unreadable);
        if macros {
            out.push(PreviewNote::new(PreviewNoteCode::Macros, 0));
        }
        if self.truncated {
            out.push(PreviewNote::new(PreviewNoteCode::Truncated, 0));
        }
        out
    }

    /// A picture's block: a part the webview draws, or a note.
    pub fn image(&mut self, rel: Option<&Rel>, alt: String, (width, height): (u32, u32)) -> Option<DocBlock> {
        let rel = rel?;
        if rel.external {
            self.remote += 1;
            let mut address = crate::text::visible(&rel.target);
            crate::cut(&mut address, 500);
            return Some(DocBlock::RemoteImage { address });
        }
        if !shown_picture(&rel.target) {
            self.not_shown += 1;
            return None;
        }
        if self.images == 0 {
            self.truncated = true;
            return None;
        }
        self.images -= 1;
        let mut alt = alt;
        crate::cut(&mut alt, 500);
        Some(DocBlock::Image { part: rel.target.clone(), alt, width, height })
    }
}

/// Picture parts the webview can draw (checked again by their first bytes when they are read).
pub(crate) fn shown_picture(part: &str) -> bool {
    let ext = part.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    matches!(ext.as_str(), "png" | "jpg" | "jpeg" | "jfif" | "gif" | "webp" | "bmp" | "avif" | "svg")
}

/// A link address worth keeping: the web and mail only.
pub(crate) fn link_address(target: &str) -> Option<String> {
    let t = target.trim();
    let scheme = t.split(':').next().unwrap_or("").to_ascii_lowercase();
    let ok =
        matches!(scheme.as_str(), "http" | "https" | "mailto") && t.len() <= 2048 && !t.chars().any(char::is_control);
    ok.then(|| t.to_string())
}

/// Runs of one paragraph, joined while their look is the same.
pub(crate) fn push_run(runs: &mut Vec<DocRun>, look: &DocRun, text: &str) {
    if text.is_empty() {
        return;
    }
    if let Some(last) = runs.last_mut() {
        let same = last.bold == look.bold
            && last.italic == look.italic
            && last.underline == look.underline
            && last.strike == look.strike
            && last.mono == look.mono
            && last.href == look.href;
        if same {
            last.text.push_str(text);
            return;
        }
    }
    let mut r = look.clone();
    r.text = text.to_string();
    runs.push(r);
}

/// The title and author of an OOXML package.
pub(crate) fn core_properties(p: &Package) -> (Option<String>, Option<String>) {
    let mut title = None;
    let mut author = None;
    if let Ok(Some(text)) = p.xml("docProps/core.xml") {
        let mut x = Xml::new(&text);
        while let Ok(Some(t)) = x.next() {
            if let Tok::Start(t) = t {
                match t.name() {
                    "title" if title.is_none() => title = x.text(300).ok().filter(|s| !s.trim().is_empty()),
                    "creator" if author.is_none() => author = x.text(300).ok().filter(|s| !s.trim().is_empty()),
                    _ => {}
                }
            }
        }
    }
    (title, author)
}

pub(crate) fn has_macros(p: &Package) -> bool {
    p.names().any(|n| n.to_ascii_lowercase().ends_with("vbaproject.bin"))
}

/// The main part of an OOXML package.
pub(crate) fn main_part(p: &Package, fallback: &str) -> String {
    p.rels("")
        .ok()
        .and_then(|r| r.into_values().find(|r| r.kind == "officeDocument" && !r.external).map(|r| r.target))
        .filter(|t| p.has(t))
        .unwrap_or_else(|| fallback.to_string())
}

pub fn read(bytes: Vec<u8>) -> Result<DocumentPreview> {
    crate::guarded(|| {
        let p = Package::open(bytes)?;
        let main = main_part(&p, "word/document.xml");
        let text = p.xml(&main)?.ok_or(FsErrorCode::Damaged)?;
        let rels = p.rels(&main)?;
        let dir = main.rsplit_once('/').map_or("", |(d, _)| d);
        let part = |kind: &str, name: &str| {
            rels.values()
                .find(|r| r.kind == kind && !r.external)
                .map_or_else(|| format!("{dir}/{name}"), |r| r.target.clone())
        };
        let styles = p.xml(&part("styles", "styles.xml"))?.map(|t| styles(&t)).transpose()?.unwrap_or_default();
        let lists = p.xml(&part("numbering", "numbering.xml"))?.map(|t| lists(&t)).transpose()?.unwrap_or_default();
        let mut budget = Budget::new();
        let mut section = DocSection::default();
        let mut reader = Reader::new(&styles, &lists, &rels, &mut budget);
        let end = reader.run(&text, None);
        section.blocks = std::mem::take(&mut reader.out);
        let refs = std::mem::take(&mut reader.footnotes);
        // A document that breaks off shows what came before.
        if end.is_err() {
            if section.blocks.is_empty() {
                return Err(FsErrorCode::Damaged);
            }
            budget.truncated = true;
        }
        if !refs.is_empty()
            && let Ok(Some(text)) = p.xml(&part("footnotes", "footnotes.xml"))
        {
            let notes_rels = p.rels(&part("footnotes", "footnotes.xml")).unwrap_or_default();
            let mut reader = Reader::new(&styles, &lists, &notes_rels, &mut budget);
            let _ = reader.run(&text, Some(&refs));
            section.footnotes = std::mem::take(&mut reader.out);
        }
        let (title, author) = core_properties(&p);
        Ok(DocumentPreview {
            format: DocumentFormat::Docx,
            title,
            author,
            sections: vec![section],
            notes: budget.notes(has_macros(&p)),
        })
    })
}

/// Heading levels by style id.
fn styles(text: &str) -> Result<HashMap<String, u8>> {
    let mut out = HashMap::new();
    let mut x = Xml::new(text);
    let mut id = String::new();
    while let Some(t) = x.next()? {
        if let Tok::Start(t) = t {
            match t.name() {
                "style" => id = t.attr("styleId").unwrap_or_default(),
                "name" => {
                    let name = t.attr("val").unwrap_or_default().to_ascii_lowercase();
                    let level = match name.as_str() {
                        "title" => Some(1),
                        "subtitle" => Some(2),
                        _ => name
                            .strip_prefix("heading ")
                            .and_then(|n| n.parse::<u8>().ok())
                            .filter(|n| (1..=9).contains(n)),
                    };
                    if let Some(l) = level
                        && out.len() < 10_000
                    {
                        out.insert(id.clone(), l);
                    }
                }
                "outlineLvl" => {
                    if let Some(n) = t.attr("val").and_then(|v| v.parse::<u8>().ok()).filter(|n| *n < 9) {
                        out.entry(id.clone()).or_insert(n + 1);
                    }
                }
                _ => {}
            }
        }
    }
    Ok(out)
}

/// Whether a list level is numbered, by numbering id and level.
#[derive(Default)]
struct Lists {
    abstracts: HashMap<String, HashMap<u8, String>>,
    nums: HashMap<String, String>,
}

impl Lists {
    fn format(&self, num: &str, level: u8) -> &str {
        self.nums
            .get(num)
            .and_then(|a| self.abstracts.get(a))
            .and_then(|l| l.get(&level))
            .map_or("bullet", String::as_str)
    }
}

fn lists(text: &str) -> Result<Lists> {
    let mut out = Lists::default();
    let mut x = Xml::new(text);
    let (mut abs, mut num, mut level) = (None::<String>, None::<String>, 0u8);
    while let Some(t) = x.next()? {
        match t {
            Tok::Start(t) => match t.name() {
                "abstractNum" => abs = t.attr("abstractNumId"),
                "num" => num = t.attr("numId"),
                "abstractNumId" => {
                    if let (Some(n), Some(a)) = (&num, t.attr("val"))
                        && out.nums.len() < 10_000
                    {
                        out.nums.insert(n.clone(), a);
                    }
                }
                "lvl" => level = t.attr("ilvl").and_then(|v| v.parse().ok()).unwrap_or(0),
                "numFmt" => {
                    if let (Some(a), Some(f)) = (&abs, t.attr("val"))
                        && out.abstracts.len() < 10_000
                    {
                        out.abstracts.entry(a.clone()).or_default().insert(level.min(9), f);
                    }
                }
                _ => {}
            },
            Tok::End(n) if n == "abstractNum" => abs = None,
            Tok::End(n) if n == "num" => num = None,
            _ => {}
        }
    }
    Ok(out)
}

/// A list number as its level's format shows it.
pub(crate) fn marker(format: &str, n: u32) -> String {
    match format {
        "bullet" | "none" => String::new(),
        "lowerLetter" | "a" => {
            format!("{}.", crate::text::column_name(n.saturating_sub(1).min(1000) as usize).to_lowercase())
        }
        "upperLetter" | "A" => format!("{}.", crate::text::column_name(n.saturating_sub(1).min(1000) as usize)),
        "lowerRoman" | "i" => format!("{}.", roman(n).to_lowercase()),
        "upperRoman" | "I" => format!("{}.", roman(n)),
        _ => format!("{n}."),
    }
}

fn roman(n: u32) -> String {
    if n == 0 || n > 3999 {
        return n.to_string();
    }
    let mut left = n;
    let mut out = String::new();
    for (v, s) in [
        (1000, "M"),
        (900, "CM"),
        (500, "D"),
        (400, "CD"),
        (100, "C"),
        (90, "XC"),
        (50, "L"),
        (40, "XL"),
        (10, "X"),
        (9, "IX"),
        (5, "V"),
        (4, "IV"),
        (1, "I"),
    ] {
        while left >= v {
            out.push_str(s);
            left -= v;
        }
    }
    out
}

#[derive(Default)]
struct Para {
    style: String,
    num: Option<String>,
    level: u8,
    outline: Option<u8>,
    align: DocAlign,
    runs: Vec<DocRun>,
}

#[derive(Default)]
struct Table {
    rows: Vec<Vec<DocCell>>,
    row: Vec<DocCell>,
    cell: DocCell,
    /// The cell continues the one above.
    merged: bool,
    in_cell: bool,
}

struct Reader<'a> {
    styles: &'a HashMap<String, u8>,
    lists: &'a Lists,
    rels: &'a HashMap<String, Rel>,
    b: &'a mut Budget,
    out: Vec<DocBlock>,
    tables: Vec<Table>,
    paras: Vec<Para>,
    look: DocRun,
    hidden: bool,
    href: Option<String>,
    counters: HashMap<(String, u8), u32>,
    /// Footnotes referenced, in order.
    footnotes: Vec<String>,
    extent: (u32, u32),
    alt: String,
}

fn on(t: &Tag<'_>) -> bool {
    !matches!(t.attr("val").as_deref(), Some("0" | "false" | "none" | "off"))
}

impl<'a> Reader<'a> {
    fn new(
        styles: &'a HashMap<String, u8>,
        lists: &'a Lists,
        rels: &'a HashMap<String, Rel>,
        b: &'a mut Budget,
    ) -> Reader<'a> {
        Reader {
            styles,
            lists,
            rels,
            b,
            out: Vec::new(),
            tables: Vec::new(),
            paras: Vec::new(),
            look: DocRun::default(),
            hidden: false,
            href: None,
            counters: HashMap::new(),
            footnotes: Vec::new(),
            extent: (0, 0),
            alt: String::new(),
        }
    }

    /// A block goes to the open table cell, or to the document.
    fn emit(&mut self, block: DocBlock) {
        if !self.b.block() {
            return;
        }
        match self.tables.iter_mut().rev().find(|t| t.in_cell) {
            Some(t) => t.cell.blocks.push(block),
            None => self.out.push(block),
        }
    }

    fn text(&mut self, s: &str) {
        if self.hidden || self.paras.is_empty() {
            return;
        }
        let s = self.b.take(s);
        let mut look = self.look.clone();
        look.href = self.href.clone();
        if let Some(p) = self.paras.last_mut() {
            push_run(&mut p.runs, &look, &s);
        }
    }

    fn end_para(&mut self) {
        let Some(mut p) = self.paras.pop() else { return };
        let runs = std::mem::take(&mut p.runs);
        let heading = p.outline.or_else(|| self.styles.get(&p.style).copied());
        let block = if let Some(level) = heading.filter(|_| !runs.is_empty()) {
            DocBlock::Heading { level: level.clamp(1, 6), runs }
        } else if let Some(num) = p.num.filter(|n| n != "0") {
            let format = self.lists.format(&num, p.level).to_string();
            let n = self.counters.entry((num.clone(), p.level)).or_insert(0);
            *n += 1;
            let m = marker(&format, *n);
            // A deeper level starts again.
            self.counters.retain(|(k, l), _| *k != num || *l <= p.level);
            DocBlock::ListItem { level: p.level.min(8), marker: m, runs }
        } else {
            DocBlock::Paragraph { align: p.align, runs }
        };
        self.emit(block);
    }

    fn image(&mut self, rel: Option<String>, linked: bool) {
        let Some(id) = rel else { return };
        let found = self.rels.get(&id).cloned().map(|mut r| {
            r.external |= linked;
            r
        });
        let (extent, alt) = (self.extent, std::mem::take(&mut self.alt));
        if let Some(b) = self.b.image(found.as_ref(), alt, extent) {
            self.emit(b);
        }
    }

    /// Reads a part. With `only`, just the notes of those ids, each led by its number.
    fn run(&mut self, text: &str, only: Option<&[String]>) -> Result<()> {
        let mut x = Xml::new(text);
        let mut in_text = false;
        while let Some(t) = x.next()? {
            if self.b.full() {
                self.b.truncated = true;
                break;
            }
            match t {
                Tok::Text(t) => {
                    if in_text {
                        self.text(&t);
                    }
                }
                Tok::Start(t) => match t.name() {
                    "footnote" | "endnote" if only.is_some() => {
                        let id = t.attr("id").unwrap_or_default();
                        if !only.is_some_and(|o| o.contains(&id)) {
                            x.skip()?;
                        }
                    }
                    // Deleted text, the older copy of a drawing, section settings.
                    "del" | "moveFrom" if t.attr("id").is_some() => {
                        self.b.deleted += 1;
                        x.skip()?;
                    }
                    "Fallback" | "sectPr" | "pPrChange" | "rPrChange" | "tblPrChange" | "instrText" | "delText" => {
                        x.skip()?
                    }
                    "altChunk" => {
                        self.b.unreadable += 1;
                        x.skip()?;
                    }
                    "p" => {
                        if self.paras.len() < 16 {
                            self.paras.push(Para::default());
                        } else {
                            x.skip()?;
                        }
                    }
                    "pStyle" => {
                        if let Some(p) = self.paras.last_mut() {
                            p.style = t.attr("val").unwrap_or_default();
                        }
                    }
                    "outlineLvl" => {
                        if let Some(p) = self.paras.last_mut() {
                            p.outline =
                                t.attr("val").and_then(|v| v.parse::<u8>().ok()).filter(|n| *n < 9).map(|n| n + 1);
                        }
                    }
                    "ilvl" => {
                        if let Some(p) = self.paras.last_mut() {
                            p.level = t.attr("val").and_then(|v| v.parse().ok()).unwrap_or(0);
                        }
                    }
                    "numId" => {
                        if let Some(p) = self.paras.last_mut() {
                            p.num = t.attr("val");
                        }
                    }
                    "jc" => {
                        if let Some(p) = self.paras.last_mut() {
                            p.align = match t.attr("val").as_deref() {
                                Some("center") => DocAlign::Center,
                                Some("right" | "end") => DocAlign::End,
                                _ => DocAlign::Start,
                            };
                        }
                    }
                    "r" => {
                        self.look = DocRun::default();
                        self.hidden = false;
                    }
                    "b" => self.look.bold = on(&t),
                    "i" => self.look.italic = on(&t),
                    "u" => self.look.underline = on(&t),
                    "strike" | "dstrike" => self.look.strike = on(&t),
                    "vanish" => self.hidden = on(&t),
                    "rFonts" => {
                        let f = t.attr("ascii").unwrap_or_default().to_ascii_lowercase();
                        self.look.mono = ["courier", "consolas", "mono", "menlo"].iter().any(|m| f.contains(m));
                    }
                    "t" => in_text = true,
                    "tab" => self.text("\t"),
                    "br" | "cr" => {
                        if t.attr("type").as_deref() == Some("page") {
                            self.end_para();
                            self.emit(DocBlock::PageBreak);
                            self.paras.push(Para::default());
                        } else {
                            self.text("\n");
                        }
                    }
                    "noBreakHyphen" => self.text("\u{2011}"),
                    "hyperlink" => {
                        self.href = t
                            .attr_ns("id")
                            .and_then(|id| self.rels.get(&id))
                            .filter(|r| r.external)
                            .and_then(|r| link_address(&r.target));
                    }
                    "footnoteReference" | "endnoteReference" => {
                        if let Some(id) = t.attr("id")
                            && t.name() == "footnoteReference"
                            && self.footnotes.len() < 1000
                        {
                            self.footnotes.push(id);
                            let n = self.footnotes.len();
                            self.text(&format!("[{n}]"));
                        }
                    }
                    "footnoteRef" => {}
                    "commentReference" => self.b.comments += 1,
                    "tbl" => {
                        if self.tables.len() >= NEST_CAP {
                            self.b.truncated = true;
                            x.skip()?;
                        } else {
                            self.tables.push(Table::default());
                        }
                    }
                    "tc" => {
                        if let Some(t) = self.tables.last_mut() {
                            t.cell = DocCell { blocks: Vec::new(), colspan: 1, rowspan: 1 };
                            t.merged = false;
                            t.in_cell = true;
                        }
                    }
                    "gridSpan" => {
                        if let Some(c) = self.tables.last_mut() {
                            c.cell.colspan = t.attr("val").and_then(|v| v.parse().ok()).unwrap_or(1).clamp(1, 64);
                        }
                    }
                    "vMerge" => {
                        if let Some(c) = self.tables.last_mut() {
                            c.merged = t.attr("val").as_deref() != Some("restart");
                        }
                    }
                    "extent" => {
                        let px = |k: &str| {
                            t.attr(k).and_then(|v| v.parse::<u64>().ok()).map_or(0, |e| (e / 9525).min(4000) as u32)
                        };
                        self.extent = (px("cx"), px("cy"));
                    }
                    "docPr" => self.alt = t.attr("descr").unwrap_or_default(),
                    "blip" => {
                        let embed = t.attr("embed");
                        let linked = embed.is_none();
                        self.image(embed.or_else(|| t.attr("link")), linked);
                    }
                    "imagedata" => self.image(t.attr_ns("id"), false),
                    _ => {}
                },
                Tok::End(n) => match n.as_str() {
                    "t" => in_text = false,
                    "p" => self.end_para(),
                    "hyperlink" => self.href = None,
                    "tc" => {
                        let room = self.b.block();
                        if let Some(t) = self.tables.last_mut() {
                            t.in_cell = false;
                            let cell = std::mem::take(&mut t.cell);
                            if t.row.len() < CELLS_PER_ROW && room {
                                if t.merged {
                                    merge_up(&mut t.rows, t.row.iter().map(|c| c.colspan.max(1)).sum());
                                    // The place stays taken, so the columns line up.
                                    t.row.push(DocCell { blocks: Vec::new(), colspan: cell.colspan, rowspan: 0 });
                                } else {
                                    t.row.push(cell);
                                }
                            }
                        }
                    }
                    "tr" => {
                        let room = self.b.block();
                        if let Some(t) = self.tables.last_mut() {
                            let row = std::mem::take(&mut t.row);
                            if !row.is_empty() && room {
                                t.rows.push(row);
                            }
                        }
                    }
                    "tbl" => {
                        if let Some(t) = self.tables.pop() {
                            self.emit(DocBlock::Table { rows: finish_rows(t.rows) });
                        }
                    }
                    _ => {}
                },
            }
        }
        while !self.paras.is_empty() {
            self.end_para();
        }
        while let Some(mut t) = self.tables.pop() {
            t.in_cell = false;
            if !t.row.is_empty() {
                t.rows.push(std::mem::take(&mut t.row));
            }
            self.emit(DocBlock::Table { rows: finish_rows(t.rows) });
        }
        Ok(())
    }
}

/// The cell above a merged one grows by a row.
fn merge_up(rows: &mut [Vec<DocCell>], column: u32) {
    for row in rows.iter_mut().rev() {
        let mut at = 0;
        for c in row.iter_mut() {
            if at == column {
                if c.rowspan > 0 {
                    c.rowspan += 1;
                    return;
                }
                break;
            }
            at += c.colspan.max(1);
        }
    }
}

/// Drops the places held for merged cells.
pub(crate) fn finish_rows(rows: Vec<Vec<DocCell>>) -> Vec<Vec<DocCell>> {
    rows.into_iter().map(|r| r.into_iter().filter(|c| c.rowspan > 0).collect()).collect()
}

#[cfg(test)]
pub(crate) mod fixture {
    use crate::zip::fixture::{Part, build};

    pub fn docx(body: &str, rels: &str, extra: &[Part]) -> Vec<u8> {
        let mut parts = vec![
            Part::new(
                "_rels/.rels",
                r#"<Relationships><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>"#,
            ),
            Part::new(
                "word/document.xml",
                format!(r#"<w:document xmlns:w="w" xmlns:r="r"><w:body>{body}</w:body></w:document>"#),
            ),
            Part::new("word/_rels/document.xml.rels", format!("<Relationships>{rels}</Relationships>")),
            Part::new(
                "word/styles.xml",
                r#"<w:styles><w:style w:styleId="Heading1"><w:name w:val="heading 1"/></w:style><w:style w:styleId="Own"><w:pPr><w:outlineLvl w:val="1"/></w:pPr></w:style></w:styles>"#,
            ),
            Part::new(
                "word/numbering.xml",
                r#"<w:numbering><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:numFmt w:val="decimal"/></w:lvl><w:lvl w:ilvl="1"><w:numFmt w:val="lowerLetter"/></w:lvl></w:abstractNum><w:abstractNum w:abstractNumId="1"><w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num></w:numbering>"#,
            ),
            Part::new(
                "docProps/core.xml",
                r#"<cp:coreProperties xmlns:dc="dc"><dc:title>Plan</dc:title><dc:creator>Somebody</dc:creator></cp:coreProperties>"#,
            ),
        ];
        parts.extend_from_slice(extra);
        build(&parts)
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::fixture::docx;
    use super::*;
    use crate::zip::fixture::{Part, build};

    fn run(text: &str) -> DocRun {
        DocRun { text: text.into(), ..DocRun::default() }
    }

    fn blocks(body: &str) -> Vec<DocBlock> {
        read(docx(body, "", &[])).unwrap().sections[0].blocks.clone()
    }

    #[test]
    fn headings_paragraphs_and_lists() {
        let d = read(docx(
            r#"<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Title</w:t></w:r></w:p>
            <w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:t>plain </w:t></w:r><w:r><w:rPr><w:b/><w:i w:val="0"/></w:rPr><w:t>bold</w:t></w:r><w:r><w:rPr><w:vanish/></w:rPr><w:t>hidden</w:t></w:r></w:p>
            <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>one</w:t></w:r></w:p>
            <w:p><w:pPr><w:numPr><w:ilvl w:val="1"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>one a</w:t></w:r></w:p>
            <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>two</w:t></w:r></w:p>
            <w:p><w:pPr><w:numPr><w:ilvl w:val="1"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>two a</w:t></w:r></w:p>
            <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="2"/></w:numPr></w:pPr><w:r><w:t>dot</w:t></w:r></w:p>"#,
            "",
            &[],
        ))
        .unwrap();
        assert_eq!((d.title.as_deref(), d.author.as_deref()), (Some("Plan"), Some("Somebody")));
        let b = &d.sections[0].blocks;
        assert_eq!(b[0], DocBlock::Heading { level: 1, runs: vec![run("Title")] });
        assert_eq!(
            b[1],
            DocBlock::Paragraph {
                align: DocAlign::Center,
                runs: vec![run("plain "), DocRun { bold: true, ..run("bold") }]
            }
        );
        let markers: Vec<(u8, &str)> = b[2..]
            .iter()
            .map(|b| match b {
                DocBlock::ListItem { level, marker, .. } => (*level, marker.as_str()),
                _ => panic!("{b:?}"),
            })
            .collect();
        assert_eq!(markers, [(0, "1."), (1, "a."), (0, "2."), (1, "a."), (0, "")]);
    }

    #[test]
    fn a_remote_image_stays_remote() {
        let d = read(docx(
            r#"<w:p><w:r><w:drawing><wp:extent cx="952500" cy="476250"/><wp:docPr descr="logo"/><a:blip r:embed="rIn"/></w:drawing></w:r>
            <w:r><w:drawing><a:blip r:link="rOut"/></w:drawing></w:r>
            <w:r><w:drawing><a:blip r:embed="rOut"/></w:drawing></w:r>
            <w:r><w:pict><v:imagedata r:id="rEmf"/></w:pict></w:r></w:p>"#,
            r#"<Relationship Id="rIn" Type="x/image" Target="media/image1.png"/><Relationship Id="rOut" Type="x/image" Target="http://track.example/pixel.png?id=1" TargetMode="External"/><Relationship Id="rEmf" Type="x/image" Target="media/image2.emf"/>"#,
            &[],
        ))
        .unwrap();
        let b = &d.sections[0].blocks;
        assert_eq!(
            b[0],
            DocBlock::Image { part: "word/media/image1.png".into(), alt: "logo".into(), width: 100, height: 50 }
        );
        assert_eq!(b[1], DocBlock::RemoteImage { address: "http://track.example/pixel.png?id=1".into() });
        assert!(matches!(b[2], DocBlock::RemoteImage { .. }));
        assert_eq!(
            d.notes,
            [PreviewNote::new(PreviewNoteCode::RemoteBlocked, 2), PreviewNote::new(PreviewNoteCode::ImagesNotShown, 1)]
        );
    }

    #[test]
    fn links_deletions_footnotes_and_fields() {
        let notes = Part::new(
            "word/footnotes.xml",
            r#"<w:footnotes><w:footnote w:id="0"><w:p><w:r><w:t>separator</w:t></w:r></w:p></w:footnote><w:footnote w:id="2"><w:p><w:r><w:footnoteRef/><w:t>the note</w:t></w:r></w:p></w:footnote></w:footnotes>"#,
        );
        let d = read(docx(
            r#"<w:p><w:hyperlink r:id="r1"><w:r><w:t>site</w:t></w:r></w:hyperlink><w:hyperlink r:id="r2"><w:r><w:t>js</w:t></w:r></w:hyperlink><w:hyperlink w:anchor="x"><w:r><w:t>here</w:t></w:r></w:hyperlink></w:p>
            <w:p><w:del w:id="1"><w:r><w:delText>gone</w:delText></w:r></w:del><w:ins w:id="2"><w:r><w:t>kept</w:t></w:r></w:ins><w:r><w:instrText>INCLUDEPICTURE "http://evil.example"</w:instrText></w:r><w:r><w:footnoteReference w:id="2"/></w:r></w:p>"#,
            r#"<Relationship Id="r1" Type="x/hyperlink" Target="https://example.com/a" TargetMode="External"/><Relationship Id="r2" Type="x/hyperlink" Target="javascript:alert(1)" TargetMode="External"/><Relationship Id="f" Type="x/footnotes" Target="footnotes.xml"/>"#,
            &[notes],
        ))
        .unwrap();
        let DocBlock::Paragraph { runs, .. } = &d.sections[0].blocks[0] else { panic!() };
        assert_eq!(runs[0], DocRun { href: Some("https://example.com/a".into()), ..run("site") });
        assert_eq!(runs[1], run("jshere"));
        let DocBlock::Paragraph { runs, .. } = &d.sections[0].blocks[1] else { panic!() };
        assert_eq!(runs[0].text, "kept[1]");
        assert_eq!(
            d.sections[0].footnotes,
            [DocBlock::Paragraph { align: DocAlign::Start, runs: vec![run("the note")] }]
        );
        assert_eq!(d.notes, [PreviewNote::new(PreviewNoteCode::DeletedText, 1)]);
    }

    #[test]
    fn tables_with_merged_cells() {
        let b = blocks(
            r#"<w:tbl><w:tr><w:tc><w:tcPr><w:gridSpan w:val="2"/></w:tcPr><w:p><w:r><w:t>wide</w:t></w:r></w:p></w:tc><w:tc><w:tcPr><w:vMerge w:val="restart"/></w:tcPr><w:p><w:r><w:t>tall</w:t></w:r></w:p></w:tc></w:tr>
            <w:tr><w:tc><w:p><w:r><w:t>a</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>b</w:t></w:r></w:p></w:tc><w:tc><w:tcPr><w:vMerge/></w:tcPr><w:p/></w:tc></w:tr></w:tbl>"#,
        );
        let DocBlock::Table { rows } = &b[0] else { panic!("{b:?}") };
        assert_eq!(rows.iter().map(Vec::len).collect::<Vec<_>>(), [2, 2]);
        assert_eq!((rows[0][0].colspan, rows[0][1].rowspan), (2, 2));
    }

    #[test]
    fn xxe_bombs_and_depth() {
        let part = |doc: &str| build(&[Part::new("word/document.xml", doc.as_bytes())]);
        let xxe = r#"<!DOCTYPE w [<!ENTITY x SYSTEM "file:///C:/Windows/win.ini">]><w:document><w:body><w:p><w:r><w:t>&x;</w:t></w:r></w:p></w:body></w:document>"#;
        let d = read(part(xxe)).unwrap();
        assert_eq!(d.sections[0].blocks, [DocBlock::Paragraph { align: DocAlign::Start, runs: vec![run("&x;")] }]);
        assert!(read(part(&format!("<w:document>{}", "<w:p>".repeat(100_000)))).is_err());
        let tables = format!(
            "<w:document>{}<w:p><w:r><w:t>x</w:t></w:r></w:p>{}</w:document>",
            "<w:tbl><w:tr><w:tc>".repeat(40),
            "</w:tc></w:tr></w:tbl>".repeat(40)
        );
        assert!(read(part(&tables)).unwrap().notes.iter().any(|n| n.code == PreviewNoteCode::Truncated));
        // 100 MB of text in a few hundred KB.
        assert_eq!(
            read(part(&format!("<w:document><w:p><w:r><w:t>{}", " ".repeat(100 << 20)))).err(),
            Some(FsErrorCode::TooLarge)
        );
        // More blocks than the cap.
        let many = format!("<w:document>{}</w:document>", "<w:p><w:r><w:t>x</w:t></w:r></w:p>".repeat(BLOCK_CAP + 10));
        let d = read(part(&many)).unwrap();
        assert_eq!(d.sections[0].blocks.len(), BLOCK_CAP);
        assert!(d.notes.iter().any(|n| n.code == PreviewNoteCode::Truncated));
    }

    #[test]
    fn a_table_of_merged_cells_is_bounded() {
        // Two million rows of one cell that continues the one above: each would look up.
        let rows = "<w:tr><w:tc><w:tcPr><w:vMerge/></w:tcPr></w:tc></w:tr>".repeat(1_000_000);
        let t0 = std::time::Instant::now();
        let d =
            read(build(&[Part::new("word/document.xml", format!("<w:document><w:tbl>{rows}</w:tbl></w:document>"))]));
        assert!(t0.elapsed() < std::time::Duration::from_secs(20), "{:?}", t0.elapsed());
        assert!(d.unwrap().notes.iter().any(|n| n.code == PreviewNoteCode::Truncated));
    }

    #[test]
    fn broken_documents() {
        assert_eq!(read(build(&[Part::new("other.xml", "x")])).err(), Some(FsErrorCode::Damaged));
        assert_eq!(read(b"hello".to_vec()).err(), Some(FsErrorCode::Damaged));
        // It breaks off: what came before shows, with a note.
        let d = read(docx("<w:p><w:r><w:t>first</w:t></w:r></w:p><w:p><w:r></w:x>", "", &[])).unwrap();
        assert!(d.notes.iter().any(|n| n.code == PreviewNoteCode::Truncated));
        let z = docx(r#"<w:p><w:r><w:t>x</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p/></w:tc></w:tr></w:tbl>"#, "", &[]);
        for i in (0..z.len()).step_by(2) {
            let mut bad = z.clone();
            bad[i] ^= 0x2A;
            let _ = read(bad);
        }
    }

    #[test]
    fn markers() {
        assert_eq!(marker("decimal", 12), "12.");
        assert_eq!(marker("lowerLetter", 27), "aa.");
        assert_eq!(marker("upperRoman", 1994), "MCMXCIV.");
        assert_eq!(marker("bullet", 3), "");
    }
}
