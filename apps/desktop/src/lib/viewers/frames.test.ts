// The viewer frames' pool and message routing: a frame's messages reach only its own
// lease, from its own window and the view origin; hidden frames stay; closed tabs give theirs
// back; the cap evicts the least recently used hidden frame.

import { describe, expect, it } from 'vitest';
import { CAPS, FramePool, lastView } from './frames.svelte';
import { VIEW_ORIGIN } from './protocol';

type Posted = { message: unknown; origin: string; transfer: unknown[] };

function fakeWindow() {
  const posted: Posted[] = [];
  return {
    posted,
    postMessage(message: unknown, origin: string, transfer: unknown[] = []) {
      posted.push({ message, origin, transfer });
    },
  };
}

function attach(lease: { iframe: HTMLIFrameElement | null }) {
  const win = fakeWindow();
  lease.iframe = { contentWindow: win } as unknown as HTMLIFrameElement;
  return win;
}

function event(source: unknown, data: unknown, origin = VIEW_ORIGIN): MessageEvent {
  return { source, data, origin } as unknown as MessageEvent;
}

describe('the frame pool', () => {
  it('gives an owner its own frame back, and queues until the page is ready', () => {
    const pool = new FramePool();
    const a = pool.acquire('pdf', 'tab-a');
    expect(pool.acquire('pdf', 'tab-a')).toBe(a);
    const win = attach(a);
    a.post({ v: 1, type: 'theme', theme: 'light', palette: 'zinc' });
    expect(win.posted).toHaveLength(0);
    pool.dispatch(event(win, { v: 1, type: 'ready', page: 'pdf' }));
    expect(a.ready).toBe(true);
    expect(win.posted).toEqual([
      {
        message: { v: 1, type: 'theme', theme: 'light', palette: 'zinc' },
        origin: VIEW_ORIGIN,
        transfer: [],
      },
    ]);
  });

  it('routes a message only from the frame window and the view origin, parsed', () => {
    const pool = new FramePool();
    const a = pool.acquire('pdf', 'tab-a');
    const b = pool.acquire('html', 'tab-b');
    const wa = attach(a);
    const wb = attach(b);
    const got: { a: unknown[]; b: unknown[] } = { a: [], b: [] };
    a.handler = (m) => got.a.push(m);
    b.handler = (m) => got.b.push(m);
    const ready = { v: 1, type: 'ready', page: 'pdf' };
    pool.dispatch(event(wa, ready, 'http://tauri.localhost'));
    pool.dispatch(event(wa, ready, 'null'));
    pool.dispatch(event({}, ready));
    pool.dispatch(event(null, ready));
    expect(got.a).toHaveLength(0);
    // The HTML frame cannot claim to be the PDF page.
    pool.dispatch(event(wb, ready));
    expect(b.ready).toBe(false);
    expect(got.b).toHaveLength(0);
    // Off-schema data is dropped.
    pool.dispatch(event(wa, { v: 1, type: 'invoke', cmd: 'app_info' }));
    pool.dispatch(event(wa, { v: 1, type: 'link', doc: 0, url: 'javascript:alert(1)' }));
    expect(got.a).toHaveLength(0);
    pool.dispatch(event(wa, ready));
    expect(got.a).toHaveLength(1);
    expect(got.b).toHaveLength(0);
  });

  it('keeps a hidden frame for its tab and remembers the last view', () => {
    const pool = new FramePool();
    const a = pool.acquire('pdf', 'tab-a');
    const win = attach(a);
    pool.dispatch(event(win, { v: 1, type: 'ready', page: 'pdf' }));
    a.doc = 7;
    a.rect = { x: 0, y: 0, w: 100, h: 100 };
    pool.dispatch(
      event(win, {
        v: 1,
        type: 'view',
        doc: 7,
        page: 3,
        pages: 9,
        scale: 'page-width',
        percent: 120,
        thumbs: false,
      }),
    );
    expect(lastView('tab-a')).toEqual({ page: 3, scale: 'page-width' });
    pool.hide(a);
    expect(a.rect).toBeNull();
    expect(a.last).toEqual({ x: 0, y: 0, w: 100, h: 100 });
    expect(a.handler).toBeNull();
    expect(pool.acquire('pdf', 'tab-a')).toBe(a);
  });

  it('resets a closed tab frame as the spare, removes the rest, and revokes on release', () => {
    const pool = new FramePool();
    const a = pool.acquire('pdf', 'tab-a');
    const b = pool.acquire('pdf', 'tab-b');
    const wa = attach(a);
    const wb = attach(b);
    pool.dispatch(event(wa, { v: 1, type: 'ready', page: 'pdf' }));
    pool.dispatch(event(wb, { v: 1, type: 'ready', page: 'pdf' }));
    for (const [l, w] of [
      [a, wa],
      [b, wb],
    ] as const) {
      l.begin(5);
      pool.dispatch(event(w, { v: 1, type: 'status', doc: 5, status: 'shown', error: null }));
    }
    const released: string[] = [];
    a.onRelease = () => released.push('a');
    b.onRelease = () => released.push('b');
    pool.sweep(new Set(['tab-c']));
    expect(released.sort()).toEqual(['a', 'b']);
    expect(pool.leases).toHaveLength(1);
    const spare = pool.leases[0];
    expect(spare.owner).toBeNull();
    expect((spare === a ? wa : wb).posted.at(-1)?.message).toEqual({ v: 1, type: 'reset' });
    // The next tab takes the warm spare.
    expect(pool.acquire('pdf', 'tab-c')).toBe(spare);
  });

  it('evicts the least recently used hidden frame above the cap', () => {
    const pool = new FramePool();
    const leases = Array.from({ length: CAPS.pdf }, (_, i) => pool.acquire('pdf', `t${i}`));
    for (const l of leases) pool.hide(l);
    // t1 was used again since.
    pool.acquire('pdf', 't1');
    pool.hide(leases[1]);
    const next = pool.acquire('pdf', 'new');
    expect(pool.leases).toHaveLength(CAPS.pdf);
    expect(pool.leases).not.toContain(leases[0]);
    expect(pool.leases).toContain(leases[1]);
    expect(pool.leases).toContain(next);
    // Frames on screen are never evicted (the cap may be passed then).
    for (const l of pool.leases) l.rect = { x: 0, y: 0, w: 1, h: 1 };
    pool.acquire('pdf', 'another');
    expect(pool.leases).toHaveLength(CAPS.pdf + 1);
  });
});
