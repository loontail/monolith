// One xterm.js terminal bound to a TerminalSource: the sign-in console of the add-account
// dialog (docs/design/chat-structured.md 6) and the user's shells in the terminal panel
// (W3-15). It uses the DOM renderer. Output is batched per frame, and parsed also while the
// window is not shown (./batch.ts); input is only what the user typed or pasted into the
// focused terminal. A shell terminal adds the input gate (every write names its user event,
// ./input.ts), find, the web-links addon and OSC 52.

import '@xterm/xterm/css/xterm.css';
import { FitAddon } from '@xterm/addon-fit';
import { SearchAddon } from '@xterm/addon-search';
import { Unicode11Addon } from '@xterm/addon-unicode11';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { Terminal, type IDisposable, type ILink, type ILinkProvider } from '@xterm/xterm';
import type { TerminalSource } from '$lib/runtime/ports';
import type { TerminalEvent } from '$lib/runtime/types';
import { onLook } from '$lib/theme.svelte';
import { frameOrTimer, OutputBatcher, soon } from './batch';
import { fixContrast } from './contrast';
import type { InputGate } from './input';
import { contextMenuAction, terminalKeyAction, xtermHandlesKey } from './keys';
import { findLinks } from './links';
import { osc52Text } from './osc52';
import { findOptions, RESIZE_DEBOUNCE_MS, TERMINAL_OPTIONS, terminalLook } from './theme';

export interface ControllerHooks {
  /** A link the user activated; the caller shows the confirm dialog. */
  onLink(url: string): void;
  /** Title, bell, exit and sign-in events of the source. */
  onEvent?(event: TerminalEvent): void;
  onFocusChange?(focused: boolean): void;
  /** The program set the window title (shell terminals; xterm.js parses it). */
  onTitle?(title: string): void;
}

export interface ControllerOptions {
  /** Shell terminals: every write names its user event or is a terminal reply. */
  gate?: InputGate;
  /** Find in the scrollback (the search addon). */
  search?: boolean;
  /** Addresses through the web-links addon instead of the built-in provider. */
  webLinks?: boolean;
  /** OSC 52: the program may set the clipboard; it is never read back. */
  osc52?: boolean;
  /** One of the app's actions has this chord in a terminal; without it every key is the PTY's. */
  bound?(event: KeyboardEvent): boolean;
  /** A key that stays the window's, whatever it is (Esc of the dialog a terminal stands in). */
  windowKey?(event: KeyboardEvent): boolean;
}

export class TerminalController {
  readonly source: TerminalSource;
  readonly term: Terminal;
  readonly host: HTMLDivElement;

  #hooks: ControllerHooks;
  #gate: InputGate | null;
  #unlisten: (() => void) | null = null;
  #unlook: () => void;
  #search: SearchAddon | null = null;
  /** What find looks for now, empty when it is closed. */
  #query = '';
  #fit = new FitAddon();
  #opened = false;
  #mounted = false;
  #observer: ResizeObserver | null = null;
  #resizeTimer: ReturnType<typeof setTimeout> | null = null;
  #batcher: OutputBatcher;
  #detach: () => void = () => {};
  #disposables: IDisposable[] = [];
  #disposed = false;
  /** Replayed scrollback still being parsed: xterm.js answers to queries in it are dropped. */
  #replaying = 0;

  constructor(source: TerminalSource, hooks: ControllerHooks, options: ControllerOptions = {}) {
    this.source = source;
    this.#hooks = hooks;
    this.#gate = options.gate ?? null;
    this.term = new Terminal({
      ...TERMINAL_OPTIONS,
      ...terminalLook(),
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
    if (options.search) {
      this.#search = new SearchAddon({ highlightLimit: 1000 });
      this.term.loadAddon(this.#search);
    }
    if (options.webLinks) this.term.loadAddon(new WebLinksAddon((_event, uri) => this.#hooks.onLink(uri)));
    if (options.osc52) {
      this.#disposables.push(
        this.term.parser.registerOscHandler(52, (data) => {
          const text = osc52Text(data);
          if (text) void navigator.clipboard?.writeText(text).catch(() => {});
          return true;
        }),
      );
    }

    this.host = document.createElement('div');
    this.host.className = 'monolith-terminal';
    this.host.addEventListener('contextmenu', this.#onContextMenu);

    this.term.attachCustomKeyEventHandler((event) => {
      // xterm.js leaves it alone: it reaches the window's own listeners.
      if (options.windowKey?.(event)) return false;
      const action = terminalKeyAction(
        event,
        this.term.hasSelection(),
        () => options.bound?.(event) ?? false,
      );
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
        if (this.#replaying === 0) this.#input(data);
      }),
      // Legacy mouse reports that are not UTF-8: only plain ASCII survives the text IPC.
      this.term.onBinary((data) => {
        // eslint-disable-next-line no-control-regex
        if (this.#replaying === 0 && /^[\x00-\x7f]*$/.test(data)) this.#input(data);
      }),
      this.term.onResize(({ cols, rows }) => {
        // Exposed for scripts/ui-snapshot.mjs (cell positions).
        this.host.dataset.cols = String(cols);
        this.host.dataset.rows = String(rows);
        this.#gate?.resized();
        this.source.resize(cols, rows);
      }),
      this.term.onTitleChange((title) => this.#hooks.onTitle?.(title)),
    );
    if (!options.webLinks) this.#disposables.push(this.term.registerLinkProvider(this.#linkProvider()));

    this.#batcher = new OutputBatcher({
      write: (data, done) => this.term.write(data, done),
      frame: frameOrTimer,
      soon,
      hidden: () => document.visibilityState === 'hidden',
      parsed: (bytes) => this.source.ack?.(bytes),
    });
    this.#unlook = onLook(() => this.#relook());
  }

  /** The app's theme, text size or code font changed: the open terminal follows. */
  #relook(): void {
    if (this.#disposed) return;
    const next = terminalLook(this.#query !== '');
    const { fontFamily, fontSize } = this.term.options;
    Object.assign(this.term.options, next);
    if (next.fontFamily !== fontFamily || next.fontSize !== fontSize) this.#measureAgain();
    if (this.#query) {
      // The matches' marks carry their colours: they are made again, at the match find is at.
      this.#search?.clearDecorations();
      this.#search?.findNext(this.#query, findOptions());
    }
    this.fit();
  }

  #setQuery(query: string): void {
    const toggled = (query !== '') !== (this.#query !== '');
    this.#query = query;
    if (toggled) this.term.options.theme = terminalLook(query !== '').theme;
  }

  /**
   * Starts taking the source's output, once the terminal has opened: rows xterm.js parses
   * before it is opened render with the wrong spacing in the DOM renderer. The source keeps
   * what arrives until then (a shell's replay after a UI reload, an early prompt).
   */
  #attachSource(): void {
    this.#detach = this.source.attach(
      (chunk, replay) => (replay ? this.#writeReplay(chunk) : this.#batcher.push(chunk)),
      (event) => this.#hooks.onEvent?.(event),
    );
  }

  /**
   * Measures the cells once the code font is in: the app's own font loads when it is first used,
   * so the first measure may be a fallback's. xterm.js measures when the family changes.
   */
  #measureAgain(): void {
    if (!this.#opened) return;
    const { fontFamily, fontSize } = terminalLook();
    void document.fonts
      ?.load(`${fontSize}px ${fontFamily}`)
      .then(() => {
        if (this.#disposed) return;
        this.term.options.fontFamily = 'monospace';
        this.term.options.fontFamily = terminalLook().fontFamily;
        this.fit();
      })
      .catch(() => {
        // The fallback that was measured stays.
      });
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
      fixContrast(this.term);
      this.#opened = true;
      const textarea = this.term.textarea;
      if (textarea) {
        textarea.addEventListener('focus', this.#onFocus);
        textarea.addEventListener('blur', this.#onBlur);
      }
      // Capture listeners on the host see each user event before xterm.js handles it.
      if (this.#gate) this.#unlisten = this.#gate.listen(this.host, document);
      this.#attachSource();
      this.#measureAgain();
    }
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

  /** Empties the scrollback and the screen of the view (nothing reaches the shell). */
  clear(): void {
    if (!this.#disposed) this.term.clear();
  }

  /**
   * Finds `query` in the scrollback, forwards or backwards; false when it is not there. Nothing to
   * look for is the same as a closed find.
   */
  find(query: string, backwards = false): boolean {
    if (!this.#search || this.#disposed) return false;
    if (query === '') {
      this.clearFind();
      return false;
    }
    this.#setQuery(query);
    return backwards
      ? this.#search.findPrevious(query, findOptions())
      : this.#search.findNext(query, findOptions());
  }

  /** Find is over: the matches go, and selections have the terminal's own colours again. */
  clearFind(): void {
    if (this.#disposed || this.#query === '') return;
    this.#setQuery('');
    this.#search?.clearDecorations();
    this.term.clearSelection();
  }

  dispose(): void {
    if (this.#disposed) return;
    this.unmount();
    this.#disposed = true;
    this.#unlisten?.();
    this.#unlisten = null;
    this.#unlook();
    this.#detach();
    this.#batcher.dispose();
    for (const d of this.#disposables) d.dispose();
    this.term.textarea?.removeEventListener('focus', this.#onFocus);
    this.term.textarea?.removeEventListener('blur', this.#onBlur);
    this.host.removeEventListener('contextmenu', this.#onContextMenu);
    this.term.dispose();
  }

  /** What xterm.js emitted: as it is, or through the shell's input gate. */
  #input(data: string): void {
    if (!this.#gate) {
      this.source.write(data);
      return;
    }
    const cause = this.#gate.classify(data);
    if (cause) this.source.write(data, cause);
  }

  #writeReplay(chunk: ArrayBuffer): void {
    // Live output that arrived before stays in order: it is written first.
    this.#batcher.drain();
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
        if (!text || this.#disposed) return;
        if (this.#gate) this.#gate.during('paste', () => this.term.paste(text));
        else this.term.paste(text);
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
