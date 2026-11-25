// Short-lived notices (toasts) for the outcome of an action the user just took: a project
// that could not be added, a folder that could not be opened; and for a limit that has reset.
// Startup problems live in the title bar's warnings instead.

export type NoticeKind = 'info' | 'error';

export interface Notice {
  id: number;
  kind: NoticeKind;
  text: string;
}

/** How long a notice stays, in milliseconds. */
export const NOTICE_MS = 6000;

/**
 * Runs `run` once the page has been on screen for `ms`: what came while the window was in the tray
 * or minimized is still there when it is shown. Returns the cancel.
 */
export function whileShown(
  run: () => void,
  ms: number,
  page: Pick<Document, 'visibilityState' | 'addEventListener' | 'removeEventListener'> = document,
): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const follow = () => {
    clearTimeout(timer);
    if (page.visibilityState !== 'hidden') timer = setTimeout(run, ms);
  };
  page.addEventListener('visibilitychange', follow);
  follow();
  return () => {
    clearTimeout(timer);
    page.removeEventListener('visibilitychange', follow);
  };
}

export class NoticeStore {
  items = $state<Notice[]>([]);
  #next = 1;

  push(kind: NoticeKind, text: string): number {
    const id = this.#next++;
    // The same text twice in a row shows once.
    this.items = [...this.items.filter((n) => n.text !== text), { id, kind, text }].slice(-3);
    return id;
  }

  dismiss(id: number): void {
    this.items = this.items.filter((n) => n.id !== id);
  }
}
