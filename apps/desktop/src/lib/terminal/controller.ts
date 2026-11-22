// One xterm.js terminal bound to a TerminalSource (docs/design/ui-sessions.md 2). The
// controller outlives the component that shows it: switching chats moves its element out
// of the page and back, so scrollback and state survive, and WebGL is released while it is
// hidden (brief 11). Output is batched per frame; input is only what the user typed or
// pasted into the focused terminal.

import '@xterm/xterm/css/xterm.css';
import { FitAddon } from '@xterm/addon-fit';
import { Unicode11Addon } from '@xterm/addon-unicode11';
import type { WebglAddon } from '@xterm/addon-webgl';
import { Terminal, type IDisposable, type ILink, type ILinkProvider } from '@xterm/xterm';
import type { TerminalSource } from '$lib/runtime/ports';
import type { TerminalEvent } from '$lib/runtime/types';
import { OutputBatcher } from './batch';
import { contextMenuAction, terminalKeyAction, xtermHandlesKey } from './keys';
import { findLinks } from './links';
import { RESIZE_DEBOUNCE_MS, TERMINAL_OPTIONS } from './theme';

export type Renderer = 'webgl' | 'dom';

export interface ControllerHooks {
  /** A link the user activated; the caller shows the confirm dialog. */
  onLink(url: string): void;
  /** Title, bell, exit and sign-in events of the source. */
  onEvent?(event: TerminalEvent): void;
  onFocusChange?(focused: boolean): void;
  /** The renderer in use changed (WebGL, or the DOM fallback). */
  onRenderer?(renderer: Renderer): void;
}

export class TerminalController {
  readonly source: TerminalSource;
  readonly term: Terminal;
  readonly host: HTMLDivElement;
  renderer: Renderer = 'dom';

  #hooks: ControllerHooks;
  #fit = new FitAddon();
  #webgl: WebglAddon | null = null;
  #wantWebgl = true;
  #opened = false;
  #mounted = false;
  #observer: ResizeObserver | null = null;
  #resizeTimer: ReturnType<typeof setTimeout> | null = null;
  #batcher: OutputBatcher;
  #detach: () => void;
  #disposables: IDisposable[] = [];
  #disposed = false;
  /** Replayed scrollback still being parsed: xterm.js answers to queries in it are dropped. */
  #replaying = 0;

  constructor(source: TerminalSource, hooks: ControllerHooks) {
    this.source = source;
    this.#hooks = hooks;
    this.term = new Terminal({
      ...TERMINAL_OPTIONS,
      // OSC 8 hyperlinks go through the same confirm dialog as detected addresses.
      linkHandler: {
        activate: (_event, uri) => this.#hooks.onLink(uri),
        allowNonHttpProtocols: false,
      },
    });
    this.term.loadAddon(this.#fit);
    const unicode = new Unicode11Addon();
    this.term.loadAddon(unicode);
    this.term.unicode.activeVersion = '11';

    this.host = document.createElement('div');
    this.host.className = 'dardanus-terminal';
    this.host.addEventListener('contextmenu', this.#onContextMenu);

    this.term.attachCustomKeyEventHandler((event) => {
      const action = terminalKeyAction(event, this.term.hasSelection());
      if (action === 'copy' && event.type === 'keydown') {
        event.preventDefault();
        this.#copySelection();
      }
      return xtermHandlesKey(action);
    });

    this.#disposables.push(
      // The user's typing and pastes (onData is the only input path to the PTY). While a
      // replay is parsed, onData carries only xterm.js's answers to old queries: dropped.
      this.term.onData((data) => {
        if (this.#replaying === 0) this.source.write(data);
      }),
      // Legacy mouse reports that are not UTF-8: only plain ASCII survives the text IPC.
      this.term.onBinary((data) => {
        // eslint-disable-next-line no-control-regex
        if (this.#replaying === 0 && /^[\x00-\x7f]*$/.test(data)) this.source.write(data);
      }),
      this.term.onResize(({ cols, rows }) => {
        // Exposed for scripts/ui-snapshot.mjs (cell positions under the WebGL renderer).
        this.host.dataset.cols = String(cols);
        this.host.dataset.rows = String(rows);
        this.source.resize(cols, rows);
      }),
      this.term.registerLinkProvider(this.#linkProvider()),
    );

    this.#batcher = new OutputBatcher(
      (data) => this.term.write(data),
      (run) => requestAnimationFrame(run),
    );
    this.#detach = source.attach(
      (chunk, replay) => (replay ? this.#writeReplay(chunk) : this.#batcher.push(chunk)),
      (event) => this.#hooks.onEvent?.(event),
    );
  }

  setHooks(hooks: ControllerHooks): void {
    this.#hooks = hooks;
  }

  /** Shows the terminal in `container` (which must have a size). */
  mount(container: HTMLElement): void {
    if (this.#disposed) return;
    container.appendChild(this.host);
    this.#mounted = true;
    if (!this.#opened) {
      this.term.open(this.host);
      this.#opened = true;
      const textarea = this.term.textarea;
      if (textarea) {
        textarea.addEventListener('focus', this.#onFocus);
        textarea.addEventListener('blur', this.#onBlur);
      }
      // Measured again once the bundled fonts are in (the first measure may use a fallback).
      void document.fonts?.ready.then(() => {
        if (this.#disposed) return;
        this.term.options.fontFamily = TERMINAL_OPTIONS.fontFamily;
        this.fit();
      });
    }
    void this.#loadWebgl();
    this.#observer = new ResizeObserver(() => this.#scheduleFit());
    this.#observer.observe(container);
    this.fit();
  }

  /** Takes the terminal off the page; it keeps its buffer and keeps receiving output. */
  unmount(): void {
    this.#mounted = false;
    this.#observer?.disconnect();
    this.#observer = null;
    if (this.#resizeTimer) clearTimeout(this.#resizeTimer);
    this.#resizeTimer = null;
    // Hidden terminals give their WebGL context back (brief 11).
    this.#webgl?.dispose();
    this.#webgl = null;
    this.host.remove();
    if (this.term.textarea === document.activeElement) this.#hooks.onFocusChange?.(false);
  }

  focus(): void {
    this.term.focus();
  }

  fit(): void {
    if (!this.#mounted || !this.#opened || this.#disposed) return;
    const dims = this.#fit.proposeDimensions();
    if (!dims || !Number.isFinite(dims.cols) || !Number.isFinite(dims.rows)) return;
    const cols = Math.max(2, dims.cols);
    const rows = Math.max(1, dims.rows);
    if (cols !== this.term.cols || rows !== this.term.rows) this.term.resize(cols, rows);
  }

  dispose(): void {
    if (this.#disposed) return;
    this.unmount();
    this.#disposed = true;
    this.#detach();
    this.#batcher.dispose();
    for (const d of this.#disposables) d.dispose();
    this.term.textarea?.removeEventListener('focus', this.#onFocus);
    this.term.textarea?.removeEventListener('blur', this.#onBlur);
    this.host.removeEventListener('contextmenu', this.#onContextMenu);
    this.term.dispose();
  }

  #writeReplay(chunk: ArrayBuffer): void {
    // Live output that arrived before stays in order: it is written first.
    this.#batcher.flush();
    this.#replaying++;
    this.term.write(new Uint8Array(chunk), () => {
      this.#replaying = Math.max(0, this.#replaying - 1);
    });
  }

  #scheduleFit(): void {
    if (this.#resizeTimer) clearTimeout(this.#resizeTimer);
    this.#resizeTimer = setTimeout(() => {
      this.#resizeTimer = null;
      this.fit();
    }, RESIZE_DEBOUNCE_MS);
  }

  async #loadWebgl(): Promise<void> {
    if (!this.#wantWebgl || this.#webgl || !this.#opened) return;
    try {
      const { WebglAddon } = await import('@xterm/addon-webgl');
      if (!this.#mounted || this.#disposed || this.#webgl) return;
      const addon = new WebglAddon();
      addon.onContextLoss(() => {
        addon.dispose();
        if (this.#webgl === addon) this.#webgl = null;
        this.#setRenderer('dom');
      });
      this.term.loadAddon(addon);
      this.#webgl = addon;
      this.#setRenderer('webgl');
    } catch {
      // No WebGL2 (or it failed to start): the DOM renderer stays, for good.
      this.#wantWebgl = false;
      this.#setRenderer('dom');
    }
  }

  #setRenderer(renderer: Renderer): void {
    this.renderer = renderer;
    this.host.dataset.renderer = renderer;
    this.#hooks.onRenderer?.(renderer);
  }

  #copySelection(): void {
    const text = this.term.getSelection();
    if (text) void navigator.clipboard?.writeText(text).catch(() => {});
    this.term.clearSelection();
  }

  #onContextMenu = (event: MouseEvent): void => {
    event.preventDefault();
    if (contextMenuAction(this.term.hasSelection()) === 'copy') {
      this.#copySelection();
      return;
    }
    // The right click is the user's paste; term.paste() applies bracketed paste mode.
    void navigator.clipboard
      ?.readText()
      .then((text) => {
        if (text && !this.#disposed) this.term.paste(text);
      })
      .catch(() => {});
    this.focus();
  };

  #onFocus = (): void => this.#hooks.onFocusChange?.(true);
  #onBlur = (): void => this.#hooks.onFocusChange?.(false);

  #linkProvider(): ILinkProvider {
    return {
      provideLinks: (y, callback) => {
        const line = this.term.buffer.active.getLine(y - 1);
        if (!line) return callback(undefined);
        const text = line.translateToString(true);
        const links: ILink[] = findLinks(text).map((m) => ({
          range: { start: { x: m.start + 1, y }, end: { x: m.end, y } },
          text: m.url,
          decorations: { underline: true, pointerCursor: true },
          activate: (_event, url) => this.#hooks.onLink(url),
        }));
        callback(links.length > 0 ? links : undefined);
      },
    };
  }
}
