// The static HTML view's page. The parent sends the document's bytes; this
// page parses them into an inert document (DOMParser runs and loads nothing), prepares it
// (sanitize.ts: scripts and remote addresses out, the root's own images, style sheets and
// fonts in as data: addresses, which the parent reads through the guard), and shows the
// result in a nested frame with `sandbox=""` (stage.ts): no scripts, forms, popups, top navigation
// or same-origin access. The nested document inherits this page's CSP (no connections) and
// adds its own. Nothing here runs the document's code. A next document (a book's next chapter) is
// drawn unseen under the one that shows, which gives way to it once it is.

import { forwardShortcuts, listen, send, type ToFrame } from '../shared/frame';
import { decodeHtml, prepare, type Resource } from './sanitize';
import { drawInto } from './stage';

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

/** The resource asks of the document before end with nothing. */
function forget(): void {
  for (const done of [...waiting.values()]) done(null);
}

function clear(): void {
  forget();
  stage.replaceChildren();
}

async function open(m: Extract<ToFrame, { type: 'open' }>): Promise<void> {
  forget();
  doc = m.doc;
  const mine = doc;
  send({ v: 1, type: 'received', doc, bytes: m.data?.byteLength ?? 0 });
  send({ v: 1, type: 'status', doc, status: 'loading', error: null });
  if (!m.data) {
    stage.replaceChildren();
    send({ v: 1, type: 'status', doc, status: 'failed', error: 'unreadable' });
    return;
  }
  try {
    const parsed = new DOMParser().parseFromString(decodeHtml(m.data), 'text/html');
    const prepared = await prepare(parsed, (path) => request(mine, path));
    if (doc !== mine || !(await drawInto(stage, prepared.html, m.name, () => doc === mine))) return;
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
    if (doc !== mine) return;
    stage.replaceChildren();
    send({ v: 1, type: 'status', doc, status: 'failed', error: 'render' });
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
