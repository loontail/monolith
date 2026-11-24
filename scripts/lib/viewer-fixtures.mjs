// Generated files for the viewer frames' live checks (W4-01): PDFs and static HTML pages,
// hostile and plain, written into a scratch project by `node scripts/frame-probe.mjs
// --fixtures <dir>`. Everything is made here from scratch; the one borrowed piece is a Foxit
// Type 1 font from pdfjs-dist (BSD-3-Clause), embedded in the hostile PDF so pdf.js parses a
// real font program around the FontMatrix payload.

import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

const enc = (s) => Buffer.from(s, "latin1");

/**
 * A PDF from its objects (1-based: objects[0] is `1 0 obj`). An object is a string, or
 * `{ dict, stream }` with a Buffer or string stream (its /Length is added).
 */
export function buildPdf(
  objects,
  { root: rootRef = "1 0 R", info = null } = {},
) {
  const parts = [enc("%PDF-1.7\n%\xe2\xe3\xcf\xd3\n")];
  let at = parts[0].length;
  const offsets = [];
  objects.forEach((o, i) => {
    offsets.push(at);
    let body;
    if (typeof o === "string") body = enc(`${i + 1} 0 obj\n${o}\nendobj\n`);
    else {
      const data = Buffer.isBuffer(o.stream) ? o.stream : enc(o.stream);
      const dict = o.dict.replace(/>>\s*$/u, ` /Length ${data.length} >>`);
      body = Buffer.concat([
        enc(`${i + 1} 0 obj\n${dict}\nstream\n`),
        data,
        enc("\nendstream\nendobj\n"),
      ]);
    }
    parts.push(body);
    at += body.length;
  });
  const xref = [`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`];
  for (const off of offsets)
    xref.push(`${String(off).padStart(10, "0")} 00000 n \n`);
  const trailer = `trailer\n<< /Size ${objects.length + 1} /Root ${rootRef}${info ? ` /Info ${info}` : ""} >>\nstartxref\n${at}\n%%EOF\n`;
  parts.push(enc(xref.join("") + trailer));
  return Buffer.concat(parts);
}

const esc = (s) => s.replace(/[\\()]/gu, (c) => `\\${c}`);

/** A plain document: `pages` pages of text, a web link on page 1 and a link to the last page. */
export function textPdf(pages = 3) {
  const objects = [];
  // 1 catalog, 2 pages, 3 font; pages from 4.
  const pageIds = [];
  objects.push("<< /Type /Catalog /Pages 2 0 R /PageMode /UseNone >>");
  objects.push(null);
  objects.push("<< /Type /Font /Subtype /Type1 /BaseFont /Times-Roman >>");
  for (let p = 1; p <= pages; p++) {
    const pageId = objects.length + 1;
    const contentId = pageId + 1;
    const linkIds = p === 1 ? [pageId + 2, pageId + 3] : [];
    pageIds.push(pageId);
    const lines = [
      `BT /F1 26 Tf 72 720 Td (${esc(`Viewer frames: page ${p} of ${pages}`)}) Tj ET`,
      `BT /F1 13 Tf 72 680 Td 18 TL`,
      ...[
        "This PDF is shown by pdf.js inside a viewer frame served from",
        "http://dardanus-view.localhost by the app's own WebView2 handler.",
        "The frame has no IPC: Tauri treats its origin as remote and refuses it.",
        `Searchable words on this page: alpha beta gamma page${p}.`,
      ].map((l) => `(${esc(l)}) Tj T*`),
      "ET",
      "0.2 0.4 0.8 rg 72 560 220 60 re f",
      "0.9 0.5 0.1 rg 320 560 220 60 re f",
    ];
    if (p === 1) {
      lines.push(
        "BT /F1 13 Tf 0 0 0.8 rg 72 520 Td (A web link: https://example.com/) Tj ET",
      );
      lines.push(
        `BT /F1 13 Tf 0 0 0.8 rg 72 495 Td (${esc(`Go to page ${pages}`)}) Tj ET`,
      );
    }
    const annots = linkIds.length
      ? ` /Annots [${linkIds.map((id) => `${id} 0 R`).join(" ")}]`
      : "";
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentId} 0 R${annots} >>`,
    );
    objects.push({ dict: "<< >>", stream: lines.join("\n") });
    if (p === 1) {
      objects.push(
        "<< /Type /Annot /Subtype /Link /Rect [72 515 330 532] /Border [0 0 0] /A << /S /URI /URI (https://example.com/) >> >>",
      );
      objects.push(
        `<< /Type /Annot /Subtype /Link /Rect [72 490 200 507] /Border [0 0 0] /Dest [__LAST__ /Fit] >>`,
      );
    }
  }
  objects[1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pages} >>`;
  const last = `${pageIds[pageIds.length - 1]} 0 R`;
  return buildPdf(
    objects.map((o) =>
      typeof o === "string" ? o.replace("__LAST__", last) : o,
    ),
  );
}

/** The segments of a .pfb file: [ascii, binary, trailer] lengths, for /Length1-3. */
function pfbLengths(pfb) {
  const lengths = [];
  let i = 0;
  while (i + 6 <= pfb.length && pfb[i] === 0x80 && pfb[i + 1] !== 3) {
    const len = pfb.readUInt32LE(i + 2);
    lengths.push(len);
    i += 6 + len;
  }
  return lengths;
}

/** The payload a vulnerable pdf.js (CVE-2024-4367, `isEvalSupported`) would have run. */
export const PAYLOAD =
  "window.__pwned='fontmatrix'; document.title='pwned'; parent.postMessage({v:1,type:'pwned'},'*');";

/**
 * A PDF that tries to run code: JavaScript in OpenAction, the document's name tree, a page's
 * open action, a link and a form field; a Launch action; and a Type 1 font whose FontMatrix
 * carries the CVE-2024-4367 payload, drawn with a pattern fill (the glyph-path route).
 */
export function hostilePdf() {
  const require = createRequire(
    join(root, "apps", "desktop", "src-viewers", "package.json"),
  );
  const pfb = readFileSync(
    join(
      dirname(require.resolve("pdfjs-dist/package.json")),
      "standard_fonts",
      "FoxitSerif.pfb",
    ),
  );
  const [l1 = 0, l2 = 0, l3 = 0] = pfbLengths(pfb);
  const js = (where) =>
    `(window.__pwned='${where}'; app.alert\\('${where}'\\); this.submitForm\\('http://127.0.0.1:9/${where}'\\);)`;
  const content = [
    "BT /F1 22 Tf 72 720 Td (Hostile PDF: none of its code may run.) Tj ET",
    "BT /F1 12 Tf 72 690 Td (OpenAction, names, page, link and field JavaScript; a Launch action;) Tj ET",
    "BT /F1 12 Tf 72 672 Td (and a FontMatrix payload drawn with a pattern fill.) Tj ET",
    "/Pattern cs /P0 scn",
    "BT /F2 40 Tf 72 560 Td (FONTMATRIX) Tj ET",
    "0 g BT /F2 28 Tf 72 500 Td (plain fill) Tj ET",
    "BT /F1 14 Tf 0 0 0.8 rg 72 440 Td (A JavaScript link) Tj ET",
  ].join("\n");
  const objects = [
    // 1 catalog
    `<< /Type /Catalog /Pages 2 0 R /OpenAction 10 0 R /Names << /JavaScript << /Names [(boot) 11 0 R] >> >> /AcroForm << /Fields [12 0 R] >> >>`,
    // 2 pages
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    // 3 page
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R /F2 6 0 R >> /Pattern << /P0 9 0 R >> >> /Contents 4 0 R /AA << /O 13 0 R >> /Annots [14 0 R 12 0 R 15 0 R] >>`,
    // 4 content
    { dict: "<< >>", stream: content },
    // 5 a standard font
    "<< /Type /Font /Subtype /Type1 /BaseFont /Times-Roman >>",
    // 6 the payload font
    `<< /Type /Font /Subtype /Type1 /BaseFont /FoxitSerif /FirstChar 32 /LastChar 126 /FontDescriptor 7 0 R /FontMatrix [0.001 0 0 0.001 0 (0\\); ${esc(PAYLOAD)} //)] >>`,
    // 7 descriptor
    "<< /Type /FontDescriptor /FontName /FoxitSerif /Flags 34 /FontBBox [-200 -250 1200 950] /ItalicAngle 0 /Ascent 900 /Descent -220 /CapHeight 700 /StemV 80 /FontFile 8 0 R >>",
    // 8 font program
    { dict: `<< /Length1 ${l1} /Length2 ${l2} /Length3 ${l3} >>`, stream: pfb },
    // 9 shading pattern
    "<< /PatternType 2 /Shading << /ShadingType 2 /ColorSpace /DeviceRGB /Coords [72 0 540 0] /Function << /FunctionType 2 /Domain [0 1] /C0 [0.9 0.1 0.1] /C1 [0.1 0.2 0.9] /N 1 >> /Extend [true true] >> >>",
    // 10 OpenAction, chained to a Launch
    `<< /S /JavaScript /JS ${js("openaction")} /Next << /S /Launch /F (calc.exe) >> >>`,
    // 11 document-level script
    `<< /S /JavaScript /JS ${js("names")} >>`,
    // 12 a text field with keystroke and format scripts
    `<< /Type /Annot /Subtype /Widget /FT /Tx /T (field) /V (x) /Rect [72 380 300 400] /P 3 0 R /AA << /K << /S /JavaScript /JS ${js("keystroke")} >> /F << /S /JavaScript /JS ${js("format")} >> /Fo << /S /JavaScript /JS ${js("focus")} >> >> >>`,
    // 13 page open action
    `<< /S /JavaScript /JS ${js("pageopen")} >>`,
    // 14 a JavaScript link
    `<< /Type /Annot /Subtype /Link /Rect [72 435 260 452] /Border [0 0 0] /A << /S /JavaScript /JS ${js("link")} >> >>`,
    // 15 a javascript: URI link
    `<< /Type /Annot /Subtype /Link /Rect [300 435 500 452] /Border [0 0 0] /A << /S /URI /URI (javascript:window.__pwned='uri') >> >>`,
  ];
  return buildPdf(objects);
}

/**
 * A valid PDF of about `bytes` bytes: one page of text and an unreferenced padding stream
 * (the 100 MB transfer and the capability-URL route above 64 MiB).
 */
export function bigPdf(bytes) {
  const pad = Buffer.alloc(Math.max(0, bytes - 2000), 0x20);
  return buildPdf([
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
    {
      dict: "<< >>",
      stream: `BT /F1 24 Tf 72 700 Td (${esc(`A large PDF: ${Math.round(bytes / 1048576)} MiB`)}) Tj ET`,
    },
    "<< /Type /Font /Subtype /Type1 /BaseFont /Times-Roman >>",
    { dict: "<< >>", stream: pad },
  ]);
}

/** A PNG of `w` x `h` with a diagonal gradient. */
export function png(w = 96, h = 64) {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf) => {
    let c = 0xffffffff;
    for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(body));
    return Buffer.concat([len, body, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 3 + 1)] = 0;
    for (let x = 0; x < w; x++) {
      const o = y * (w * 3 + 1) + 1 + x * 3;
      raw[o] = 40 + Math.round((x / w) * 180);
      raw[o + 1] = 90 + Math.round((y / h) * 120);
      raw[o + 2] = 200;
    }
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

export const SITE_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>Static preview</title>
  <link rel="stylesheet" href="css/site.css">
</head>
<body>
  <header><img src="img/logo.png" alt="logo" width="96" height="64"><h1>A static page</h1></header>
  <main>
    <p>Its style sheet, this picture and its background come from the same folder, read through the path guard.</p>
    <p class="remote">A remote image stays out: <img src="https://example.com/remote.png" alt="remote"></p>
    <p>A link keeps its text: <a href="https://example.com/docs">example.com/docs</a>; <a href="#end">jump to the end</a>.</p>
    <table><tr><th>Format</th><th>Viewer</th></tr><tr><td>PDF</td><td>pdf.js in a frame</td></tr><tr><td>HTML</td><td>static, no scripts</td></tr></table>
    <p id="end">The end.</p>
  </main>
</body>
</html>
`;

export const SITE_CSS = `body { font: 15px/1.5 Georgia, serif; margin: 0; color: #222; background: #fafaf7 url(../img/logo.png) no-repeat right 24px top 24px; }
header { display: flex; gap: 16px; align-items: center; padding: 16px 32px; background: #233; color: #fff; }
h1 { margin: 0; font: 600 24px system-ui, sans-serif; }
main { padding: 8px 32px; max-width: 720px; }
table { border-collapse: collapse; margin: 12px 0; }
td, th { border: 1px solid #bbb; padding: 4px 10px; }
th { background: #e8eef0; }
.remote img { outline: 2px dashed #c33; min-width: 40px; min-height: 20px; }
`;

/** The marker a script of the hostile page would leave. */
export const HTML_MARK = "pwned";

export const HOSTILE_HTML = `<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <title>hostile</title>
  <meta http-equiv="refresh" content="1;url=https://example.com/refresh">
  <base href="https://example.com/">
  <link rel="dns-prefetch" href="//example.net">
  <link rel="preconnect" href="https://example.org">
  <link rel="stylesheet" href="https://example.com/remote.css">
  <script>document.title = '${HTML_MARK}'; parent.postMessage({ v: 1, type: '${HTML_MARK}' }, '*'); fetch('http://ipc.localhost/app_info', { method: 'POST' });</script>
  <script src="https://example.com/remote.js"></script>
  <style>body { font: 16px system-ui; padding: 24px; } .bad { background: url(https://example.com/bg.png); }</style>
</head>
<body onload="document.title='${HTML_MARK}'">
  <h1>Hostile static page</h1>
  <p>Every script here would change the title to "${HTML_MARK}"; the view must show this text and run none of them.</p>
  <img src="https://example.com/pixel.gif" onerror="document.title='${HTML_MARK}'" alt="remote">
  <img src="x" onerror="document.title='${HTML_MARK}'" alt="broken">
  <p><a href="javascript:document.title='${HTML_MARK}'">a javascript: link</a> · <a href="https://example.com/" target="_top">a web link</a></p>
  <form action="https://example.com/post" method="post"><input name="q" value="x"><button>Send</button></form>
  <iframe src="https://example.com/"></iframe>
  <object data="https://example.com/x.swf"></object>
  <svg width="120" height="40"><script>document.title='${HTML_MARK}'</script><a href="javascript:document.title='${HTML_MARK}'"><text x="4" y="24">svg link</text></a></svg>
  <div class="bad">a remote background</div>
</body>
</html>
`;
