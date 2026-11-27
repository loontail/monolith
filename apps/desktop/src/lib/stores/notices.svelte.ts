// Short-lived notices for outcomes without a place of their own (docs/design/redesign/shell.md
// 2.15): a chat that was archived, a folder that could not be opened, a limit that has reset. An
// info goes after a while, an error stays until it is closed.

export type NoticeKind = 'info' | 'error';

export interface NoticeAction {
  label: string;
  run(): void;
}

export interface NoticeOptions {
  /** One thing the user can do about it (Undo). */
  action?: NoticeAction;
  /** It stays until it is closed, as errors do. */
  sticky?: boolean;
}

export interface Notice {
  id: number;
  kind: NoticeKind;
  text: string;
  action: NoticeAction | null;
  sticky: boolean;
}

/** How long a notice that goes by itself stays, in milliseconds. */
export const NOTICE_MS = 6000;
export const MAX_NOTICES = 4;

/** A notice the user was at does not go the moment they leave it. */
const LEAVE_MS = 1500;

type Page = Pick<Document, 'visibilityState' | 'addEventListener' | 'removeEventListener'>;

/**
 * Runs `run` once `card` was on screen for `ms`. The time does not pass while the window is hidden
 * (in the tray, minimized), nor while the pointer or the focus is on the card. Returns the cancel.
 */
export function expires(card: HTMLElement, run: () => void, ms: number, page: Page = document): () => void {
  let left = ms;
  let since = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let hovered = false;
  let focused = false;

  const follow = () => {
    if (timer !== undefined) left = Math.max(LEAVE_MS, left - (performance.now() - since));
    clearTimeout(timer);
    timer = undefined;
    if (hovered || focused || page.visibilityState === 'hidden') return;
    since = performance.now();
    timer = setTimeout(run, left);
  };
  const enter = () => {
    hovered = true;
    follow();
  };
  const leave = () => {
    hovered = false;
    follow();
  };
  const focus = () => {
    focused = true;
    follow();
  };
  const blur = (event: FocusEvent) => {
    focused = event.relatedTarget instanceof Node && card.contains(event.relatedTarget);
    follow();
  };
  page.addEventListener('visibilitychange', follow);
  card.addEventListener('pointerenter', enter);
  card.addEventListener('pointerleave', leave);
  card.addEventListener('focusin', focus);
  card.addEventListener('focusout', blur);
  follow();
  return () => {
    clearTimeout(timer);
    page.removeEventListener('visibilitychange', follow);
    card.removeEventListener('pointerenter', enter);
    card.removeEventListener('pointerleave', leave);
    card.removeEventListener('focusin', focus);
    card.removeEventListener('focusout', blur);
  };
}

export class NoticeStore {
  items = $state.raw<readonly Notice[]>([]);
  #next = 1;

  push(kind: NoticeKind, text: string, options: NoticeOptions = {}): number {
    const id = this.#next++;
    const notice: Notice = {
      id,
      kind,
      text,
      action: options.action ?? null,
      sticky: options.sticky === true || kind === 'error',
    };
    // The same text twice in a row shows once.
    const items = [...this.items.filter((n) => n.text !== text), notice];
    while (items.length > MAX_NOTICES) {
      // The oldest info gives way, one that goes by itself first; an error never does.
      const passing = items.findIndex((n) => !n.sticky && n.id !== id);
      const at = passing >= 0 ? passing : items.findIndex((n) => n.kind === 'info' && n.id !== id);
      if (at < 0) break;
      items.splice(at, 1);
    }
    this.items = items;
    return id;
  }

  dismiss(id: number): void {
    this.items = this.items.filter((n) => n.id !== id);
  }

  /** The notice's action, once. */
  act(id: number): void {
    const action = this.items.find((n) => n.id === id)?.action;
    this.dismiss(id);
    action?.run();
  }
}
