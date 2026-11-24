// The static HTML view's page (W4-01; ADR 0021). The parent sends the document's bytes; this
// page parses them into an inert document (DOMParser runs and loads nothing), prepares it
// (sanitize.ts: scripts and remote addresses out, the root's own images, style sheets and
// fonts in as data: addresses, which the parent reads through the guard), and shows the
// result in a nested frame with `sandbox=""`: no scripts, forms, popups, top navigation or
// same-origin access. The nested document inherits this page's CSP (no connections) and
// adds its own. Nothing here runs the document's code.

import { forwardShortcuts, listen, send, type ToFrame } from '../shared/frame';
import { decodeHtml, prepare, type Resource } from './sanitize';

const stage = document.getElementById('stage') as HTMLElement;
/** A resource that does not arrive in this time counts as missing. */
const RESOURCE_TIMEOUT_MS = 15_000;

let doc = 0;
let nextReq = 1;
const waiting = new Map<number, (r: Resource | null) => void>();

function request(forDoc: number, path: string): Promise<Resource | null> {
  if (forDoc !== doc) return Promise.resolve(null);
  const req = nextReq++;
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      waiting.delete(req);
      resolve(null);
    }, RESOURCE_TIMEOUT_MS);
    waiting.set(req, (r) => {
      clearTimeout(timer);
      waiting.delete(req);
      resolve(r);
    });
    send({ v: 1, type: 'resource', doc: forDoc, req, path });
  });
}

function clear(): void {
  for (const done of [...waiting.values()]) done(null);
  stage.replaceChildren();
}

async function open(m: Extract<ToFrame, { type: 'open' }>): Promise<void> {
  clear();
  doc = m.doc;
  const mine = doc;
  send({ v: 1, type: 'received', doc, bytes: m.data?.byteLength ?? 0 });
  send({ v: 1, type: 'status', doc, status: 'loading', error: null });
  if (!m.data) {
    send({ v: 1, type: 'status', doc, status: 'failed', error: 'unreadable' });
    return;
  }
  try {
    const parsed = new DOMParser().parseFromString(decodeHtml(m.data), 'text/html');
    const prepared = await prepare(parsed, (path) => request(mine, path));
    if (doc !== mine) return;
    const frame = document.createElement('iframe');
    frame.setAttribute('sandbox', '');
    frame.setAttribute('referrerpolicy', 'no-referrer');
    frame.setAttribute('allow', '');
    frame.setAttribute('title', m.name);
    frame.srcdoc = prepared.html;
    stage.replaceChildren(frame);
    send({ v: 1, type: 'status', doc, status: 'shown', error: null });
    send({
      v: 1,
      type: 'info',
      doc,
      loaded: Math.min(prepared.loaded, 100_000),
      blocked: Math.min(prepared.blocked, 100_000),
      removed: Math.min(prepared.removed, 100_000),
    });
  } catch {
    if (doc === mine) send({ v: 1, type: 'status', doc, status: 'failed', error: 'render' });
  }
}

forwardShortcuts();

listen('html', (m) => {
  switch (m.type) {
    case 'open':
      void open(m);
      return;
    case 'resource':
      if (m.doc === doc) waiting.get(m.req)?.(m.data && m.mime ? { mime: m.mime, data: m.data } : null);
      return;
    case 'reset':
      doc = 0;
      clear();
      return;
    default:
      return;
  }
});
