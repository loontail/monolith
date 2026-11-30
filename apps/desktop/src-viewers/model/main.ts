// The 3D model page. It owns the canvas and the pointer;
// everything that touches the file runs in a worker of its own (worker.ts), so this thread
// stays free whatever the file does, and ends the worker when the file takes too long. The
// parent sends the bytes (transferred) or, above 64 MiB, a capability URL for this one file,
// reads the files beside the model it is asked for, and sends its toolbar's commands; it gets
// where the camera looks from, for its view cube.
//
// The names of textures and files that were not used show here, as text; the parent gets
// their number only.

import '../../src/styles/tokens.css';
import '../../src/styles/scrollbars.css';
import './style.css';
import {
  followScrollbars,
  forwardShortcuts,
  listen,
  send,
  type Command,
  type DarkPalette,
  type DocError,
  type LimitWhat,
  type Theme,
  type ToFrame,
} from '../shared/frame';
import { openLimitMs } from './limits';
import { sceneTones } from './tones';
import type { FromWorker, ModelViewState, Note, NoteKind, ToWorker } from './wire';

const stage = document.getElementById('stage') as HTMLElement;
const notesEl = document.getElementById('notes') as HTMLElement;

let doc = 0;
let worker: Worker | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
let theme: Theme = 'dark';
let notes: Note[] = [];
let view: ModelViewState | null = null;

const NOTE_TEXT: Readonly<Record<NoteKind, string>> = {
  missing: 'Not found',
  remote: 'Remote, not loaded',
  tooLarge: 'Too large',
  unsupported: 'Type not shown',
  damaged: 'Damaged',
};

function setTheme(to: Theme, palette: DarkPalette): void {
  theme = to;
  document.documentElement.dataset.theme = to;
  document.documentElement.dataset.palette = palette;
}

function tell(message: ToWorker, transfer: Transferable[] = []): void {
  worker?.postMessage(message, transfer);
}

function box(): { width: number; height: number; dpr: number } {
  return {
    width: Math.max(1, stage.clientWidth),
    height: Math.max(1, stage.clientHeight),
    dpr: window.devicePixelRatio || 1,
  };
}

function close(): void {
  if (timer) clearTimeout(timer);
  timer = null;
  worker?.terminate();
  worker = null;
  notes = [];
  view = null;
  showNotes(false);
  stage.replaceChildren();
}

function failed(error: DocError, limit: { what: LimitWhat; value: number; cap: number } | null = null): void {
  if (timer) clearTimeout(timer);
  timer = null;
  worker?.terminate();
  worker = null;
  stage.replaceChildren();
  if (limit) send({ v: 1, type: 'limit', doc, ...limit });
  send({ v: 1, type: 'status', doc, status: 'failed', error });
}

function open(m: Extract<ToFrame, { type: 'open' }>): void {
  close();
  doc = m.doc;
  setTheme(m.theme, m.palette);
  send({ v: 1, type: 'received', doc, bytes: m.data?.byteLength ?? 0 });
  send({ v: 1, type: 'status', doc, status: 'loading', error: null });
  const canvas = document.createElement('canvas');
  canvas.tabIndex = 0;
  canvas.setAttribute('aria-label', '3D model');
  stage.append(canvas);
  const mine = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module', name: 'model' });
  worker = mine;
  mine.onmessage = (event: MessageEvent<FromWorker>) => {
    if (worker === mine) hear(event.data);
  };
  // A script error, or the worker's memory ran out.
  mine.onerror = (event) => {
    event.preventDefault();
    if (worker === mine) failed('render');
  };
  timer = setTimeout(() => {
    if (worker === mine) failed('timeout');
  }, openLimitMs(m.size));
  const offscreen = canvas.transferControlToOffscreen();
  const message: ToWorker = {
    type: 'open',
    canvas: offscreen,
    ...box(),
    theme,
    tones: sceneTones(),
    name: m.name,
    size: m.size,
    data: m.data,
    url: m.url,
  };
  mine.postMessage(message, m.data ? [offscreen, m.data] : [offscreen]);
  pointer(canvas);
}

function report(): void {
  if (view) send({ v: 1, type: 'modelView', doc, ...view, notes: !notesEl.hidden });
}

function hear(m: FromWorker): void {
  switch (m.type) {
    case 'resource':
      send({ v: 1, type: 'resource', doc, req: m.req, path: m.path });
      return;
    case 'notes':
      notes = m.notes;
      return;
    case 'model':
      send({ v: 1, type: 'model', doc, ...m.stats });
      return;
    case 'view':
      view = m.view;
      report();
      return;
    case 'camera':
      send({ v: 1, type: 'camera', doc, theta: m.theta, phi: m.phi });
      return;
    case 'shown':
      if (timer) clearTimeout(timer);
      timer = null;
      send({ v: 1, type: 'status', doc, status: 'shown', error: null });
      return;
    case 'failed':
      failed(m.error, m.limit);
      return;
  }
}

function showNotes(show: boolean): void {
  notesEl.hidden = !show;
  notesEl.replaceChildren();
  if (!show) return;
  const list = document.createElement('ul');
  for (const note of notes) {
    const row = document.createElement('li');
    const kind = document.createElement('span');
    kind.className = 'kind';
    kind.textContent = NOTE_TEXT[note.kind];
    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = note.name;
    row.append(kind, name);
    list.append(row);
  }
  notesEl.append(list);
}

function command(c: Command): void {
  if (c.name === 'notes') {
    showNotes(c.show && notes.length > 0);
    report();
    return;
  }
  tell({ type: 'command', command: c });
}

// ---- pointer and keys ----------------------------------------------------------------------

/** Drag turns, right or middle drag (or Shift) moves, the wheel zooms, a double click fits. */
function pointer(canvas: HTMLCanvasElement): void {
  let last: { x: number; y: number; pan: boolean } | null = null;
  let dx = 0;
  let dy = 0;
  let wheel = 0;
  let queued = false;
  // One message per animation frame, however many events.
  const flush = () => {
    queued = false;
    if (dx !== 0 || dy !== 0) tell({ type: last?.pan ? 'pan' : 'orbit', dx, dy });
    if (wheel !== 0) tell({ type: 'dolly', factor: Math.exp(Math.max(-400, Math.min(400, wheel)) * 0.0015) });
    dx = dy = wheel = 0;
  };
  const queue = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(flush);
  };
  canvas.addEventListener('pointerdown', (e) => {
    canvas.focus();
    canvas.setPointerCapture(e.pointerId);
    last = { x: e.clientX, y: e.clientY, pan: e.button !== 0 || e.shiftKey };
    e.preventDefault();
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!last) return;
    dx += e.clientX - last.x;
    dy += e.clientY - last.y;
    last = { ...last, x: e.clientX, y: e.clientY };
    queue();
  });
  const end = () => {
    flush();
    last = null;
  };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      wheel += e.deltaMode === 1 ? e.deltaY * 30 : e.deltaY;
      queue();
    },
    { passive: false },
  );
  canvas.addEventListener('dblclick', () => command({ name: 'fit' }));
}

document.addEventListener('keydown', (e) => {
  if (!worker || e.ctrlKey || e.metaKey || e.altKey) return;
  const step = e.shiftKey ? 60 : 20;
  switch (e.key) {
    case 'ArrowLeft':
      tell({ type: 'orbit', dx: -step, dy: 0 });
      break;
    case 'ArrowRight':
      tell({ type: 'orbit', dx: step, dy: 0 });
      break;
    case 'ArrowUp':
      tell({ type: 'orbit', dx: 0, dy: -step });
      break;
    case 'ArrowDown':
      tell({ type: 'orbit', dx: 0, dy: step });
      break;
    case '+':
    case '=':
      tell({ type: 'dolly', factor: 0.8 });
      break;
    case '-':
      tell({ type: 'dolly', factor: 1.25 });
      break;
    case 'Home':
    case '0':
      command({ name: 'fit' });
      break;
    default:
      return;
  }
  e.preventDefault();
});
forwardShortcuts();
followScrollbars();

function resized(): void {
  const now = box();
  // A frame in a hidden tab keeps its last size.
  if (stage.clientWidth > 0 && stage.clientHeight > 0) tell({ type: 'resize', ...now });
}

new ResizeObserver(resized).observe(stage);

/** A window moved to a screen of another scale keeps its CSS size: the ratio is watched. */
function followPixelRatio(): void {
  const query = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
  query.addEventListener(
    'change',
    () => {
      resized();
      followPixelRatio();
    },
    { once: true },
  );
}
followPixelRatio();

listen('model', (m) => {
  switch (m.type) {
    case 'open':
      open(m);
      return;
    case 'command':
      if (m.doc === doc) command(m.command);
      return;
    case 'resource':
      if (m.doc === doc) tell({ type: 'resource', req: m.req, data: m.data }, m.data ? [m.data] : []);
      return;
    case 'theme':
      setTheme(m.theme, m.palette);
      // The palette's tones are read anew: the scene's ground and grid are its own.
      tell({ type: 'theme', theme: m.theme, tones: sceneTones() });
      return;
    case 'reset':
      doc = 0;
      close();
      return;
    default:
      return;
  }
});
