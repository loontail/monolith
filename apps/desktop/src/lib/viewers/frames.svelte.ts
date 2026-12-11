// The viewer frames' pool. Each frame is an `<iframe sandbox="allow-scripts
// allow-same-origin">` showing a page from the viewer origin, which Monolith's own WebView2
// handler serves (src-tauri/src/viewproto.rs) so that Tauri refuses its IPC.
//
// The frames live in one host element over the centre (ViewerFrames.svelte), not inside the
// tabs: Chromium reloads an iframe that moves in the DOM, so a frame that stays in one place
// keeps its document while its tab is hidden, and a tab that shows again gets it back as it
// was. A tab's ViewerFrame only reserves a slot; the host puts the tab's frame over it.
//
// Per page kind, at most CAPS frames live; above that the least recently used hidden one goes
// (its tab makes a new one, restored from the last view it reported). A closed tab's frame is
// reset and kept as the kind's one warm spare, or removed.

import { schemeOrigin } from '$lib/platform';
import { lookNow } from '@monolith/design-system/theme';
import {
  PAGES,
  parseFromFrame,
  type FromFrame,
  type Theme,
  type ToFrame,
  type ViewState,
  type ViewerPage,
} from './protocol';

/**
 * The viewer origin: the core's `monolith-view` protocol as Tauri serves it on this OS
 * (`http://monolith-view.localhost` on Windows, `monolith-view://localhost` elsewhere).
 */
export const VIEW_ORIGIN = schemeOrigin('monolith-view');
export const PAGE_URL: Readonly<Record<ViewerPage, string>> = Object.fromEntries(
  PAGES.map((page) => [page, `${VIEW_ORIGIN}/${page}/`]),
) as Record<ViewerPage, string>;

/** Live frames per kind. */
export const CAPS: Readonly<Record<ViewerPage, number>> = { pdf: 4, html: 6, model: 3 };

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type FrameHandler = (message: FromFrame) => void;

let nextDoc = 1;
/** A number for the next document (frames answer with it, so late answers are dropped). */
export function newDoc(): number {
  return nextDoc++;
}

export class Lease {
  readonly id: number;
  readonly page: ViewerPage;
  /** The tab it belongs to; null for the warm spare. */
  owner = $state<string | null>(null);
  /** Where its slot is, relative to the host; null while its tab is hidden. */
  rect = $state<Rect | null>(null);
  /** The last place it showed (a hidden frame keeps its size, so its document keeps its layout). */
  last = $state<Rect | null>(null);
  /**
   * Its slot is in a view that is made unseen behind the one on screen (a Handover's that comes): it
   * stands in its place and draws its document there, out of sight and out of reach, until the
   * view shows.
   */
  veiled = $state(false);
  /** The page said `ready` (its listener is up). */
  ready = $state(false);
  /** The frame element (bound by the host). */
  iframe = $state.raw<HTMLIFrameElement | null>(null);
  /** What it holds: the owner's key for the file and version it opened. */
  loaded: string | null = null;
  doc = 0;
  used = 0;
  /** The capability URL its document reads from (a file over 64 MiB), revoked on release. */
  capability: string | null = null;
  handler: FrameHandler | null = null;
  /** Runs when the frame leaves its owner (the tab closed, or the frame was removed). */
  onRelease: (() => void) | null = null;
  #queue: [ToFrame, Transferable[]][] = [];
  /** The last message of each kind from the document it holds. Not state: a tab that shows
   * again reads it once. */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity
  #said = new Map<FromFrame['type'], FromFrame>();

  constructor(id: number, page: ViewerPage) {
    this.id = id;
    this.page = page;
  }

  /** Posts to the frame, to the view origin only; queued until the page is ready. */
  post(message: ToFrame, transfer: Transferable[] = []): void {
    const target = this.iframe?.contentWindow;
    if (!this.ready || !target) {
      this.#queue.push([message, transfer]);
      return;
    }
    target.postMessage(message, VIEW_ORIGIN, transfer);
  }

  /** The page (re)started: whatever it held is gone. */
  started(): void {
    this.ready = true;
    this.loaded = null;
    const queue = this.#queue;
    this.#queue = [];
    for (const [m, t] of queue) this.post(m, t);
  }

  /** A new document: what the last one said is forgotten. */
  begin(doc: number): void {
    this.doc = doc;
    this.loaded = null;
    this.#said.clear();
  }

  /** Keeps a message of the current document, for a tab that shows again. */
  remember(message: FromFrame): void {
    if ('doc' in message && message.doc === this.doc) this.#said.set(message.type, message);
  }

  /** What the document last said: its state, its view, its counts. */
  recall(): FromFrame[] {
    return (['status', 'view', 'find', 'info', 'model', 'modelView', 'limit'] as const)
      .map((type) => this.#said.get(type))
      .filter((m) => m !== undefined);
  }

  /** The document shows (a frame in any other state is not worth keeping as the spare). */
  get shown(): boolean {
    const m = this.#said.get('status');
    return m?.type === 'status' && m.status === 'shown';
  }

  /** Runs and clears `onRelease`. */
  release(): void {
    const f = this.onRelease;
    this.onRelease = null;
    f?.();
  }

  /** Drops what was queued (a reset or a new document makes it stale). */
  clearQueue(): void {
    this.#queue = [];
  }
}

/** The last view each owner reported, for a frame made again after an eviction. Not state:
 * nothing renders from it. */
// eslint-disable-next-line svelte/prefer-svelte-reactivity
const views = new Map<string, ViewState>();

export class FramePool {
  leases = $state<Lease[]>([]);
  #next = 1;
  #clock = 0;

  /** The owner's frame: its own, the warm spare, or a new one (making room first). */
  acquire(page: ViewerPage, owner: string): Lease {
    let lease = this.leases.find((l) => l.page === page && l.owner === owner);
    if (!lease) {
      lease = this.leases.find((l) => l.page === page && l.owner === null);
      if (lease) lease.owner = owner;
    }
    if (!lease) {
      this.#makeRoom(page);
      lease = new Lease(this.#next++, page);
      lease.owner = owner;
      this.leases.push(lease);
    }
    lease.used = ++this.#clock;
    return lease;
  }

  /** The owner's tab is hidden: the frame stays, out of sight, without a handler. */
  hide(lease: Lease): void {
    if (lease.rect) lease.last = lease.rect;
    lease.rect = null;
    lease.veiled = false;
    lease.handler = null;
    lease.used = ++this.#clock;
  }

  /** Frees the frames of tabs that are gone: one reset spare per kind, the rest removed. */
  sweep(open: ReadonlySet<string>): void {
    for (const lease of [...this.leases]) {
      if (lease.owner === null || open.has(lease.owner)) continue;
      views.delete(lease.owner);
      lease.release();
      const spare = this.leases.some((l) => l !== lease && l.page === lease.page && l.owner === null);
      // A frame whose document did not show may be busy or gone: not kept.
      if (spare || !lease.ready || !lease.shown) {
        this.remove(lease);
        continue;
      }
      lease.owner = null;
      lease.rect = null;
      lease.handler = null;
      lease.begin(0);
      lease.clearQueue();
      lease.post({ v: 1, type: 'reset' });
    }
  }

  remove(lease: Lease): void {
    lease.release();
    this.leases = this.leases.filter((l) => l !== lease);
  }

  #makeRoom(page: ViewerPage): void {
    for (;;) {
      const live = this.leases.filter((l) => l.page === page);
      if (live.length < CAPS[page]) return;
      const hidden = live.filter((l) => l.rect === null).sort((a, b) => a.used - b.used);
      const victim = hidden.find((l) => l.owner === null) ?? hidden[0];
      if (!victim) return;
      this.remove(victim);
    }
  }

  /** Routes a message: from a frame of ours (its window, the view origin), parsed with caps. */
  dispatch(event: MessageEvent): void {
    if (event.origin !== VIEW_ORIGIN || event.source === null) return;
    const lease = this.leases.find((l) => l.iframe?.contentWindow === event.source);
    if (!lease) return;
    const message = parseFromFrame(event.data);
    if (!message) return;
    if (message.type === 'ready') {
      if (message.page !== lease.page) return;
      lease.started();
    }
    lease.remember(message);
    if (message.type === 'view' && lease.owner && message.doc === lease.doc && message.pages > 0) {
      views.set(lease.owner, { page: message.page, scale: message.scale });
    }
    lease.handler?.(message);
  }

  /** Tells every ready frame the app's theme. */
  theme(look: FrameLook): void {
    for (const lease of this.leases) if (lease.ready) lease.post({ v: 1, type: 'theme', ...look });
  }
}

/** The view an owner last reported (page and zoom). */
export function lastView(owner: string): ViewState | null {
  return views.get(owner) ?? null;
}

export const frames = new FramePool();

/** What a frame is told of the app's look: its theme. */
export interface FrameLook {
  theme: Theme;
}

/** The look a document opens with; a change reaches open frames by message. */
export function appLook(): FrameLook {
  return { theme: lookNow().theme };
}
