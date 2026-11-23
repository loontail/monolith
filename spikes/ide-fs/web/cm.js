// S-IDE-2 CodeMirror bench in the main webview (app origin, product CSP). Exposed as
// window.cm for scripts/drive.mjs, which types through CDP Input.dispatchKeyEvent so the
// keys arrive as real input events. Times are performance.now() in this page; "to paint"
// is the next animation frame plus a zero timeout (the frame has been produced by then).
import { EditorSelection, EditorState, Transaction } from '@codemirror/state';
import {
  EditorView, drawSelection, highlightActiveLine, highlightActiveLineGutter, highlightSpecialChars, keymap, lineNumbers,
} from '@codemirror/view';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { bracketMatching, defaultHighlightStyle, foldGutter, indentOnInput, syntaxHighlighting, syntaxTree } from '@codemirror/language';
import { javascript } from '@codemirror/lang-javascript';
import { highlightSelectionMatches, searchKeymap } from '@codemirror/search';
import { diff } from '@codemirror/merge';

const host = document.getElementById('host');
const out = document.getElementById('log');
const log = (...a) => { out.textContent += a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ') + '\n'; out.scrollTop = 1e9; };
const now = () => performance.now();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const frame = () => new Promise((r) => requestAnimationFrame(() => r()));
const painted = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
const invoke = (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args);

const longTasks = [];
try {
  new PerformanceObserver((l) => { for (const e of l.getEntries()) longTasks.push({ t: e.startTime, d: e.duration }); }).observe({ type: 'longtask', buffered: true });
} catch { /* not supported */ }
const slowEvents = [];
try {
  new PerformanceObserver((l) => { for (const e of l.getEntries()) slowEvents.push({ name: e.name, d: e.duration, t: e.startTime }); }).observe({ type: 'event', durationThreshold: 16, buffered: true });
} catch { /* not supported */ }

// ---------------------------------------------------------------------------------------
// Documents.

const FILL = 'lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor incididunt ut labore ';
function genCode(lines, targetBytes) {
  const words = ['alpha', 'beta', 'gamma', 'delta', 'value', 'result', 'index', 'config', 'handler', 'buffer'];
  const L = new Array(lines);
  for (let i = 0; i < lines; i++) {
    const w = words[i % 10];
    const v = words[(i * 7) % 10];
    switch (i % 10) {
      case 0: L[i] = `export function ${w}${i}(${v}, options = {}) {`; break;
      case 1: L[i] = `  // ${w} handles ${v} for line ${i}; keeps the cache warm`; break;
      case 2: L[i] = `  const ${w}Map = new Map([[${i}, '${v}-${i}'], [${i + 1}, "${w}"]]);`; break;
      case 3: L[i] = `  if (${v} && ${v}.length > ${i % 97}) return ${w}Map.get(${i}) ?? null;`; break;
      case 4: L[i] = `  for (let k = 0; k < ${i % 50}; k++) { total += k * ${i % 13} / (k + 1); }`; break;
      case 5: L[i] = `  const text = \`template \${${v}} at ${i} with \${options.flag ? 'on' : 'off'}\`;`; break;
      case 6: L[i] = `  await send('/api/${w}/${i}', { method: 'POST', body: JSON.stringify({ ${v}: ${i} }) });`; break;
      case 7: L[i] = `  return { ${w}, ${v}: ${v} + ${i}, list: [${i}, ${i * 2}, ${i * 3}], ok: true };`; break;
      case 8: L[i] = '}'; break;
      default: L[i] = '';
    }
  }
  let size = L.reduce((a, l) => a + l.length + 1, 0);
  const eligible = Math.floor(lines * 0.8);
  const per = Math.max(0, Math.floor((targetBytes - size) / eligible) - 6);
  if (per > 0) {
    for (let i = 0; i < lines; i++) {
      const m = i % 10;
      if (m <= 7) L[i] += ` /* ${FILL.repeat(Math.ceil(per / FILL.length) + 1).slice((i * 13) % FILL.length).slice(0, per)} */`;
    }
  }
  return L.join('\n');
}
function genLongLine(bytes) {
  const parts = [];
  let n = 0;
  for (let i = 0; n < bytes; i++) {
    const s = `function a${i}(b,c){return b+c*${i}}var v${i}=a${i}(${i},"s${i}");`;
    parts.push(s);
    n += s.length;
  }
  return parts.join('').slice(0, bytes);
}
const DOCS = {};
const makers = {
  code50k: () => genCode(50_000, 5 * 1024 * 1024),
  line1m: () => genLongLine(1024 * 1024),
  line64k: () => genLongLine(64 * 1024),
  line256k: () => genLongLine(256 * 1024),
  code20m: () => genCode(200_000, 20 * 1024 * 1024),
};
const doc = (kind) => (DOCS[kind] ??= makers[kind]());

// ---------------------------------------------------------------------------------------
// The editor.

function exts({ lang = true, wrap = false } = {}) {
  const e = [
    lineNumbers(), highlightActiveLineGutter(), highlightSpecialChars(), history(), drawSelection(),
    EditorState.allowMultipleSelections.of(true), highlightActiveLine(), highlightSelectionMatches(),
    keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap]),
    EditorView.theme({ '&': { height: '100%' }, '.cm-scroller': { overflow: 'auto' } }),
  ];
  if (lang) e.push(javascript(), syntaxHighlighting(defaultHighlightStyle, { fallback: true }), foldGutter(), bracketMatching(), indentOnInput());
  if (wrap) e.push(EditorView.lineWrapping);
  return e;
}

let view = null;
let current = null;
let latencies = [];

function onKey(e) {
  const ts = e.timeStamp;
  requestAnimationFrame(() => setTimeout(() => latencies.push(now() - ts), 0));
}

const heapMb = () => (performance.memory ? +(performance.memory.usedJSHeapSize / 1048576).toFixed(1) : null);
const pct = (a, p) => { const s = [...a].sort((x, y) => x - y); return s.length ? +s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))].toFixed(2) : null; };
const stats = (a) => ({ n: a.length, p50: pct(a, 50), p95: pct(a, 95), p99: pct(a, 99), max: a.length ? +Math.max(...a).toFixed(2) : null });

async function open(kind, opts = {}) {
  if (view) { view.contentDOM.removeEventListener('keydown', onKey, true); view.destroy(); view = null; }
  const text = doc(kind);
  await sleep(300);
  const lt0 = longTasks.length;
  const h0 = heapMb();
  const t0 = now();
  const state = EditorState.create({ doc: text, extensions: exts(opts) });
  const t1 = now();
  view = new EditorView({ state, parent: host });
  const t2 = now();
  await painted();
  const t3 = now();
  current = { kind, opts };
  view.contentDOM.addEventListener('keydown', onKey, true);
  await sleep(2000);
  const r = {
    kind, lang: !!opts.lang, wrap: !!opts.wrap, bytes: text.length, lines: view.state.doc.lines,
    createStateMs: +(t1 - t0).toFixed(1), createViewMs: +(t2 - t1).toFixed(1), toFirstPaintMs: +(t3 - t0).toFixed(1),
    parsedAfter2s: opts.lang ? +(syntaxTree(view.state).length / text.length).toFixed(3) : null,
    longTasksDuringOpen: longTasks.slice(lt0).map((x) => +x.d.toFixed(0)),
    heapMbBefore: h0, heapMbAfter: heapMb(), domNodes: view.dom.getElementsByTagName('*').length,
    viewportChars: view.viewport.to - view.viewport.from,
  };
  log(`open ${kind}`, r);
  return r;
}

function place(where) {
  const d = view.state.doc;
  let pos;
  if (where === 'middle') pos = d.line(Math.floor(d.lines / 2)).to;
  else if (where === 'end') pos = d.length;
  else if (where === 'start') pos = 0;
  else if (where === 'lineMiddle') pos = Math.floor(d.line(1).length / 2);
  view.dispatch({ selection: { anchor: pos }, effects: EditorView.scrollIntoView(pos, { y: 'center', x: 'center' }) });
  view.focus();
  return pos;
}

async function typingPrep(where) {
  place(where);
  await painted();
  await sleep(300);
  latencies = [];
  slowEvents.length = 0;
  return { where, focused: view.hasFocus, head: view.state.selection.main.head };
}

function typingStats() {
  const lat = latencies.slice();
  const kd = slowEvents.filter((e) => e.name === 'keydown').map((e) => e.d);
  return { keydownToPaintMs: stats(lat), eventTimingKeydownsOver16ms: { n: kd.length, p50: pct(kd, 50), max: kd.length ? Math.max(...kd) : null }, docChangedBy: view.state.doc.length - doc(current.kind).length };
}

async function syntheticTyping(where, n = 100) {
  place(where);
  await painted();
  const dispatchMs = [];
  const toPaint = [];
  for (let i = 0; i < n; i++) {
    const t0 = now();
    view.dispatch(view.state.replaceSelection('x'), { userEvent: 'input.type', scrollIntoView: true });
    const t1 = now();
    await painted();
    dispatchMs.push(t1 - t0);
    toPaint.push(now() - t0);
  }
  return { where, dispatchMs: stats(dispatchMs), dispatchToPaintMs: stats(toPaint) };
}

async function scrollTest({ steps = 240, px = 120, horizontal = false } = {}) {
  const sd = view.scrollDOM;
  sd.scrollTop = 0;
  sd.scrollLeft = 0;
  await painted();
  await sleep(200);
  const gaps = [];
  let last = now();
  for (let i = 0; i < steps; i++) {
    if (horizontal) sd.scrollLeft += px; else sd.scrollTop += px;
    await frame();
    const t = now();
    gaps.push(t - last);
    last = t;
  }
  return { horizontal, px, steps, frameMs: stats(gaps), over33: gaps.filter((g) => g > 33.4).length, over50: gaps.filter((g) => g > 50).length, travelled: horizontal ? sd.scrollLeft : sd.scrollTop };
}

async function highlightReady(t0, limitMs = 15000) {
  if (!current.opts.lang) return null;
  while (syntaxTree(view.state).length < view.viewport.to) {
    if (now() - t0 > limitMs) return `over ${limitMs}`;
    await frame();
  }
  return +(now() - t0).toFixed(1);
}

async function jumpTest(n = 8) {
  const sd = view.scrollDOM;
  const res = [];
  for (let i = 0; i < n; i++) {
    const f = [0.95, 0.05, 0.5, 0.75, 0.25, 1, 0.1, 0.6][i % 8];
    const t0 = now();
    sd.scrollTop = f * (sd.scrollHeight - sd.clientHeight);
    await painted();
    const ms = now() - t0;
    const hl = await highlightReady(t0);
    const top = view.lineBlockAtHeight(sd.getBoundingClientRect().top - view.documentTop);
    const rendered = view.viewport.from <= top.from && view.viewport.to >= top.from;
    res.push({ f, ms: +ms.toFixed(1), highlightReadyMs: hl, topLine: view.state.doc.lineAt(top.from).number, rendered });
  }
  return { jumps: res, ms: stats(res.map((r) => r.ms)) };
}

// ---------------------------------------------------------------------------------------
// Reload by diff: apply an outside change as a minimal transaction and check that the
// cursor, a second selection range and the scroll position survive.

function snapshot() {
  const s = view.state;
  const sel = s.selection.ranges.map((r) => {
    const a = s.doc.lineAt(r.anchor);
    const h = s.doc.lineAt(r.head);
    return { anchorLine: a.number, anchorCol: r.anchor - a.from, headLine: h.number, headCol: r.head - h.from };
  });
  const sd = view.scrollDOM;
  const top = view.lineBlockAtHeight(sd.getBoundingClientRect().top - view.documentTop);
  const cursorLine = s.doc.lineAt(s.selection.main.head);
  return { sel, mainIndex: s.selection.mainIndex, topLine: s.doc.lineAt(top.from).number, cursorLineText: cursorLine.text.slice(0, 60) };
}

function outsideEdit(A) {
  const L = A.split('\n');
  L.splice(45000 - 1, 5);
  L[30000 - 1] = `Z${L[30000 - 1].slice(1)} // changed outside`;
  L.splice(100 - 1, 0, ...Array.from({ length: 10 }, (_, i) => `// inserted outside ${i}`));
  L.push('// appended outside');
  return L.join('\n');
}

function everyLineEdit(A) {
  return A.split('\n').map((l) => `  ${l}`).join('\n');
}

// Puts document A back (without setState, so the focused editor keeps its DOM in sync),
// then sets a cursor on line 40002 and a range on 40003 (both long lines), with line 39992 at the top.
async function arrange(A) {
  if (view.state.doc.toString() !== A) view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: A }, annotations: reloadAnn });
  const d = view.state.doc;
  const l1 = d.line(40002);
  const l2 = d.line(40003);
  view.focus();
  view.dispatch({
    selection: EditorSelection.create([EditorSelection.cursor(l1.from + 10), EditorSelection.range(l2.from + 2, l2.from + 20)], 0),
    effects: EditorView.scrollIntoView(d.line(39992).from, { y: 'start' }),
  });
  await painted();
  await sleep(150);
  return snapshot();
}

const reloadAnn = [Transaction.addToHistory.of(false), Transaction.userEvent.of('reload.external')];
const BOUNDED = { scanLimit: 500, timeout: 100 };

async function applyMinimal(A, B, config) {
  const t0 = now();
  const ch = diff(A, B, config);
  const t1 = now();
  view.dispatch({ changes: ch.map((c) => ({ from: c.fromA, to: c.toA, insert: B.slice(c.fromB, c.toB) })), annotations: reloadAnn });
  const t2 = now();
  await painted();
  return { diffMs: +(t1 - t0).toFixed(1), dispatchMs: +(t2 - t1).toFixed(1), toPaintMs: +(now() - t0).toFixed(1), changes: ch.length, docMatches: view.state.doc.toString() === B };
}

// The proposed rule: a bounded diff; when it comes back crude (one change spanning most of
// the file), replace the document and put every range back at its old line and column,
// with the same line at the top.
async function applyWithFallback(A, B) {
  const t0 = now();
  const ch = diff(A, B, BOUNDED);
  const span = ch.reduce((a, c) => a + (c.toA - c.fromA), 0);
  const crude = ch.length <= 2 && span > A.length / 2;
  if (!crude) {
    view.dispatch({ changes: ch.map((c) => ({ from: c.fromA, to: c.toA, insert: B.slice(c.fromB, c.toB) })), annotations: reloadAnn });
  } else {
    const s0 = view.state;
    const sd = view.scrollDOM;
    const topLine = s0.doc.lineAt(view.lineBlockAtHeight(sd.getBoundingClientRect().top - view.documentTop).from).number;
    const lc = (pos) => { const l = s0.doc.lineAt(pos); return [l.number, pos - l.from]; };
    const ranges = s0.selection.ranges.map((r) => [lc(r.anchor), lc(r.head)]);
    view.dispatch({ changes: { from: 0, to: s0.doc.length, insert: B }, annotations: reloadAnn });
    const d = view.state.doc;
    const back = ([ln, col]) => { const l = d.line(Math.min(ln, d.lines)); return Math.min(l.from + col, l.to); };
    view.dispatch({
      selection: EditorSelection.create(ranges.map(([a, h]) => EditorSelection.range(back(a), back(h))), s0.selection.mainIndex),
      effects: EditorView.scrollIntoView(d.line(Math.min(topLine, d.lines)).from, { y: 'start' }),
      annotations: reloadAnn,
    });
  }
  await painted();
  return { totalMs: +(now() - t0).toFixed(1), changes: ch.length, crude, docMatches: view.state.doc.toString() === B };
}

async function applyTrim(A, B) {
  const t0 = now();
  let p = 0;
  const max = Math.min(A.length, B.length);
  while (p < max && A.charCodeAt(p) === B.charCodeAt(p)) p++;
  let s = 0;
  while (s < max - p && A.charCodeAt(A.length - 1 - s) === B.charCodeAt(B.length - 1 - s)) s++;
  const t1 = now();
  view.dispatch({ changes: { from: p, to: A.length - s, insert: B.slice(p, B.length - s) }, annotations: reloadAnn });
  const t2 = now();
  await painted();
  return { trimMs: +(t1 - t0).toFixed(1), dispatchMs: +(t2 - t1).toFixed(1), toPaintMs: +(now() - t0).toFixed(1), changedChars: A.length - s - p, docMatches: view.state.doc.toString() === B };
}

async function applyWhole(A, B) {
  const t0 = now();
  view.dispatch({ changes: { from: 0, to: A.length, insert: B }, annotations: reloadAnn });
  await painted();
  return { toPaintMs: +(now() - t0).toFixed(1), docMatches: view.state.doc.toString() === B };
}

async function reloadTest({ lang = true, worstDefaults = false } = {}) {
  if (!view || current.kind !== 'code50k' || !!current.opts.lang !== lang) await open('code50k', { lang });
  const A = doc('code50k');
  const B = outsideEdit(A);
  const W = everyLineEdit(A);
  const expected = { sel: [{ anchorLine: 40012, anchorCol: 10, headLine: 40012, headCol: 10 }, { anchorLine: 40013, anchorCol: 2, headLine: 40013, headCol: 20 }], topLine: 40002 };
  // A reindent keeps the lines; exact columns move by 2, the line/column fallback keeps them.
  const expectedW = { sel: [{ anchorLine: 40002, anchorCol: 10, headLine: 40002, headCol: 10 }, { anchorLine: 40003, anchorCol: 2, headLine: 40003, headCol: 20 }], topLine: 39992 };
  const r = { lang, expected, expectedEveryLine: expectedW };
  const cases = [
    ['four edits: minimal diff (defaults)', () => applyMinimal(A, B), expected],
    ['four edits: minimal diff (scanLimit 500, timeout 100 ms)', () => applyMinimal(A, B, BOUNDED), expected],
    ['four edits: bounded diff with line/column fallback', () => applyWithFallback(A, B), expected],
    ['four edits: prefix/suffix trim (one change)', () => applyTrim(A, B), expected],
    ['four edits: whole-document replace', () => applyWhole(A, B), expected],
    ['every line changed: minimal diff (scanLimit 500, timeout 100 ms)', () => applyMinimal(A, W, BOUNDED), expectedW],
    ['every line changed: bounded diff with line/column fallback', () => applyWithFallback(A, W), expectedW],
  ];
  if (worstDefaults) cases.push(['every line changed: minimal diff (defaults)', () => applyMinimal(A, W), expectedW]);
  for (const [name, fn, exp] of cases) {
    const before = await arrange(A);
    const m = await fn();
    const after = snapshot();
    r[name] = { ...m, rangesBefore: before.sel.length, topBefore: before.topLine, after, cursorKept: JSON.stringify(after.sel) === JSON.stringify(exp.sel), scrollKept: Math.abs(after.topLine - exp.topLine) <= 1 };
  }
  log('reload', r);
  return r;
}

function pregen() { for (const k of Object.keys(makers)) doc(k); return Object.fromEntries(Object.entries(DOCS).map(([k, v]) => [k, v.length])); }
function styled() { return getComputedStyle(view.scrollDOM).overflowX; }

// How many selection ranges survive a dispatch, focused and not.
async function selDebug() {
  const d = view.state.doc;
  const l1 = d.line(40002);
  const l2 = d.line(40003);
  const two = () => EditorSelection.create([EditorSelection.cursor(l1.from + 10), EditorSelection.range(l2.from + 2, l2.from + 20)], 0);
  const out = { allow: view.state.facet(EditorState.allowMultipleSelections), createdRanges: two().ranges.length };
  view.focus();
  view.dispatch({ selection: two() });
  out.focusedSync = view.state.selection.ranges.length;
  await painted();
  out.focusedAfterFrame = view.state.selection.ranges.length;
  await sleep(300);
  out.focusedAfter300 = view.state.selection.ranges.length;
  view.contentDOM.blur();
  await sleep(100);
  view.dispatch({ selection: two() });
  await sleep(300);
  out.blurredAfter300 = view.state.selection.ranges.length;
  view.dispatch({ selection: two(), effects: EditorView.scrollIntoView(d.line(39990).from, { y: 'start' }) });
  await sleep(300);
  out.blurredWithScrollAfter300 = view.state.selection.ranges.length;
  return out;
}

window.cm = {
  open, pregen, styled, selDebug, typingPrep, typingStats, syntheticTyping, scrollTest, jumpTest, reloadTest, place,
  heapMb, save: (name, value) => invoke('save_result', { name, value }), procMem: () => invoke('proc_mem'),
  longTasks: () => longTasks.slice(),
};

for (const b of document.querySelectorAll('button[data-open]')) {
  b.addEventListener('click', () => open(b.dataset.open, { lang: b.dataset.lang !== '0', wrap: b.dataset.wrap === '1' }));
}
document.getElementById('reload').addEventListener('click', () => reloadTest());
log('cm bench ready');
