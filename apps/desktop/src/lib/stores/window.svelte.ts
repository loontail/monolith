// The frameless window's own state and controls (docs/design/ui-v2.md 2.1). Outside the
// app (tests, a plain browser) every call is a no-op.

import { getCurrentWindow, type Window } from '@tauri-apps/api/window';

export class WindowStore {
  maximized = $state(false);
  /** The document has the focus. */
  #document = $state(true);
  /** Whether a page of the browser pane has it (`followEngine`). */
  #engine: () => boolean = () => false;
  /** The page is on screen (not minimized or hidden): open views may read (D1). */
  visible = $state(true);
  #window: Window | null = null;

  /**
   * A page in the browser pane has the keyboard. Its window is the engine's own, inside this one: the
   * document has lost the focus to it, and the toolkit says the window has (browser.md 2.0 rule 6).
   */
  get engineFocused(): boolean {
    return this.#engine();
  }

  /** The user is in this window: in its document or in a page of the browser pane. */
  get focused(): boolean {
    return this.#document || this.engineFocused;
  }

  /** Where the pane says whether one of its pages has the focus (its `Focused` and `Blurred`). */
  followEngine(focused: () => boolean): void {
    this.#engine = focused;
  }

  /** Follows maximize and focus changes; returns the cleanup. */
  init(): () => void {
    const cleanups: (() => void)[] = [];
    const onFocus = () => (this.#document = true);
    const onBlur = () => (this.#document = false);
    const onVisibility = () => (this.visible = document.visibilityState !== 'hidden');
    window.addEventListener('focus', onFocus);
    window.addEventListener('blur', onBlur);
    document.addEventListener('visibilitychange', onVisibility);
    this.#document = document.hasFocus();
    onVisibility();
    cleanups.push(() => {
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('visibilitychange', onVisibility);
    });
    try {
      this.#window = getCurrentWindow();
    } catch {
      return () => cleanups.forEach((c) => c());
    }
    const sync = () =>
      this.#window
        ?.isMaximized()
        .then((m) => (this.maximized = m))
        .catch(() => {});
    void sync();
    let disposed = false;
    this.#window
      .onResized(() => void sync())
      .then((unlisten) => (disposed ? unlisten() : cleanups.push(unlisten)))
      .catch(() => {});
    // The OS window's focus (W3-11): WebView2 keeps the page's focus while the window is
    // minimized or another app is in front, so only the window's own events say it.
    this.#window
      .onFocusChanged(({ payload }) => (this.#document = payload))
      .then((unlisten) => (disposed ? unlisten() : cleanups.push(unlisten)))
      .catch(() => {});
    return () => {
      disposed = true;
      cleanups.forEach((c) => c());
    };
  }

  minimize(): void {
    this.#window?.minimize().catch(() => {});
  }

  toggleMaximize(): void {
    this.#window?.toggleMaximize().catch(() => {});
  }

  close(): void {
    this.#window?.close().catch(() => {});
  }
}
