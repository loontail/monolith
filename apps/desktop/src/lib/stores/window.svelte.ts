// The frameless window's own state and controls (docs/design/ui-v2.md 2.1). Outside the
// app (tests, a plain browser) every call is a no-op.

import { getCurrentWindow, type Window } from '@tauri-apps/api/window';

export class WindowStore {
  maximized = $state(false);
  focused = $state(true);
  #window: Window | null = null;

  /** Follows maximize and focus changes; returns the cleanup. */
  init(): () => void {
    const cleanups: (() => void)[] = [];
    const onFocus = () => (this.focused = true);
    const onBlur = () => (this.focused = false);
    window.addEventListener('focus', onFocus);
    window.addEventListener('blur', onBlur);
    this.focused = document.hasFocus();
    cleanups.push(() => {
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('blur', onBlur);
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
