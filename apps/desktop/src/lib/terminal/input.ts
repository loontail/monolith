// What may reach a shell's input (W3-15, hard constraint 4; ADR 0012). xterm.js turns the
// user's keys, pastes and pointer events into `onData`, and it also answers queries that
// the program printed (device attributes, cursor and status reports, focus reports...)
// through the same `onData`. The gate tells them apart:
//
//   - a capture listener on the terminal's element arms a cause for the user event being
//     dispatched (keydown/keypress/input/composition: key; paste: paste; mouse and wheel:
//     pointer), and data emitted while it is armed carries that cause;
//   - data emitted while nothing is armed must parse as a terminal reply, or it is dropped;
//   - the core checks the claim again (shells/input.rs) and refuses a fake reply.
//
// The arm lasts until two timer turns after the event, so the IME text that xterm.js sends
// from its own setTimeout(0) after compositionend still counts as the key it is. Nothing
// here creates input: the gate only labels or drops what xterm.js emits.

import type { InputCause } from '$lib/ipc/bindings';

export type { InputCause };
export type UserCause = Exclude<InputCause, 'reply'>;

/** Writes per cause, the dropped data and the resizes of one terminal view. */
export interface InputTally {
  key: number;
  paste: number;
  pointer: number;
  reply: number;
  /** Data with no user event behind it that is not a reply: never sent. */
  dropped: number;
  resize: number;
}

export const emptyTally = (): InputTally => ({
  key: 0,
  paste: 0,
  pointer: 0,
  reply: 0,
  dropped: 0,
  resize: 0,
});

/** Longest write accepted as replies (as in the core). */
const MAX_REPLIES = 1024;

// The replies xterm.js 6.0.0 sends, one sequence each (shells/input.rs has the same list).
const REPLY = new RegExp(
  [
    // Cursor reports, status, window reports (no prefix, digits first).
    String.raw`\x1b\[\??\d[\d;:]*R`,
    String.raw`\x1b\[\d[\d;:]*[nt]`,
    // Device attributes (?, > or = prefix), keyboard flags (?...u), mode reports ($y).
    String.raw`\x1b\[[?>=][\d;:]*c`,
    String.raw`\x1b\[\?\d[\d;:]*u`,
    String.raw`\x1b\[[?>=]?\d[\d;:]*\$y`,
    // Focus reports.
    String.raw`\x1b\[[IO]`,
    // Colour replies.
    String.raw`\x1b\](?:4;\d+|1[0-2]);rgb:[0-9a-fA-F/]+(?:\x07|\x1b\\)`,
    // DECRQSS, XTVERSION, XTGETTCAP, DA3 strings.
    String.raw`\x1bP(?:[01]\$r|>\||[01]\+r|!\|)[\x20-\x7e]{0,250}?\x1b\\`,
  ].join('|'),
  'y',
);

/** `data` is one or more terminal replies and nothing else. */
export function isProtocolReply(data: string): boolean {
  if (data === '' || data.length > MAX_REPLIES) return false;
  let at = 0;
  while (at < data.length) {
    REPLY.lastIndex = at;
    const m = REPLY.exec(data);
    if (!m || m.index !== at || m[0].length === 0) return false;
    at += m[0].length;
  }
  return true;
}

/** Runs `run` after the timers queued so far, and those they queue, have run. */
export const afterTwoTurns = (run: () => void): void => {
  setTimeout(() => setTimeout(run, 0), 0);
};

const KEY_EVENTS = [
  'keydown',
  'keypress',
  'beforeinput',
  'input',
  'compositionstart',
  'compositionupdate',
  'compositionend',
];
const POINTER_EVENTS = ['mousedown', 'mouseup', 'mousemove', 'wheel', 'touchstart', 'touchmove', 'touchend'];

export class InputGate {
  readonly tally: InputTally = emptyTally();
  #armed: UserCause | null = null;
  #token = 0;
  #pointerDown = false;
  readonly #schedule: (run: () => void) => void;

  constructor(schedule: (run: () => void) => void = afterTwoTurns) {
    this.#schedule = schedule;
  }

  /** The cause of the user event being handled now, if any. */
  get armed(): UserCause | null {
    return this.#armed;
  }

  /** A user event of `cause` is being dispatched. */
  arm(cause: UserCause): void {
    this.#armed = cause;
    const token = ++this.#token;
    this.#schedule(() => {
      if (this.#token === token) this.#armed = null;
    });
  }

  /** Runs `fn` (a user action outside an event, e.g. the right-click paste) as `cause`. */
  during(cause: UserCause, fn: () => void): void {
    const previous = this.#armed;
    this.#armed = cause;
    try {
      fn();
    } finally {
      this.#armed = previous;
    }
  }

  /** The cause to send `data` with, or null to drop it (counted). */
  classify(data: string): InputCause | null {
    const cause: InputCause | null = this.#armed ?? (isProtocolReply(data) ? 'reply' : null);
    if (cause) this.tally[cause] += 1;
    else this.tally.dropped += 1;
    return cause;
  }

  /** A resize the view sent. */
  resized(): void {
    this.tally.resize += 1;
  }

  /**
   * Arms causes from the events that reach `host` (capture phase, before xterm.js's own
   * listeners) and, while a button is held over it, from the drag on `doc`. Returns the
   * function that removes the listeners.
   */
  listen(host: EventTarget, doc?: EventTarget): () => void {
    const onKey = () => this.arm('key');
    const onPaste = () => this.arm('paste');
    const onPointer = (event: Event) => {
      if (event.type === 'mousedown' || event.type === 'touchstart') this.#pointerDown = true;
      this.arm('pointer');
    };
    const onDocPointer = (event: Event) => {
      if (!this.#pointerDown) return;
      this.arm('pointer');
      if (event.type === 'mouseup' || event.type === 'touchend') this.#pointerDown = false;
    };
    const capture = { capture: true } as const;
    for (const type of KEY_EVENTS) host.addEventListener(type, onKey, capture);
    host.addEventListener('paste', onPaste, capture);
    for (const type of POINTER_EVENTS) host.addEventListener(type, onPointer, capture);
    const docEvents = ['mousemove', 'mouseup', 'touchmove', 'touchend'];
    if (doc) for (const type of docEvents) doc.addEventListener(type, onDocPointer, capture);
    return () => {
      for (const type of KEY_EVENTS) host.removeEventListener(type, onKey, capture);
      host.removeEventListener('paste', onPaste, capture);
      for (const type of POINTER_EVENTS) host.removeEventListener(type, onPointer, capture);
      if (doc) for (const type of docEvents) doc.removeEventListener(type, onDocPointer, capture);
    };
  }
}
