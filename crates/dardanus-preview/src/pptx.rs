//! Presentations (PPTX) as an outline: per slide its title, text, tables, pictures and the
//! speaker's notes. Positions, themes, charts and animations are not kept; remote pictures and
//! linked media are never loaded.

use std::collections::HashMap;

use dardanus_core::preview::{DocAlign, DocBlock, DocCell, DocRun, DocSection, DocumentFormat, DocumentPreview};
use dardanus_core::workspace::FsErrorCode;

use crate::Result;
use crate::docx::{Budget, core_properties, finish_rows, has_macros, link_address, main_part, marker, push_run};
use crate::package::{Package, Rel};
use crate::xml::{Tag, Tok, Xml};

const SLIDE_CAP: usize = 1000;

pub fn read(bytes: Vec<u8>) -> Result<DocumentPreview> {
    crate::guarded(|| {
        let p = Package::open(bytes)?;
        let main = main_part(&p, "ppt/presentation.xml");
        let text = p.xml(&main)?.ok_or(FsErrorCode::Damaged)?;
        let rels = p.rels(&main)?;
        let mut parts: Vec<String> = Vec::new();
        let mut x = Xml::new(&text);
        while let Some(t) = x.next()? {
            if let Tok::Start(t) = t
                && t.name() == "sldId"
                && let Some(r) = t.attr_ns("id").and_then(|id| rels.get(&id))
                && r.kind == "slide"
                && !r.external
            {
                parts.push(r.target.clone());
            }
        }
        let mut b = Budget::new();
        if parts.len() > SLIDE_CAP {
            parts.truncate(SLIDE_CAP);
            b.truncated = true;
        }
        let mut sections = Vec::new();
        for part in &parts {
            if b.full() {
                b.truncated = true;
                break;
            }
            match slide(&p, part, &mut b) {
                Ok(s) => sections.push(s),
                // The package's budget is spent: the rest is not shown.
                Err(FsErrorCode::TooLarge) => {
                    b.truncated = true;
                    break;
                }
                Err(_) => {
                    b.unreadable += 1;
                    sections.push(DocSection::default());
                }
            }
        }
        let (title, author) = core_properties(&p);
        Ok(DocumentPreview { format: DocumentFormat::Pptx, title, author, sections, notes: b.notes(has_macros(&p)) })
    })
}

fn slide(p: &Package, part: &str, b: &mut Budget) -> Result<DocSection> {
    let text = p.xml(part)?.ok_or(FsErrorCode::Damaged)?;
    let rels = p.rels(part)?;
    let mut r = Reader { rels: &rels, b, notes: false, section: DocSection::default() };
    r.run(&text)?;
    let mut section = r.section;
    if let Some(n) = rels.values().find(|r| r.kind == "notesSlide" && !r.external)
        && let Ok(Some(text)) = p.xml(&n.target)
    {
        let none = HashMap::new();
        let mut r = Reader { rels: &none, b, notes: true, section: DocSection::default() };
        let _ = r.run(&text);
        section.footnotes = r.section.blocks;
    }
    Ok(section)
}

struct Reader<'a> {
    rels: &'a HashMap<String, Rel>,
    b: &'a mut Budget,
    /// Reading a notes page: only its text body counts.
    notes: bool,
    section: DocSection,
}

#[derive(Default)]
struct Shape {
    /// The placeholder type ("title", "body", …); `None` is a plain text box.
    holder: Option<String>,
}

#[derive(Default)]
struct Para {
    level: u8,
    align: DocAlign,
    numbered: bool,
    runs: Vec<DocRun>,
}

fn flag(t: &Tag<'_>, k: &str) -> bool {
    matches!(t.attr(k).as_deref(), Some("1" | "true"))
}

fn plain(runs: &[DocRun]) -> String {
    runs.iter().map(|r| r.text.as_str()).collect::<String>().trim().to_string()
}

impl Reader<'_> {
    fn run(&mut self, text: &str) -> Result<()> {
        let mut x = Xml::new(text);
        let mut shape = Shape::default();
        let mut para: Option<Para> = None;
        let mut look = DocRun::default();
        let mut in_text = false;
        let mut alt = String::new();
        let mut size = (0u32, 0u32);
        // A table: rows, the row, the cell.
        let mut rows: Option<Vec<Vec<DocCell>>> = None;
        let mut row: Vec<DocCell> = Vec::new();
        let mut cell: Option<DocCell> = None;
        let mut covered = false;
        let mut counters = [0u32; 10];
        while let Some(t) = x.next()? {
            if self.b.full() {
                self.b.truncated = true;
                return Ok(());
            }
            match t {
                Tok::Text(t) => {
                    if in_text && let Some(p) = &mut para {
                        let t = self.b.take(&t);
                        push_run(&mut p.runs, &look, &t);
                    }
                }
                Tok::Start(t) => match t.name() {
                    "sld" => self.section.hidden = t.attr("show").as_deref() == Some("0"),
                    "Fallback" | "transition" | "timing" | "extLst" => x.skip()?,
                    "sp" | "graphicFrame" | "pic" => {
                        shape = Shape::default();
                        counters = [0; 10];
                        size = (0, 0);
                        alt.clear();
                    }
                    "cNvPr" => alt = t.attr("descr").unwrap_or_default(),
                    "ph" => shape.holder = Some(t.attr("type").unwrap_or_else(|| "body".to_string())),
                    "ext" if t.attr("cx").is_some() => {
                        let px = |k: &str| {
                            t.attr(k).and_then(|v| v.parse::<u64>().ok()).map_or(0, |e| (e / 9525).min(4000) as u32)
                        };
                        size = (px("cx"), px("cy"));
                    }
                    // Charts and diagrams keep their data elsewhere.
                    "chart" | "relIds" if t.attr_ns("id").is_some() || t.attr_ns("dm").is_some() => {
                        self.b.not_shown += 1
                    }
                    "blip" => {
                        let embed = t.attr("embed");
                        let linked = embed.is_none();
                        let found =
                            embed.or_else(|| t.attr("link")).and_then(|id| self.rels.get(&id)).cloned().map(|mut r| {
                                r.external |= linked;
                                r
                            });
                        if !self.notes
                            && let Some(block) = self.b.image(found.as_ref(), std::mem::take(&mut alt), size)
                        {
                            self.emit(block);
                        }
                    }
                    "tbl" => rows = Some(Vec::new()),
                    "tr" => row.clear(),
                    "tc" => {
                        let span = |k: &str| t.attr(k).and_then(|v| v.parse::<u32>().ok()).unwrap_or(1).clamp(1, 64);
                        covered = flag(&t, "hMerge") || flag(&t, "vMerge");
                        cell =
                            Some(DocCell { blocks: Vec::new(), colspan: span("gridSpan"), rowspan: span("rowSpan") });
                    }
                    "p" => para = Some(Para::default()),
                    "pPr" => {
                        if let Some(p) = &mut para {
                            p.level = t.attr("lvl").and_then(|v| v.parse().ok()).unwrap_or(0).min(8);
                            p.align = match t.attr("algn").as_deref() {
                                Some("ctr") => DocAlign::Center,
                                Some("r") => DocAlign::End,
                                _ => DocAlign::Start,
                            };
                        }
                    }
                    "buAutoNum" => {
                        if let Some(p) = &mut para {
                            p.numbered = true;
                        }
                    }
                    "r" | "fld" => look = DocRun::default(),
                    "rPr" => {
                        look.bold = flag(&t, "b");
                        look.italic = flag(&t, "i");
                        look.underline = t.attr("u").is_some_and(|u| u != "none");
                        look.strike = t.attr("strike").is_some_and(|s| s != "noStrike");
                    }
                    "hlinkClick" => {
                        look.href = t
                            .attr_ns("id")
                            .and_then(|id| self.rels.get(&id))
                            .filter(|r| r.external)
                            .and_then(|r| link_address(&r.target));
                    }
                    "t" => in_text = true,
                    "br" => {
                        if let Some(p) = &mut para {
                            push_run(&mut p.runs, &DocRun::default(), "\n");
                        }
                    }
                    _ => {}
                },
                Tok::End(n) => match n.as_str() {
                    "t" => in_text = false,
                    "p" => {
                        if let Some(p) = para.take() {
                            self.paragraph(&shape, p, &mut cell, &mut counters);
                        }
                    }
                    "tc" => {
                        let room = self.b.block();
                        if let Some(mut c) = cell.take()
                            && row.len() < 256
                            && room
                        {
                            if covered {
                                c.rowspan = 0;
                            }
                            row.push(c);
                        }
                    }
                    "tr" => {
                        if let Some(r) = &mut rows
                            && !row.is_empty()
                            && self.b.block()
                        {
                            r.push(std::mem::take(&mut row));
                        }
                    }
                    "tbl" => {
                        if let Some(r) = rows.take() {
                            self.emit(DocBlock::Table { rows: finish_rows(r) });
                        }
                    }
                    _ => {}
                },
            }
        }
        Ok(())
    }

    fn emit(&mut self, block: DocBlock) {
        if self.b.block() {
            self.section.blocks.push(block);
        }
    }

    fn paragraph(&mut self, shape: &Shape, p: Para, cell: &mut Option<DocCell>, counters: &mut [u32; 10]) {
        if let Some(c) = cell {
            if self.b.block() {
                c.blocks.push(DocBlock::Paragraph { align: p.align, runs: p.runs });
            }
            return;
        }
        let holder = shape.holder.as_deref();
        if matches!(holder, Some("dt" | "ftr" | "sldNum" | "hdr" | "sldImg")) || (self.notes && holder != Some("body"))
        {
            return;
        }
        let text = plain(&p.runs);
        if text.is_empty() {
            return;
        }
        if matches!(holder, Some("title" | "ctrTitle")) && !self.notes {
            let title = self.section.title.get_or_insert_with(String::new);
            if !title.is_empty() {
                title.push(' ');
            }
            title.push_str(&text);
            return;
        }
        let level = usize::from(p.level);
        let mut mark = String::new();
        if p.numbered {
            counters[level] += 1;
            counters[level + 1..].fill(0);
            mark = marker("decimal", counters[level]);
        }
        let list = p.numbered || (matches!(holder, Some("body" | "obj")) && !self.notes);
        self.emit(if list {
            DocBlock::ListItem { level: p.level, marker: mark, runs: p.runs }
        } else {
            DocBlock::Paragraph { align: p.align, runs: p.runs }
        });
    }
}

#[cfg(test)]
pub(crate) mod fixture {
    use crate::zip::fixture::{Part, build};

    pub fn pptx(slides: &[&str], extra: &[Part]) -> Vec<u8> {
        let ids: String = (0..slides.len()).map(|i| format!(r#"<p:sldId id="{}" r:id="rId{i}"/>"#, 256 + i)).collect();
        let rels: String = (0..slides.len())
            .map(|i| format!(r#"<Relationship Id="rId{i}" Type="x/slide" Target="slides/slide{i}.xml"/>"#))
            .collect();
        let mut parts = vec![
            Part::new(
                "_rels/.rels",
                r#"<Relationships><Relationship Id="r" Type="x/officeDocument" Target="ppt/presentation.xml"/></Relationships>"#,
            ),
            Part::new(
                "ppt/presentation.xml",
                format!("<p:presentation><p:sldIdLst>{ids}</p:sldIdLst></p:presentation>"),
            ),
            Part::new("ppt/_rels/presentation.xml.rels", format!("<Relationships>{rels}</Relationships>")),
        ];
        for (i, s) in slides.iter().enumerate() {
            parts.push(Part::new(&format!("ppt/slides/slide{i}.xml"), s.as_bytes()));
        }
        parts.extend_from_slice(extra);
        build(&parts)
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use dardanus_core::preview::{PreviewNote, PreviewNoteCode};

    use super::fixture::pptx;
    use super::*;
    use crate::zip::fixture::Part;

    const SLIDE: &str = r#"<p:sld><p:cSld><p:spTree>
      <p:sp><p:nvSpPr><p:cNvPr id="2"/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:txBody><a:p><a:r><a:t>Quarter</a:t></a:r></a:p></p:txBody></p:sp>
      <p:sp><p:nvSpPr><p:nvPr><p:ph idx="1"/></p:nvPr></p:nvSpPr><p:txBody><a:p><a:r><a:rPr b="1"/><a:t>First</a:t></a:r></a:p><a:p><a:pPr lvl="1"/><a:r><a:t>nested</a:t></a:r></a:p><a:p><a:pPr><a:buAutoNum type="arabicPeriod"/></a:pPr><a:r><a:t>counted</a:t></a:r></a:p></p:txBody></p:sp>
      <p:sp><p:txBody><a:p><a:r><a:rPr><a:hlinkClick r:id="l"/></a:rPr><a:t>box</a:t></a:r></a:p></p:txBody></p:sp>
      <p:sp><p:nvSpPr><p:nvPr><p:ph type="sldNum"/></p:nvPr></p:nvSpPr><p:txBody><a:p><a:fld><a:t>7</a:t></a:fld></a:p></p:txBody></p:sp>
      <p:pic><p:nvPicPr><p:cNvPr descr="photo"/></p:nvPicPr><p:blipFill><a:blip r:embed="i"/></p:blipFill></p:pic>
      <p:pic><p:blipFill><a:blip r:link="o"/></p:blipFill></p:pic>
      <p:graphicFrame><a:tbl><a:tr><a:tc gridSpan="2"><a:txBody><a:p><a:r><a:t>wide</a:t></a:r></a:p></a:txBody></a:tc><a:tc hMerge="1"><a:txBody><a:p/></a:txBody></a:tc></a:tr></a:tbl></p:graphicFrame>
    </p:spTree></p:cSld></p:sld>"#;

    const RELS: &str = r#"<Relationships><Relationship Id="i" Type="x/image" Target="../media/a.png"/><Relationship Id="o" Type="x/image" Target="https://track.example/p.png" TargetMode="External"/><Relationship Id="l" Type="x/hyperlink" Target="https://example.com" TargetMode="External"/><Relationship Id="n" Type="x/notesSlide" Target="../notesSlides/n.xml"/></Relationships>"#;
    const NOTES: &str = r#"<p:notes><p:sp><p:nvPr><p:ph type="sldImg"/></p:nvPr></p:sp><p:sp><p:nvPr><p:ph type="body"/></p:nvPr><p:txBody><a:p><a:r><a:t>say this</a:t></a:r></a:p></p:txBody></p:sp></p:notes>"#;

    #[test]
    fn a_slide_as_an_outline() {
        let d = read(pptx(
            &[
                SLIDE,
                r#"<p:sld show="0"><p:sp><p:txBody><a:p><a:r><a:t>later</a:t></a:r></a:p></p:txBody></p:sp></p:sld>"#,
            ],
            &[Part::new("ppt/slides/_rels/slide0.xml.rels", RELS), Part::new("ppt/notesSlides/n.xml", NOTES)],
        ))
        .unwrap();
        assert_eq!(d.sections.len(), 2);
        let s = &d.sections[0];
        assert_eq!(s.title.as_deref(), Some("Quarter"));
        let kinds: Vec<String> = s
            .blocks
            .iter()
            .map(|b| match b {
                DocBlock::ListItem { level, marker, runs } => format!("li{level}{marker}{}", plain(runs)),
                DocBlock::Paragraph { runs, .. } => {
                    format!("p:{}{}", plain(runs), runs[0].href.as_deref().unwrap_or(""))
                }
                DocBlock::Image { part, alt, .. } => format!("img:{part}:{alt}"),
                DocBlock::RemoteImage { address } => format!("remote:{address}"),
                DocBlock::Table { rows } => format!("table:{}x{}", rows.len(), rows[0].len()),
                other => format!("{other:?}"),
            })
            .collect();
        assert_eq!(
            kinds,
            [
                "li0First",
                "li1nested",
                "li01.counted",
                "p:boxhttps://example.com",
                "img:ppt/media/a.png:photo",
                "remote:https://track.example/p.png",
                "table:1x1"
            ]
        );
        assert_eq!(s.footnotes.len(), 1);
        assert!(d.sections[1].hidden);
        assert_eq!(d.notes, [PreviewNote::new(PreviewNoteCode::RemoteBlocked, 1)]);
    }

    #[test]
    fn broken_presentations() {
        let d = read(pptx(&["<p:sld><p:sp></p:x>", "<p:sld/>"], &[])).unwrap();
        assert_eq!(d.sections.len(), 2);
        assert!(d.notes.iter().any(|n| n.code == PreviewNoteCode::Unreadable));
        let slides = vec!["<p:sld/>"; SLIDE_CAP + 5];
        let d = read(pptx(&slides, &[])).unwrap();
        assert_eq!(d.sections.len(), SLIDE_CAP);
        assert!(d.notes.iter().any(|n| n.code == PreviewNoteCode::Truncated));
        assert_eq!(read(b"x".to_vec()).err(), Some(FsErrorCode::Damaged));
        // One slide of 40 MB under 20 names: the package's budget ends it.
        let mut parts = vec![Part::new("ppt/slides/slide0.xml", vec![b' '; 40 << 20])];
        for i in 1..20 {
            let mut q = Part::new(&format!("ppt/slides/slide{i}.xml"), Vec::new());
            q.same_as = Some(0);
            parts.push(q);
        }
        let ids: String = (0..20).map(|i| format!(r#"<p:sldId r:id="rId{i}"/>"#)).collect();
        let rels: String = (0..20)
            .map(|i| format!(r#"<Relationship Id="rId{i}" Type="x/slide" Target="slides/slide{i}.xml"/>"#))
            .collect();
        parts.push(Part::new("ppt/presentation.xml", format!("<p>{ids}</p>")));
        parts.push(Part::new("ppt/_rels/presentation.xml.rels", format!("<R>{rels}</R>")));
        let d = read(crate::zip::fixture::build(&parts)).unwrap();
        assert!(d.notes.iter().any(|n| n.code == PreviewNoteCode::Truncated));
    }
}
