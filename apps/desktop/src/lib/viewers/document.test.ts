// A document in a viewer frame as its tab sees it: opened once, replayed when the tab
// shows again, opened again when the tab hid mid-read, and given up when a frame is silent.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ANSWER_MS, FrameDocument, type Opened } from './document.svelte';
import { frames, type Lease } from './frames.svelte';
import { VIEW_ORIGIN, type FromFrame } from './protocol';

type Posted = { type: string; doc?: number };

function makeFrame(owner: string) {
  const lease = frames.acquire('pdf', owner);
  const posted: Posted[] = [];
  const win = { postMessage: (m: Posted) => posted.push(m) };
  lease.iframe = { contentWindow: win } as unknown as HTMLIFrameElement;
  const say = (data: unknown) =>
    frames.dispatch({ source: win, origin: VIEW_ORIGIN, data } as unknown as MessageEvent);
  return { lease, posted, say };
}

function makeDocument(key: string, open?: (doc: number) => Promise<Opened>) {
  const seen: FromFrame[] = [];
  const opens: number[] = [];
  const d = new FrameDocument({
    key: () => key,
    on: (m) => seen.push(m),
    open: (_lease: Lease, doc) => {
      opens.push(doc);
      if (open) return open(doc);
      const data = new ArrayBuffer(4);
      return Promise.resolve({
        ok: true,
        message: {
          v: 1,
          type: 'open',
          doc,
          name: 'a.pdf',
          size: 4,
          theme: 'dark',
          palette: 'zinc',
          state: null,
          data,
          url: null,
        },
        transfer: [data],
      });
    },
  });
  return { d, seen, opens };
}

const settle = () => vi.advanceTimersByTimeAsync(0);
const view = (doc: number) => ({
  v: 1,
  type: 'view',
  doc,
  page: 3,
  pages: 9,
  scale: 'auto',
  percent: 100,
  thumbs: false,
});

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  for (const l of [...frames.leases]) frames.remove(l);
});

describe('a document in a viewer frame', () => {
  it('opens once, when the page is ready', async () => {
    const f = makeFrame('t1');
    const { d, opens } = makeDocument('k');
    f.lease.handler = (m) => d.message(m);
    d.attach(f.lease);
    await settle();
    expect(opens).toHaveLength(0);
    f.say({ v: 1, type: 'ready', page: 'pdf' });
    await settle();
    expect(opens).toHaveLength(1);
    expect(f.posted.filter((m) => m.type === 'open')).toHaveLength(1);
    expect(f.lease.loaded).toBe('k');
  });

  it('replays what the frame said when its tab shows again, without opening', async () => {
    const f = makeFrame('t2');
    const first = makeDocument('k');
    f.lease.handler = (m) => first.d.message(m);
    first.d.attach(f.lease);
    f.say({ v: 1, type: 'ready', page: 'pdf' });
    await settle();
    const doc = f.lease.doc;
    f.say({ v: 1, type: 'received', doc, bytes: 4 });
    f.say({ v: 1, type: 'status', doc, status: 'shown', error: null });
    f.say(view(doc));
    // The tab hides (its component goes) and shows again.
    first.d.destroy();
    frames.hide(f.lease);
    const again = makeDocument('k');
    f.lease.handler = (m) => again.d.message(m);
    again.d.attach(f.lease);
    await settle();
    expect(again.opens).toHaveLength(0);
    expect(again.d.status).toBe('shown');
    expect(again.seen.find((m) => m.type === 'view')).toMatchObject({ page: 3, pages: 9 });
    // A password prompt comes back as one, not as a shown document.
    f.say({ v: 1, type: 'status', doc, status: 'needPassword', error: null });
    const third = makeDocument('k');
    third.d.attach(f.lease);
    expect(third.d.status).toBe('needPassword');
    // Another version of the file opens.
    const changed = makeDocument('k2');
    changed.d.attach(f.lease);
    await settle();
    expect(changed.opens).toHaveLength(1);
  });

  it('opens again after its tab hid while the file was being read', async () => {
    const f = makeFrame('t3');
    let finish: (o: Opened) => void = () => {};
    const slow = makeDocument('k', () => new Promise((ok) => (finish = ok)));
    f.lease.handler = (m) => slow.d.message(m);
    slow.d.attach(f.lease);
    f.say({ v: 1, type: 'ready', page: 'pdf' });
    await settle();
    expect(slow.opens).toHaveLength(1);
    slow.d.destroy();
    finish({ ok: false, error: 'unreadable' });
    await settle();
    expect(f.lease.loaded).toBeNull();
    expect(f.posted.filter((m) => m.type === 'open')).toHaveLength(0);
    const again = makeDocument('k');
    again.d.attach(f.lease);
    await settle();
    expect(again.opens).toHaveLength(1);
    expect(f.posted.filter((m) => m.type === 'open')).toHaveLength(1);
  });

  it('drops messages of another document', async () => {
    const f = makeFrame('t4');
    const { d, seen } = makeDocument('k');
    f.lease.handler = (m) => d.message(m);
    d.attach(f.lease);
    f.say({ v: 1, type: 'ready', page: 'pdf' });
    await settle();
    f.say({ v: 1, type: 'link', doc: f.lease.doc + 1, url: 'https://example.com/' });
    f.say({ v: 1, type: 'status', doc: f.lease.doc + 1, status: 'failed', error: 'invalid' });
    expect(seen).toHaveLength(0);
    expect(d.status).toBe('loading');
  });

  it('reports a file it cannot read, and opens a page that restarted', async () => {
    const f = makeFrame('t5');
    let fail = true;
    const { d, opens } = makeDocument('k', (doc) =>
      fail
        ? Promise.reject(new Error('gone'))
        : Promise.resolve({
            ok: true,
            message: {
              v: 1,
              type: 'open',
              doc,
              name: 'a',
              size: 0,
              theme: 'dark',
              palette: 'zinc',
              state: null,
              data: new ArrayBuffer(0),
              url: null,
            },
            transfer: [],
          }),
    );
    f.lease.handler = (m) => d.message(m);
    d.attach(f.lease);
    f.say({ v: 1, type: 'ready', page: 'pdf' });
    await settle();
    expect(d.status).toBe('failed');
    expect(d.error).toBe('unreadable');
    fail = false;
    f.say({ v: 1, type: 'ready', page: 'pdf' });
    await settle();
    expect(opens).toHaveLength(2);
    expect(d.status).toBe('loading');
  });

  it('gives up on a frame that never starts or never takes the document', async () => {
    const silent = makeFrame('t6');
    const a = makeDocument('k');
    a.d.attach(silent.lease);
    await vi.advanceTimersByTimeAsync(ANSWER_MS + 1);
    expect(a.d.status).toBe('failed');
    expect(frames.leases).not.toContain(silent.lease);

    const stuck = makeFrame('t7');
    const b = makeDocument('k');
    stuck.lease.handler = (m) => b.d.message(m);
    b.d.attach(stuck.lease);
    stuck.say({ v: 1, type: 'ready', page: 'pdf' });
    await vi.advanceTimersByTimeAsync(ANSWER_MS + 1);
    expect(b.d.status).toBe('failed');
    expect(frames.leases).not.toContain(stuck.lease);
  });

  it('never keeps a frame whose document did not show as the spare', async () => {
    const f = makeFrame('t8');
    const { d } = makeDocument('k');
    f.lease.handler = (m) => d.message(m);
    d.attach(f.lease);
    f.say({ v: 1, type: 'ready', page: 'pdf' });
    await settle();
    f.say({ v: 1, type: 'received', doc: f.lease.doc, bytes: 4 });
    frames.sweep(new Set());
    expect(frames.leases).toHaveLength(0);
  });

  it('gives up on a document that never says what became of it, where there is a limit', async () => {
    const f = makeFrame('t9');
    const seen: FromFrame[] = [];
    const d = new FrameDocument({
      key: () => 'k',
      on: (m) => seen.push(m),
      limit: () => 60_000,
      open: (_lease, doc) => {
        const data = new ArrayBuffer(4);
        return Promise.resolve({
          ok: true,
          message: {
            v: 1,
            type: 'open',
            doc,
            name: 'a.glb',
            size: 4,
            theme: 'dark',
            palette: 'zinc',
            state: null,
            data,
            url: null,
          },
          transfer: [data],
        });
      },
    });
    f.lease.handler = (m) => d.message(m);
    d.attach(f.lease);
    f.say({ v: 1, type: 'ready', page: 'pdf' });
    await settle();
    f.say({ v: 1, type: 'received', doc: f.lease.doc, bytes: 4 });
    f.say({ v: 1, type: 'status', doc: f.lease.doc, status: 'loading', error: null });
    await vi.advanceTimersByTimeAsync(59_000);
    expect(d.status).toBe('loading');
    await vi.advanceTimersByTimeAsync(2000);
    expect(d.status).toBe('failed');
    expect(d.error).toBe('timeout');
    expect(frames.leases).not.toContain(f.lease);
  });

  it('counts again when a tab shows whose document was still loading', async () => {
    const f = makeFrame('t11');
    const make = () =>
      new FrameDocument({
        key: () => 'k',
        on: () => {},
        limit: () => 60_000,
        open: () => Promise.reject(new Error('opened twice')),
      });
    f.lease.ready = true;
    f.lease.begin(7);
    f.lease.loaded = 'k';
    f.say({ v: 1, type: 'status', doc: 7, status: 'loading', error: null });
    const again = make();
    f.lease.handler = (m) => again.message(m);
    again.attach(f.lease);
    expect(again.status).toBe('loading');
    await vi.advanceTimersByTimeAsync(61_000);
    expect(again.status).toBe('failed');
    expect(again.error).toBe('timeout');
    expect(frames.leases).not.toContain(f.lease);
  });

  it('stops counting once the document shows or fails', async () => {
    const f = makeFrame('t10');
    const { d } = makeDocument('k');
    f.lease.handler = (m) => d.message(m);
    d.attach(f.lease);
    f.say({ v: 1, type: 'ready', page: 'pdf' });
    await settle();
    f.say({ v: 1, type: 'received', doc: f.lease.doc, bytes: 4 });
    f.say({ v: 1, type: 'status', doc: f.lease.doc, status: 'shown', error: null });
    await vi.advanceTimersByTimeAsync(600_000);
    expect(d.status).toBe('shown');
    expect(frames.leases).toContain(f.lease);
  });
});
