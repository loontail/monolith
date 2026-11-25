// Terminal output batching. Channel messages arrive one by one; the view joins everything
// that arrived within one animation frame into a single term.write(), so a flood costs one
// write per frame instead of one per message. xterm.js then parses in time slices of its
// own, which keeps input and painting responsive. Nothing looks at the bytes.
//
// - One piece at a time: the next one goes to the terminal when it has parsed the one before, so
//   what it has not parsed waits here, and xterm.js never meets the mark (50 MB) where it throws
//   output away.
// - A page that shows nothing (the window is in the tray or minimized) has no frames, and shells go
//   on: there the output goes to the terminal from a timer. xterm.js parses without painting, so
//   the screen, the modes and the scrollback are right when the window comes back, and a program
//   that asks the terminal something is answered. Its timers run once a second there, so a piece may
//   be larger (nothing has to stay smooth).
// - Nothing is dropped. `parsed` tells the shell's host what the terminal has taken in; a program that
//   prints faster than that waits (src-tauri/src/shells), so nothing piles up either.

/** At most this much is handed to the terminal at once; the rest waits. */
export const MAX_FRAME_BYTES = 1024 * 1024;
/** The same while the page is hidden. */
export const MAX_HIDDEN_BYTES = 4 * 1024 * 1024;

export type Scheduler = (run: () => void) => unknown;

export interface BatcherDeps {
  /** Hands a piece to the terminal; `done` once it is parsed. */
  write(data: Uint8Array, done: () => void): void;
  /** Runs when the next frame is due (the first piece after a pause). */
  frame: Scheduler;
  /** Runs in a task of its own, without a frame between (the next piece of a flood). */
  soon?: Scheduler;
  /** The page has no frames now. */
  hidden?(): boolean;
  /** The terminal has taken in this many bytes. */
  parsed?(bytes: number): void;
}

export class OutputBatcher {
  readonly #deps: BatcherDeps;
  #chunks: Uint8Array[] = [];
  #bytes = 0;
  #scheduled = false;
  /** The terminal parses a piece. */
  #writing = false;
  /** Handed over and not parsed yet. */
  #inFlight = 0;
  #disposed = false;

  constructor(deps: BatcherDeps) {
    this.#deps = deps;
  }

  /** Bytes that wait. */
  get pending(): number {
    return this.#bytes;
  }

  push(chunk: ArrayBuffer | Uint8Array): void {
    if (this.#disposed || chunk.byteLength === 0) return;
    this.#chunks.push(chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk));
    this.#bytes += chunk.byteLength;
    this.#schedule(this.#deps.frame);
  }

  /** Hands everything that waits to the terminal now: what is written next comes after it. */
  drain(): void {
    if (this.#disposed || this.#bytes === 0) return;
    const chunks = this.#chunks;
    const size = this.#bytes;
    this.#chunks = [];
    this.#bytes = 0;
    this.#write(chunks, size, () => {});
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    // What is left is taken in by nobody; the host must not wait for it.
    const left = this.#bytes + this.#inFlight;
    if (left > 0) this.#deps.parsed?.(left);
    this.#chunks = [];
    this.#bytes = 0;
  }

  #schedule(when: Scheduler): void {
    if (this.#scheduled || this.#writing || this.#disposed || this.#bytes === 0) return;
    this.#scheduled = true;
    when(() => {
      this.#scheduled = false;
      this.#next();
    });
  }

  /** Hands over the next piece; the one after it follows when it is parsed. */
  #next(): void {
    if (this.#disposed || this.#writing || this.#bytes === 0) return;
    const most = this.#deps.hidden?.() ? MAX_HIDDEN_BYTES : MAX_FRAME_BYTES;
    const take: Uint8Array[] = [];
    let size = 0;
    while (this.#chunks.length > 0 && (size === 0 || size + (this.#chunks[0]?.byteLength ?? 0) <= most)) {
      const chunk = this.#chunks.shift() as Uint8Array;
      take.push(chunk);
      size += chunk.byteLength;
    }
    this.#bytes -= size;
    this.#writing = true;
    this.#write(take, size, () => {
      this.#writing = false;
      this.#schedule(this.#deps.soon ?? this.#deps.frame);
    });
  }

  #write(chunks: Uint8Array[], size: number, then: () => void): void {
    this.#inFlight += size;
    this.#deps.write(join(chunks, size), () => {
      if (this.#disposed) return;
      this.#inFlight -= size;
      this.#deps.parsed?.(size);
      then();
    });
  }
}

function join(chunks: Uint8Array[], size: number): Uint8Array {
  if (chunks.length === 1) return chunks[0] as Uint8Array;
  const out = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

/** How long a frame may take before the timer runs instead (a hidden page has none). */
const NO_FRAME_MS = 250;

/** The next frame, or a little later when none comes. */
export function frameOrTimer(run: () => void): void {
  let done = false;
  const once = () => {
    if (done) return;
    done = true;
    cancelAnimationFrame(frame);
    clearTimeout(timer);
    run();
  };
  const timer = setTimeout(once, NO_FRAME_MS);
  const frame = requestAnimationFrame(once);
}

function messages(): Scheduler {
  const channel = new MessageChannel();
  const queue: (() => void)[] = [];
  channel.port1.onmessage = () => queue.shift()?.();
  return (run) => {
    queue.push(run);
    channel.port2.postMessage(null);
  };
}

let post: Scheduler | null = null;

/**
 * A task of its own, right away. A message, not a timer: in a hidden page a chain of timers is held
 * to one a minute after a while, and xterm.js's own timer would be the next link of it.
 */
export function soon(run: () => void): void {
  post ??= messages();
  post(run);
}
