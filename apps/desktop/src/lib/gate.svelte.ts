// A click that was meant (D5, C4). Dialogs that run something, or ask once more before they do,
// replace one button by the next in the same place: the second half of a double-click would land
// on a question nobody read. So such a button takes a click only when it is the user's own
// (`isTrusted`), a single one, and the button was there for `READ_MS`; until then it is shown
// disabled (`armed`), and the keyboard's focus is on the safe button (`safeFocus`).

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
  #since = Number.POSITIVE_INFINITY;
  #timer: ReturnType<typeof setTimeout> | undefined;
  readonly #now: () => number;

  /** `now`: a clock in ms (tests pass their own). */
  constructor(now: () => number = () => performance.now()) {
    this.#now = now;
  }

  /** The button (or what it would run) appeared or changed. */
  show(): void {
    this.#since = this.#now();
    this.armed = false;
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => (this.armed = true), READ_MS);
  }

  /** Whether `event` is a click the user meant for the button as it is now. */
  takes(event: UserEvent): boolean {
    return clicked(event) && (event.detail ?? 0) <= 1 && this.#now() - this.#since >= READ_MS;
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
