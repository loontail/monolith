// A click that was meant (hard constraint 4). Dialogs that run something, or ask once more before they do,
// replace one button by the next in the same place: the second half of a double-click would land
// on a question nobody read. So such a button takes a click only when it is the user's own
// (`isTrusted`), a single one, and the button was there for `READ_MS` (a strip over a web page
// asks for less); until then it is shown disabled (`armed`), and the keyboard's focus is on the
// safe button (`safeFocus`).

/** Longer than a double-click of Windows' default (500 ms). */
export const READ_MS = 700;

/** What a click hands a store (a DOM event; tests pass `{ isTrusted: true }`). */
export interface UserEvent {
  readonly isTrusted: boolean;
  /** Which click of a sequence it is (0: the keyboard). */
  readonly detail?: number;
}

/** The user's click, or nothing. */
export function clicked(event: UserEvent | null | undefined): boolean {
  return event?.isTrusted === true;
}

export class Gate {
  /** The button may be pressed. */
  armed = $state(false);
  /**
   * It settles again over a button that was there already (its window or tab came back): it still
   * takes nothing until its time is up, but looks as it did, so it does not fade out and in again.
   */
  quiet = $state(false);
  #since = Number.POSITIVE_INFINITY;
  #timer: ReturnType<typeof setTimeout> | undefined;
  readonly #ms: number;
  readonly #now: () => number;

  /** `ms`: how long the button must be on screen. `now`: a clock in ms (tests pass their own). */
  constructor(ms: number = READ_MS, now: () => number = () => performance.now()) {
    this.#ms = ms;
    this.#now = now;
  }

  /**
   * The button (or what it would run) appeared or changed; `again`: it was on screen already and
   * only came back into view (`quiet`).
   */
  show(again = false): void {
    this.#since = this.#now();
    clearTimeout(this.#timer);
    // An effect that shows it must not depend on `armed`.
    const open = this.#ms <= 0;
    this.armed = open;
    this.quiet = again && !open;
    if (!open)
      this.#timer = setTimeout(() => {
        this.armed = true;
        this.quiet = false;
      }, this.#ms);
  }

  /** The button went: nothing is taken until it is shown again. */
  hide(): void {
    this.#since = Number.POSITIVE_INFINITY;
    clearTimeout(this.#timer);
    this.armed = false;
    this.quiet = false;
  }

  /** The button looks off: it waits for its time, unless it only came back into view. */
  get shut(): boolean {
    return !this.armed && !this.quiet;
  }

  /** Whether `event` is a click the user meant for the button as it is now. */
  takes(event: UserEvent): boolean {
    return clicked(event) && (event.detail ?? 0) <= 1 && this.#now() - this.#since >= this.#ms;
  }
}

/**
 * Moves the focus to the dialog's safe button (`data-safe`) whenever its phase becomes one that
 * asks: `use:safeFocus={phase}` around the buttons. Enter then never runs anything.
 */
export function safeFocus(node: HTMLElement, phase: string): { update(next: string): void } {
  const ASKS = ['review', 'ownSetup', 'shown', 'confirm'];
  let current = '';
  const apply = (next: string) => {
    if (next !== current && ASKS.includes(next)) node.querySelector<HTMLElement>('[data-safe]')?.focus();
    current = next;
  };
  apply(phase);
  return { update: apply };
}
