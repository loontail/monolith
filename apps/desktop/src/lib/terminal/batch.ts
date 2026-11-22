// Terminal output batching. Channel messages arrive one by one; the view joins everything
// that arrived within one animation frame into a single term.write(), so a flood costs one
// write per frame instead of one per message. xterm.js then parses in time slices of its
// own, which keeps input and painting responsive. Nothing looks at the bytes.

/** At most this much is handed to the terminal per frame; the rest waits a frame. */
export const MAX_FRAME_BYTES = 1024 * 1024;

export type Scheduler = (run: () => void) => unknown;

export class OutputBatcher {
  readonly #write: (data: Uint8Array) => void;
  readonly #schedule: Scheduler;
  #chunks: Uint8Array[] = [];
  #bytes = 0;
  #scheduled = false;
  #disposed = false;

  constructor(write: (data: Uint8Array) => void, schedule: Scheduler) {
    this.#write = write;
    this.#schedule = schedule;
  }

  /** Bytes waiting for the next frame. */
  get pending(): number {
    return this.#bytes;
  }

  push(chunk: ArrayBuffer | Uint8Array): void {
    if (this.#disposed || chunk.byteLength === 0) return;
    this.#chunks.push(chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk));
    this.#bytes += chunk.byteLength;
    if (!this.#scheduled) {
      this.#scheduled = true;
      this.#schedule(() => this.flush());
    }
  }

  /** Writes up to MAX_FRAME_BYTES now and schedules the rest. */
  flush(): void {
    this.#scheduled = false;
    if (this.#disposed || this.#bytes === 0) return;
    const take: Uint8Array[] = [];
    let size = 0;
    while (
      this.#chunks.length > 0 &&
      (size === 0 || size + (this.#chunks[0]?.byteLength ?? 0) <= MAX_FRAME_BYTES)
    ) {
      const chunk = this.#chunks.shift() as Uint8Array;
      take.push(chunk);
      size += chunk.byteLength;
    }
    this.#bytes -= size;
    this.#write(join(take, size));
    if (this.#bytes > 0) {
      this.#scheduled = true;
      this.#schedule(() => this.flush());
    }
  }

  dispose(): void {
    this.#disposed = true;
    this.#chunks = [];
    this.#bytes = 0;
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
