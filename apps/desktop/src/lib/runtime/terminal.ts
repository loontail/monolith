// A TerminalSource that keeps what arrives before a view attaches. The producer side (an
// IPC channel, or a dev mock) calls push() / emit(); the view attaches and gets the kept
// chunks first, in order, then live ones. Nothing here inspects the bytes.

import type { InputCause } from '$lib/ipc/bindings';
import type { TerminalSource } from './ports';
import type { TerminalEvent } from './types';

/** The writes a terminal forwards to its process (all of them user actions). */
export interface TerminalIo {
  /** `cause`: the user event behind it (shell terminals only). */
  write(data: string, cause?: InputCause): void;
  resize(cols: number, rows: number): void;
  close(): void;
  /** Output was taken in (shell terminals only: a program that prints faster waits). */
  ack?(bytes: number): void;
}

/** Bytes kept for a view that has not attached yet; older chunks go first. */
export const PENDING_LIMIT = 2 * 1024 * 1024;

/** What was taken in is told in parts of at least this size, not with every frame. */
export const ACK_EVERY = 512 * 1024;

/** The runtime refuses larger sizes (task/p2-runtime-fixes); views never ask for more. */
export const MAX_COLS = 1000;
export const MAX_ROWS = 500;

/** One `terminal_write` carries at most this many UTF-8 bytes; a large paste goes in parts. */
export const MAX_WRITE_BYTES = 64 * 1024;

/** Splits text into parts of at most `max` UTF-8 bytes, never inside a character. */
export function chunkText(data: string, max = MAX_WRITE_BYTES): string[] {
  const parts: string[] = [];
  let part = '';
  let bytes = 0;
  for (const ch of data) {
    const cp = ch.codePointAt(0) ?? 0;
    const size = cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
    if (bytes + size > max && part !== '') {
      parts.push(part);
      part = '';
      bytes = 0;
    }
    part += ch;
    bytes += size;
  }
  if (part !== '') parts.push(part);
  return parts;
}

export class BufferedTerminal implements TerminalSource {
  id: string | null;
  /** The process ended or the terminal was closed: writes go nowhere. */
  closed = false;

  readonly #io: TerminalIo;
  #pending: { chunk: ArrayBuffer; replay: boolean }[] = [];
  #pendingBytes = 0;
  #taken = 0;
  #pendingEvents: TerminalEvent[] = [];
  #onOutput: ((chunk: ArrayBuffer, replay: boolean) => void) | null = null;
  #onEvent: ((event: TerminalEvent) => void) | null = null;

  constructor(io: TerminalIo, id: string | null = null) {
    this.#io = io;
    this.id = id;
  }

  /** Output from the process; `replay` for scrollback replayed by `terminal_attach`. */
  push(chunk: ArrayBuffer, replay = false): void {
    if (chunk.byteLength === 0) return;
    if (this.#onOutput) {
      this.#onOutput(chunk, replay);
      return;
    }
    this.#pending.push({ chunk, replay });
    this.#pendingBytes += chunk.byteLength;
    while (this.#pendingBytes > PENDING_LIMIT && this.#pending.length > 1) {
      const dropped = this.#pending.shift()?.chunk.byteLength ?? 0;
      this.#pendingBytes -= dropped;
      // Nobody will take it in.
      this.ack(dropped);
    }
  }

  /** The view (or nobody, in its place) has taken in `bytes` of what came. */
  ack(bytes: number): void {
    if (this.closed || !this.#io.ack) return;
    this.#taken += bytes;
    if (this.#taken < ACK_EVERY) return;
    this.#io.ack(this.#taken);
    this.#taken = 0;
  }

  /** A terminal event (title, bell, exit, sign-in result). */
  emit(event: TerminalEvent): void {
    if (event.type === 'exited') this.closed = true;
    if (this.#onEvent) this.#onEvent(event);
    else this.#pendingEvents.push(event);
  }

  attach(
    onOutput: (chunk: ArrayBuffer, replay: boolean) => void,
    onEvent?: (event: TerminalEvent) => void,
  ): () => void {
    this.#onOutput = onOutput;
    this.#onEvent = onEvent ?? null;
    const chunks = this.#pending;
    this.#pending = [];
    this.#pendingBytes = 0;
    for (const { chunk, replay } of chunks) onOutput(chunk, replay);
    if (onEvent) {
      const events = this.#pendingEvents;
      this.#pendingEvents = [];
      for (const event of events) onEvent(event);
    }
    return () => {
      if (this.#onOutput === onOutput) {
        this.#onOutput = null;
        this.#onEvent = null;
      }
    };
  }

  write(data: string, cause?: InputCause): void {
    if (this.closed || data === '') return;
    for (const part of chunkText(data)) this.#io.write(part, cause);
  }

  resize(cols: number, rows: number): void {
    if (this.closed || cols < 2 || rows < 1) return;
    this.#io.resize(Math.min(MAX_COLS, Math.floor(cols)), Math.min(MAX_ROWS, Math.floor(rows)));
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.#io.close();
  }
}
