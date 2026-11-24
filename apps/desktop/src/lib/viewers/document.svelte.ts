// One document in a viewer frame, as its tab sees it (W4-01): when to open it, what it last
// said, and what happens when the frame does not answer. The PDF and the HTML viewer share it.
//
// The tab's component is made and destroyed as the tab shows and hides; the frame stays. So a
// component that takes a frame which already holds its file replays what that frame last
// reported; otherwise it opens the file once the page says `ready`. A frame that does not
// start, or does not take a document, in time is removed (the next open makes a new one); so
// is one that never says what became of it, where the viewer sets a limit (a crashed renderer).

import { frames, newDoc, type Lease } from './frames.svelte';
import type { DocError, DocStatus, FromFrame, ToFrame } from './protocol';

/** How long a frame may take to start, or to say it received a document. */
export const ANSWER_MS = 15_000;

/** What opens a document: the message and what it transfers, or why there is none. */
export type Opened =
  | { ok: true; message: Extract<ToFrame, { type: 'open' }>; transfer: Transferable[] }
  | { ok: false; error: DocError };

export interface FrameDocumentOptions {
  /** The file and its version: a frame that holds this key needs no open. */
  key: () => string;
  /** Reads the file. `current()` turns false when another open took over or the tab hid. */
  open: (lease: Lease, doc: number, current: () => boolean) => Promise<Opened>;
  /** A message of the current document (`status` is already applied). */
  on: (message: FromFrame) => void;
  /** How long the document may stay `loading` after the frame took it; none: no limit. */
  limit?: () => number;
}

export class FrameDocument {
  status = $state<DocStatus>('loading');
  error = $state<DocError | null>(null);
  lease: Lease | null = null;
  readonly #o: FrameDocumentOptions;
  #alive = true;
  #timer: ReturnType<typeof setTimeout> | null = null;

  constructor(options: FrameDocumentOptions) {
    this.#o = options;
  }

  /** The tab's frame, ready or still starting. */
  attach(lease: Lease): void {
    this.lease = lease;
    if (!lease.ready) {
      this.#watch();
      return;
    }
    if (lease.loaded === this.#o.key()) {
      for (const m of lease.recall()) this.message(m);
      // It was still loading when its tab hid: the limit starts again.
      if (this.status === 'loading' && this.#o.limit) this.#watch(this.#o.limit(), 'timeout');
      return;
    }
    void this.#start();
  }

  /** A message from the frame. */
  message(m: FromFrame): void {
    const lease = this.lease;
    if (!lease) return;
    if (m.type === 'ready') {
      // A new page (first start, or it reloaded): whatever it held is gone.
      void this.#start();
      return;
    }
    if ('doc' in m && m.doc !== lease.doc) return;
    if (m.type === 'received') {
      this.#unwatch();
      if (this.#o.limit) this.#watch(this.#o.limit(), 'timeout');
    }
    if (m.type === 'status') {
      this.status = m.status;
      this.error = m.error;
      if (m.status !== 'loading') this.#unwatch();
      if (m.status === 'failed') lease.loaded = null;
    }
    this.#o.on(m);
  }

  /** Posts to the frame's current document. */
  post(message: ToFrame, transfer: Transferable[] = []): void {
    if (this.#alive) this.lease?.post(message, transfer);
  }

  /** The tab hid or closed. */
  destroy(): void {
    this.#alive = false;
    this.#unwatch();
  }

  async #start(): Promise<void> {
    const lease = this.lease;
    if (!lease) return;
    const doc = newDoc();
    lease.begin(doc);
    this.status = 'loading';
    this.error = null;
    this.#unwatch();
    const current = () => this.#alive && lease.doc === doc;
    const r = await this.#o
      .open(lease, doc, current)
      .catch((): Opened => ({ ok: false, error: 'unreadable' }));
    if (!current()) return;
    if (!r.ok) {
      this.status = 'failed';
      this.error = r.error;
      return;
    }
    // Only now: a tab hidden while the file was being read opens it again when it shows.
    lease.loaded = this.#o.key();
    this.#watch();
    lease.post(r.message, r.transfer);
  }

  #watch(ms = ANSWER_MS, error: DocError = 'render'): void {
    this.#unwatch();
    this.#timer = setTimeout(() => {
      this.#timer = null;
      if (!this.#alive || !this.lease) return;
      this.status = 'failed';
      this.error = error;
      frames.remove(this.lease);
    }, ms);
  }

  #unwatch(): void {
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = null;
  }
}
