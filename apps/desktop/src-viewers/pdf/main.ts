// The PDF viewer page. pdf.js 6.5.438, pinned, runs here,
// in a frame of the viewer origin with no IPC; the parent sends the bytes (transferred) or,
// above 64 MiB, a capability URL for this one file, and commands from its toolbar.
//
// Hostile PDFs: pdf.js 6 has no eval path at all (glyphs are Path2D objects; no
// `new Function` or `eval` in its build, which scripts/build.mjs checks), `isEvalSupported`
// is off anyway for any build that brings it back, and this page's CSP has no
// `'unsafe-eval'`, so the FontMatrix injection of CVE-2024-4367 cannot run. PDF JavaScript
// never runs: no scripting manager, no QuickJS sandbox in the build, XFA off. Links open
// nothing here: a click on a web or mail link asks the parent, which shows its link dialog.
// Fonts: the embedded ones, the Foxit standard fonts (BSD-3) and system fonts; no Liberation
// fonts are bundled (GPL-2.0 with a font exception).

import * as pdfjsLib from 'pdfjs-dist';
import 'pdfjs-dist/web/pdf_viewer.css';
import '../../src/styles/tokens.css';
import '../../src/styles/scrollbars.css';
import './viewer.css';
import {
  followScrollbars,
  forwardShortcuts,
  listen,
  send,
  type Command,
  type DarkPalette,
  type DocError,
  type FindResult,
  type Theme,
  type ToFrame,
  type ViewState,
} from '../shared/frame';
import { Thumbnails } from './thumbs';

(globalThis as { pdfjsLib?: unknown }).pdfjsLib = pdfjsLib;
const { EventBus, PDFFindController, PDFLinkService, PDFViewer, LinkTarget } =
  await import('pdfjs-dist/web/pdf_viewer.mjs');

const ASSETS = '/pdf/pdfjs/';
/** fsproto's Range parts (a capability URL answers at most 1 MiB per request). */
const PART = 1 << 20;

pdfjsLib.GlobalWorkerOptions.workerSrc = `${ASSETS}pdf.worker.min.mjs`;

const container = document.getElementById('viewerContainer') as HTMLDivElement;
const thumbsEl = document.getElementById('thumbs') as HTMLElement;
const eventBus = new EventBus();
const linkService = new PDFLinkService({ eventBus, externalLinkTarget: LinkTarget.NONE });
const findController = new PDFFindController({ eventBus, linkService, updateMatchesCountOnProgress: true });
const viewer = new PDFViewer({
  container,
  eventBus,
  linkService,
  findController,
  textLayerMode: 1,
  annotationMode: pdfjsLib.AnnotationMode.ENABLE,
  annotationEditorMode: pdfjsLib.AnnotationEditorType.DISABLE,
  imageResourcesPath: `${ASSETS}images/`,
  maxCanvasPixels: 2 ** 25,
});
linkService.setViewer(viewer);
const thumbs = new Thumbnails(thumbsEl, (page) => {
  viewer.currentPageNumber = page;
});

type Loading = ReturnType<typeof pdfjsLib.getDocument>;
type Pdf = Awaited<Loading['promise']>;

let doc = 0;
let task: Loading | null = null;
let pdf: Pdf | null = null;
let answerPassword: ((password: string) => void) | null = null;
/** Where to open the next document (its last page and zoom). */
let pendingState: ViewState | null = null;

/** Reads a capability URL in parts of at most 1 MiB, as pdf.js asks for ranges. */
class CapabilityRange extends pdfjsLib.PDFDataRangeTransport {
  readonly #url: string;
  readonly #abort = new AbortController();

  constructor(length: number, url: string) {
    super(length, null);
    this.#url = url;
  }

  override requestDataRange(begin: number, end: number): void {
    void this.#read(begin, end).then(
      (chunk) => this.onDataRange(begin, chunk),
      () => {},
    );
  }

  override abort(): void {
    this.#abort.abort();
  }

  async #read(begin: number, end: number): Promise<Uint8Array> {
    const out = new Uint8Array(end - begin);
    for (let at = begin; at < end; at += PART) {
      const to = Math.min(end, at + PART);
      const r = await fetch(this.#url, {
        headers: { Range: `bytes=${at}-${to - 1}` },
        cache: 'no-store',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        signal: this.#abort.signal,
      });
      if (r.status !== 206) throw new Error(`range ${r.status}`);
      out.set(new Uint8Array(await r.arrayBuffer()).subarray(0, to - at), at - begin);
    }
    return out;
  }
}

function report(): void {
  if (!pdf) return;
  send({
    v: 1,
    type: 'view',
    doc,
    page: viewer.currentPageNumber,
    pages: viewer.pagesCount,
    scale: String(viewer.currentScaleValue || viewer.currentScale),
    percent: Math.round(viewer.currentScale * 100),
    thumbs: !thumbsEl.hidden,
  });
}

function setTheme(theme: Theme, palette: DarkPalette): void {
  document.documentElement.dataset.theme = theme;
  document.documentElement.dataset.palette = palette;
}

async function close(): Promise<void> {
  answerPassword = null;
  const t = task;
  task = null;
  pdf = null;
  thumbs.clear();
  viewer.setDocument(null as never);
  linkService.setDocument(null);
  if (t) await t.destroy().catch(() => {});
}

async function open(m: Extract<ToFrame, { type: 'open' }>): Promise<void> {
  await close();
  doc = m.doc;
  const mine = doc;
  pendingState = m.state;
  setTheme(m.theme, m.palette);
  send({ v: 1, type: 'received', doc, bytes: m.data?.byteLength ?? 0 });
  send({ v: 1, type: 'status', doc, status: 'loading', error: null });
  const options = {
    // Kept for any pdf.js that has an eval path again (6.x has none; the CSP blocks eval).
    isEvalSupported: false,
    enableXfa: false,
    cMapUrl: `${ASSETS}cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${ASSETS}standard_fonts/`,
    wasmUrl: `${ASSETS}wasm/`,
    iccUrl: `${ASSETS}iccs/`,
    useSystemFonts: true,
    useWorkerFetch: true,
    stopAtErrors: false,
    maxImageSize: 2 ** 27,
    verbosity: pdfjsLib.VerbosityLevel.ERRORS,
  };
  const source =
    m.data !== null
      ? { data: new Uint8Array(m.data) }
      : {
          range: new CapabilityRange(m.size, m.url ?? ''),
          length: m.size,
          rangeChunkSize: PART,
          disableAutoFetch: true,
          disableStream: true,
        };
  const loading = pdfjsLib.getDocument({ ...options, ...source } as Parameters<
    typeof pdfjsLib.getDocument
  >[0]);
  task = loading;
  loading.onPassword = (update: (password: string) => void, reason: number) => {
    if (doc !== mine) return;
    answerPassword = update;
    const status =
      reason === pdfjsLib.PasswordResponses.INCORRECT_PASSWORD ? 'wrongPassword' : 'needPassword';
    send({ v: 1, type: 'status', doc, status, error: null });
  };
  try {
    const loaded = await loading.promise;
    if (doc !== mine) return;
    pdf = loaded;
    answerPassword = null;
    viewer.setDocument(loaded);
    linkService.setDocument(loaded, null);
    thumbs.setDocument(loaded);
  } catch (e) {
    if (doc !== mine) return;
    const error: DocError = e instanceof pdfjsLib.InvalidPDFException ? 'invalid' : 'render';
    send({ v: 1, type: 'status', doc, status: 'failed', error });
  }
}

eventBus.on('pagesinit', () => {
  const state = pendingState;
  pendingState = null;
  viewer.currentScaleValue = state?.scale ?? 'auto';
  if (state && state.page <= viewer.pagesCount) viewer.currentPageNumber = state.page;
  send({ v: 1, type: 'status', doc, status: 'shown', error: null });
  report();
});
eventBus.on('pagechanging', (e: { pageNumber: number }) => {
  thumbs.current(e.pageNumber);
  report();
});
eventBus.on('scalechanging', report);
eventBus.on('rotationchanging', (e: { pagesRotation: number }) => {
  thumbs.rotate(e.pagesRotation);
  report();
});

const FIND: Record<number, FindResult> = { 0: 'found', 1: 'notFound', 2: 'wrapped', 3: 'pending' };
function findReport(e: { state?: number; matchesCount?: { current: number; total: number } }): void {
  const result = FIND[e.state ?? 0] ?? 'found';
  const current = Math.max(0, Math.min(1_000_000, e.matchesCount?.current ?? 0));
  const total = Math.max(0, Math.min(1_000_000, e.matchesCount?.total ?? 0));
  send({ v: 1, type: 'find', doc, result, current, total });
}
let lastFind: number | undefined;
eventBus.on(
  'updatefindcontrolstate',
  (e: { state: number; matchesCount: { current: number; total: number } }) => {
    lastFind = e.state;
    findReport(e);
  },
);
eventBus.on('updatefindmatchescount', (e: { matchesCount: { current: number; total: number } }) =>
  findReport({ state: lastFind, matchesCount: e.matchesCount }),
);

function zoom(to: Extract<Command, { name: 'zoom' }>['to']): void {
  if (to === 'in') viewer.increaseScale();
  else if (to === 'out') viewer.decreaseScale();
  else if (typeof to === 'number') viewer.currentScale = to;
  else viewer.currentScaleValue = to;
}

function command(c: Command): void {
  if (!pdf) return;
  switch (c.name) {
    case 'zoom':
      zoom(c.to);
      return;
    case 'page':
      if (c.page <= viewer.pagesCount) viewer.currentPageNumber = c.page;
      return;
    case 'find':
      eventBus.dispatch('find', {
        source: null,
        type: c.again ? 'again' : '',
        query: c.query,
        caseSensitive: false,
        entireWord: false,
        highlightAll: true,
        findPrevious: c.previous,
        matchDiacritics: false,
      });
      return;
    case 'findClose':
      eventBus.dispatch('findbarclose', { source: null });
      return;
    case 'thumbs':
      thumbsEl.hidden = !c.show;
      document.body.classList.toggle('with-thumbs', c.show);
      if (c.show) thumbs.show(viewer.currentPageNumber);
      report();
      return;
    case 'rotate':
      viewer.pagesRotation = (viewer.pagesRotation + 90) % 360;
      return;
  }
}

// Web and mail links ask the parent (its link dialog shows the address); in-document links
// (pdf.js gives them `#` addresses and its own click handler) work as they are.
container.addEventListener(
  'click',
  (e) => {
    const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
    if (!a) return;
    let url: URL;
    try {
      url = new URL(a.href);
    } catch {
      e.preventDefault();
      return;
    }
    if (url.origin === location.origin && url.pathname === location.pathname) return;
    e.preventDefault();
    e.stopPropagation();
    if (url.protocol === 'https:' || url.protocol === 'http:' || url.protocol === 'mailto:')
      send({ v: 1, type: 'link', doc, url: url.href });
  },
  true,
);

// A preset zoom (automatic, page width, whole page) follows the container: the thumbnails
// opening, a panel moving, the window resizing.
new ResizeObserver(() => {
  if (!pdf) return;
  const preset = viewer.currentScaleValue;
  if (preset === 'auto' || preset === 'page-width' || preset === 'page-fit')
    viewer.currentScaleValue = preset;
  viewer.update();
}).observe(container);

// Zoom with Ctrl and the wheel or +/-, as the toolbar does.
container.addEventListener(
  'wheel',
  (e) => {
    if (!e.ctrlKey || !pdf) return;
    e.preventDefault();
    if (e.deltaY < 0) viewer.increaseScale();
    else viewer.decreaseScale();
  },
  { passive: false },
);
document.addEventListener('keydown', (e) => {
  if (!(e.ctrlKey || e.metaKey) || !pdf) return;
  if (e.key === '=' || e.key === '+') zoom('in');
  else if (e.key === '-') zoom('out');
  else if (e.key === '0') zoom('auto');
  else return;
  e.preventDefault();
});
forwardShortcuts();
followScrollbars();

listen('pdf', (m) => {
  switch (m.type) {
    case 'open':
      void open(m);
      return;
    case 'command':
      if (m.doc === doc) command(m.command);
      return;
    case 'password':
      if (m.doc === doc && answerPassword) answerPassword(m.password);
      return;
    case 'theme':
      setTheme(m.theme, m.palette);
      return;
    case 'reset':
      doc = 0;
      void close();
      return;
    default:
      return;
  }
});
