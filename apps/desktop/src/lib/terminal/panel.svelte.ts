// The terminal panel's state (docs/design/redesign/shell.md 2.8; ADR 0013): the user's own shells, one
// per tab. Hidden at start and lazy: nothing is detected or started before the user opens the panel
// (Ctrl+`), and only the user's clicks and keys start or end a terminal. The panel never writes into
// a shell: its only path to a shell's input is the view's input gate (./input.ts), fed by the user's
// events.
//
// It knows no chat. The folder a new terminal starts in comes from `folder()` (./folder.ts
// reads the open chat's, worktree's or project's folder, and nothing else).

import type { Result } from '$lib/runtime/types';
import { InputGate } from './input';
import type { ShellCommand, ShellHandle, ShellKind, ShellPort, ShellsView, TerminalSize } from './shells';

export type ShellState = 'starting' | 'running' | 'exited' | 'failed';

export interface ShellTab {
  readonly id: string;
  /** Its name, whatever runs in it (`openStarted`); null: the program's title or the shell's name. */
  readonly label: string | null;
  shellId: string | null;
  kind: ShellKind | null;
  /** The folder it was asked to start in; null: the core's choice (home). */
  readonly asked: string | null;
  /** The folder it starts in: the core's answer (home when the asked one was gone), null until then. */
  cwd: string | null;
  cwdFallback: boolean;
  /** The program's title (xterm.js). */
  title: string;
  state: ShellState;
  exitCode: number | null;
  error: string | null;
}

/** What a shell the user starts takes before the panel measured itself (it resizes when shown). */
const UNMEASURED: TerminalSize = { cols: 100, rows: 8 };

/** Starts a tab's shell at a size. */
type StartShell = (size: TerminalSize) => Promise<Result<ShellHandle>>;

/**
 * A core command that starts the shell of a tab at a size, with its own command line (a new
 * worktree's setup, GP-4): `(size, output, events) => commands.shellOpenSetup(worktreeId, size.cols,
 * size.rows, output, events)`.
 */
export type StartCommand = (
  size: TerminalSize,
  ...channels: Parameters<ShellCommand>
) => ReturnType<ShellCommand>;

export interface PanelDeps {
  port: () => ShellPort;
  /** The folder a new terminal starts in: the open chat's, worktree's or project's. */
  folder: () => string | null;
  /** The user's default shell ('auto' or a kind). */
  preferred: () => ShellKind | 'auto';
  /** The panel is on screen. */
  shown: () => boolean;
  show: () => void;
  /** The user types in a terminal. */
  typing: () => boolean;
}

export class ShellPanelStore {
  tabs = $state<ShellTab[]>([]);
  activeTab = $state<string | null>(null);
  detected = $state<ShellsView | null>(null);
  /**
   * The user asked for a terminal: the active tab's view takes the keyboard once it can, its terminal
   * or, when its shell ended or did not start, its Restart.
   */
  wantsFocus = $state(false);
  /** What a new shell starts with: the panel's body, measured while it is on screen; null before. */
  #size: TerminalSize | null = null;
  /** The core's shells that wait for the panel's first measure (`openStarted`). */
  #measuring: (() => void)[] = [];

  // The views' sources and input gates: class instances, kept out of the reactive state
  // (a view reads them once, when it mounts).
  /* eslint-disable svelte/prefer-svelte-reactivity */
  readonly #handles = new Map<string, ShellHandle>();
  readonly #gates = new Map<string, InputGate>();
  readonly #starts = new Map<string, StartShell>();
  /* eslint-enable svelte/prefer-svelte-reactivity */
  readonly #deps: PanelDeps;
  #counter = 0;
  /** Puts the shells a UI reload left running in tabs, once. */
  #attached: Promise<void> | null = null;
  #opening: Promise<void> | null = null;
  /** It is the core's start of a tab that opens the panel: the focus stays where it is. */
  #quiet = false;
  /** Tabs of the core's on their way (`openStarted`): the panel starts no shell of its own beside them. */
  #coming = 0;

  constructor(deps: PanelDeps) {
    this.#deps = deps;
  }

  get active(): ShellTab | undefined {
    return this.tab(this.activeTab);
  }

  /** What a new shell starts with. */
  get size(): TerminalSize {
    return this.#size ?? UNMEASURED;
  }

  /** The panel measured its body on screen: new shells start at that size. */
  measured(size: TerminalSize): void {
    this.#size = size;
    for (const go of this.#measuring.splice(0)) go();
  }

  tab(id: string | null): ShellTab | undefined {
    return this.tabs.find((tab) => tab.id === id);
  }

  /** The running shell behind a tab, for its view. */
  handle(id: string): ShellHandle | undefined {
    return this.#handles.get(id);
  }

  /** The tab's input gate (its write counter). */
  gate(id: string): InputGate {
    let gate = this.#gates.get(id);
    if (!gate) {
      gate = new InputGate();
      this.#gates.set(id, gate);
    }
    return gate;
  }

  /** There is no shell to start: none was found on this computer. */
  get noShell(): boolean {
    return this.tabs.length === 0 && this.detected?.shells.length === 0;
  }

  /**
   * The panel came on screen. The first time the shells a UI reload left running are attached; where
   * there is no tab, the default shell starts. The terminal gets the keyboard when the user opened
   * the panel.
   */
  opened(): Promise<void> {
    if (!this.#quiet) this.wantsFocus = true;
    this.#quiet = false;
    this.#opening ??= this.#open();
    return this.#opening;
  }

  /**
   * Openings at once share the one tab it adds; the next opening is another once that tab is there,
   * also while its shell still starts (or never answers and the user closed it).
   */
  async #open(): Promise<void> {
    let id: string | null = null;
    try {
      await this.#attach();
      if (this.tabs.length === 0 && this.#coming === 0) id = await this.#addDefault();
    } finally {
      this.#opening = null;
    }
    if (id !== null) await this.#launch(id);
  }

  /** Before any shell starts: one that just started is not one that was left. */
  #attach(): Promise<void> {
    this.#attached ??= this.#attachAll();
    return this.#attached;
  }

  async #attachAll(): Promise<void> {
    const port = this.#deps.port();
    const list = await port.list();
    for (const info of list.status === 'ok' ? list.data : []) {
      if (info.ended) continue;
      const attached = await port.attach(info.shellId);
      if (attached.status !== 'ok') continue;
      const id = this.#add({ kind: info.kind, asked: info.cwd }, (size) =>
        port.open(info.kind, info.cwd, size),
      );
      this.#running(id, attached.data);
    }
  }

  /** A new tab with the default shell, in the open chat's, worktree's or project's folder. */
  async newTerminal(): Promise<void> {
    const id = await this.#addDefault();
    if (id !== null) await this.#launch(id);
  }

  /** The tab of `newTerminal`, before its shell starts; null: no shell was found. */
  async #addDefault(): Promise<string | null> {
    await this.#attach();
    const port = this.#deps.port();
    if (!this.detected?.shells.length) {
      const detected = await port.detect();
      this.detected = detected.status === 'ok' ? detected.data : null;
      if (this.detected?.shells.length === 0) return null;
      // What cannot be looked for cannot be started either: the tab says why.
    }
    const kind = this.#defaultKind();
    const folder = this.#deps.folder();
    const id = this.#add({ kind, asked: folder }, (size) => port.open(kind, folder, size));
    // Not before: the tab that was on screen would take it.
    this.wantsFocus = true;
    return id;
  }

  /**
   * A tab whose shell the core starts with a command line of its own (a new worktree's setup,
   * git-profiles.md 6.16), after the shells a UI reload left. The panel opens, the focus stays where
   * it is and a terminal the user types in stays on screen. Restart runs `command` again. Its first
   * output is at the panel's width: the shell starts once the panel measured itself, which the first
   * opening does after its chunk was loaded.
   */
  async openStarted(label: string, command: StartCommand): Promise<void> {
    const port = this.#deps.port();
    const start: StartShell = (size) => port.start((output, events) => command(size, output, events));
    this.#coming += 1;
    let id: string;
    try {
      if (!this.#deps.shown()) {
        this.#quiet = true;
        this.#deps.show();
      }
      await this.#attach();
      id = this.#add({ label }, start, !this.#deps.typing());
    } finally {
      this.#coming -= 1;
    }
    if (this.#size === null) await new Promise<void>((go) => this.#measuring.push(go));
    await this.#launch(id);
  }

  /** Starts a shell again in a tab whose shell ended or did not start (the user's Restart). */
  async restart(id: string): Promise<void> {
    const tab = this.tab(id);
    if (!tab || tab.state === 'running' || tab.state === 'starting') return;
    this.#release(id);
    tab.shellId = null;
    tab.title = '';
    this.wantsFocus = true;
    await this.#launch(id);
  }

  /** Ends a tab's shell and removes the tab; its left neighbour is next. */
  close(id: string): void {
    const index = this.tabs.findIndex((tab) => tab.id === id);
    if (index < 0) return;
    this.#release(id);
    this.#starts.delete(id);
    this.tabs.splice(index, 1);
    if (this.activeTab === id) this.activeTab = this.tabs[Math.max(0, index - 1)]?.id ?? null;
  }

  /** Shows a tab; with `focus` its terminal gets the keyboard. */
  select(id: string, focus = false): void {
    if (!this.tab(id)) return;
    this.activeTab = id;
    if (focus) this.wantsFocus = true;
  }

  setTitle(id: string, title: string): void {
    const tab = this.tab(id);
    if (tab) tab.title = title.slice(0, 200);
  }

  /**
   * The shell ended on its own (`exit`) or was closed. `focused`: its terminal had the keyboard, which
   * goes on to the tab's Restart (nothing can be typed into it any more).
   */
  markExited(id: string, exitCode: number | null, focused = false): void {
    const tab = this.tab(id);
    if (!tab) return;
    tab.state = 'exited';
    tab.exitCode = exitCode;
    if (focused && this.activeTab === id) this.wantsFocus = true;
  }

  /** The shell the user picked when it is installed, else the detected default. */
  #defaultKind(): ShellKind | null {
    const preferred = this.#deps.preferred();
    const found = this.detected?.shells ?? [];
    if (preferred !== 'auto' && found.some((s) => s.kind === preferred)) return preferred;
    return this.detected?.default ?? null;
  }

  #add(
    tab: { label?: string; kind?: ShellKind | null; asked?: string | null },
    start: StartShell,
    show = true,
  ): string {
    const id = `t${++this.#counter}`;
    this.tabs.push({
      id,
      label: tab.label ?? null,
      shellId: null,
      kind: tab.kind ?? null,
      asked: tab.asked ?? null,
      cwd: null,
      cwdFallback: false,
      title: '',
      state: 'starting',
      exitCode: null,
      error: null,
    });
    this.#starts.set(id, start);
    if (show || this.activeTab === null) this.activeTab = id;
    return id;
  }

  #release(id: string): void {
    this.#handles.get(id)?.source.close();
    this.#handles.delete(id);
    this.#gates.delete(id);
  }

  async #launch(id: string): Promise<void> {
    const tab = this.tab(id);
    const start = this.#starts.get(id);
    if (!tab || !start) return;
    tab.state = 'starting';
    tab.error = null;
    tab.exitCode = null;
    const result = await start(this.size);
    const still = this.tab(id);
    if (result.status === 'ok') {
      // Closed while it started: the new shell ends, too.
      if (still) this.#running(id, result.data);
      else result.data.source.close();
    } else if (still) {
      // A keyboard that was on its way to the terminal goes to the tab's Restart (ShellView).
      still.state = 'failed';
      still.error = result.error.message;
    }
  }

  #running(id: string, handle: ShellHandle): void {
    const tab = this.tab(id);
    if (!tab) return;
    const { info } = handle;
    this.#handles.set(id, handle);
    tab.shellId = info.shellId;
    tab.kind = info.kind;
    tab.cwd = info.cwd;
    tab.cwdFallback = info.cwdFallback;
    tab.state = info.ended ? 'exited' : 'running';
    tab.exitCode = info.exitCode;
  }
}
