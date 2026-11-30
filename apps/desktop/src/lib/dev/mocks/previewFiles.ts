// DEV ONLY. Files of the mock project for the preview viewers: a chart and a logo
// (SVG, the logo with a script that must never run), a guide in Markdown with formulas and
// images, JSON, CSV, a log with ANSI colours and a few bytes of a binary. Placeholders only;
// nothing here touches a disk. Images load from `data:` addresses in the mocks (the real app
// uses `monolith-fs`).

import { LANDSCAPE_BYTES, TUNE_BYTES } from './previewMedia';

const CHART = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360">
<rect width="640" height="360" fill="none"/>
<g fill="#3b82f6">${[120, 210, 160, 280, 240, 310, 190]
  .map((h, i) => `<rect x="${40 + i * 84}" y="${330 - h}" width="56" height="${h}" rx="6"/>`)
  .join('')}</g>
<path d="M40 330H620" stroke="#94a3b8" stroke-width="2"/>
</svg>`;

/** An SVG with a script: shown as a picture, its script never runs. */
const LOGO = `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256">
<script>document.title = 'svg script ran'</script>
<circle cx="128" cy="128" r="112" fill="#10b981"/>
<path d="M78 132l34 34 66-74" fill="none" stroke="#fff" stroke-width="22" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`;

const GUIDE = `# Previews

This guide shows the **Markdown viewer**: formulas, tables and local images.

The energy of a body at rest is $E = mc^2$, and the area under $x^2$ from 0 to 1 is

$$\\int_0^1 x^2\\,dx = \\frac{1}{3}$$

![The weekly chart](chart.png)

A remote image stays text: ![remote](https://example.com/remote.png)

| Viewer | Files |
|---|---|
| Image | PNG, JPEG, GIF, WebP, SVG |
| Data | JSON, CSV |
| Logs | \`.log\`, JSON Lines |

- [x] images
- [ ] PDFs (later)
`;

const JSON_TEXT = JSON.stringify(
  {
    name: 'monolith-previews',
    version: '0.1.0',
    viewers: ['image', 'svg', 'video', 'audio', 'markdown', 'json', 'table', 'lines', 'hex'],
    limits: { jsonMegabytes: 50, rangePartKiB: 1024, wholeBodyMiB: 32 },
    nested: {
      deep: {
        deeper: { value: true, items: Array.from({ length: 12 }, (_, i) => ({ id: i, ok: i % 3 !== 0 })) },
      },
    },
    nothing: null,
  },
  null,
  2,
);

const CSV = [
  'id,name,kind,size_kb,updated',
  ...Array.from(
    { length: 240 },
    (_, i) =>
      `${i + 1},file-${String(i + 1).padStart(3, '0')},${['image', 'log', 'json', 'csv'][i % 4]},${(i * 37) % 900},2026-11-${String((i % 24) + 1).padStart(2, '0')}`,
  ),
].join('\n');

const LOG = Array.from({ length: 400 }, (_, i) => {
  const level =
    i % 17 === 0
      ? '\u001b[31mERROR\u001b[0m'
      : i % 5 === 0
        ? '\u001b[33mWARN\u001b[0m '
        : '\u001b[32mINFO\u001b[0m ';
  return `2026-11-24T10:${String(Math.floor(i / 60) % 60).padStart(2, '0')}:${String(i % 60).padStart(2, '0')} ${level} \u001b[2mworker-${i % 4}\u001b[0m request ${i} served in ${(i * 13) % 250} ms`;
}).join('\n');

/** A few hundred bytes of a made-up binary (a header, a table, some text). */
const BINARY = (() => {
  const bytes: number[] = [0x7f, 0x44, 0x52, 0x44, 0x01, 0x00, 0x02, 0x00];
  for (let i = 0; i < 120; i++) bytes.push((i * 37) & 0xff);
  for (const ch of 'previews:image,svg,media,markdown,json,csv,lines,hex') bytes.push(ch.charCodeAt(0));
  for (let i = 0; i < 200; i++) bytes.push(i & 0xff);
  return String.fromCharCode(...bytes);
})();

/** Text of the files, by path in the mock project (binary files as one char per byte). */
export const PREVIEW_FILES: Readonly<Record<string, string | null>> = {
  'docs/previews': null,
  'docs/previews/chart.png': CHART,
  'docs/previews/logo.svg': LOGO,
  'docs/previews/guide.md': GUIDE,
  'docs/previews/package.json': JSON_TEXT,
  'docs/previews/files.csv': CSV,
  'docs/previews/server.log': LOG,
  'docs/previews/tool.bin': BINARY,
  // A page for the browser pane.
  'docs/previews/page.html': '<!doctype html><title>Benchmark report</title><h1>Benchmark report</h1>',
  // The core's answers for these are in previewDocs.ts; the text is never shown.
  'docs/previews/budget.xlsx': 'PK budget',
  'docs/previews/people.sqlite': 'SQLite format 3 people',
  'docs/previews/billing.sqlite': 'SQLite format 3 billing',
  'docs/previews/events.parquet': 'PAR1 events',
  'docs/previews/source.zip': 'PK source',
  // A zip of encrypted entries: any password but `wrong` opens them.
  'docs/previews/secret.zip': 'PK secret',
  'docs/previews/tool.jar': 'PK tool',
  'docs/previews/backup.7z': '7z backup',
  // A 7z with an encrypted header: any password but `wrong` opens it.
  'docs/previews/vault.7z': '7z vault',
  'docs/previews/plan.docx': 'PK plan',
  'docs/previews/review.pptx': 'PK review',
  'docs/previews/old.doc': 'old document',
  'docs/previews/locked.docx': 'locked',
  'docs/previews/book.epub': 'PK book',
  'docs/previews/weekly.ipynb': '{"cells":[]}',
  'docs/previews/sans.ttf': 'font',
  'docs/previews/scan.tiff': CHART,
  'docs/previews/ci.yaml': 'name: ci\n',
  // What the player plays (previewMedia.ts; the text only gives the size), and what the viewer
  // frames show: without the core's viewer origin the mocks show their state (frames not available).
  'docs/previews/intro.mp4': 'mp4'.padEnd(LANDSCAPE_BYTES, '.'),
  'docs/previews/theme.wav': 'RIFF'.padEnd(TUNE_BYTES, '.'),
  // A video the player may not take, and does not here: the page of a file that cannot be shown.
  'docs/previews/clip.mkv': 'MKV'.padEnd(43_120, '.'),
  'docs/previews/spec.pdf': '%PDF-1.7',
  'docs/previews/bracket.stl': 'solid bracket\nendsolid bracket\n',
  'docs/previews/part.step': 'ISO-10303-21;',
  // What no viewer reads: a FreeCAD model (a ZIP inside) and bytes of no known kind.
  'docs/previews/bracket.FCStd': 'PK freecad',
  'docs/previews/capture.dat': BINARY,
};

/** `data:` addresses for the mock images (the real app serves them through `monolith-fs`). */
export function mockImageUrl(path: string): string | null {
  const text = PREVIEW_FILES[path];
  if (typeof text !== 'string' || !/\.(png|svg|tiff)$/u.test(path)) return null;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(text)}`;
}
