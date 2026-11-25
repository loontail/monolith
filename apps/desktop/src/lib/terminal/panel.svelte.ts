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
import type { ShellHandle, ShellKind, ShellPort, ShellsView, TerminalSize } from './shells';

export type ShellState = 'starting' | 'running' | 'exited' | 'failed';

export interface ShellTab {
  readonly id: string;
  /** Its name, whatever runs in it (`openStarted`); null: the program's title or the shell's name. */
  readonly label: string | null;
  /** Whose program it is, as its starter set it (a chat's CLI: the chat's id); null for a shell. */
  readonly tag: string | null;
  shellId: string | null;
  kind: ShellKind | null;
  /** The folder it starts in: the core's answer (home when the asked one was gone), null until then. */
  cwd: string | null;
  cwdFallback: boolean;
  /** The program's title (xterm.js). */
  title: string;
  state: ShellState;
  exitCode: number | null;
  error: string | null;
}

/** Starts a tab's shell at a size. */
export type StartShell = (size: TerminalSize) => Promise<Result<ShellHandle>>;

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
  /** The user asked for a terminal: the active tab's view takes the keyboard once it can. */
  wantsFocus = $state(false);
  /** What a new shell starts with; the panel keeps it up to date while it is on screen. */
  size: TerminalSize = { cols: 100, rows: 8 };

  // The views' sources and input gates: class instances, kept out of the reactive state
  // (a view reads them once, when it mounts).
  /* eslint-disable svelte/prefer-svelte-reactivity */
  readonly #handles = new Map<string, ShellHandle>();
  readonly #gates = new Map<string, InputGate>();
  /** How each tab's program starts again; a re-attached chat's CLI has none (its chat opens it). */
  readonly #starts = new Map<string, StartShell>();
  /* eslint-enable svelte/prefer-svelte-reactivity */
  readonly #deps: PanelDeps;
  #counter = 0;
  /** Puts the shells a UI reload left running in tabs, once. */
  #attached: Promise<void> | null = null;
  #opening: Promise<void> | null = null;
  /** It is the core's start of a tab that opens the panel: the focus stays where it is. */
  #quiet = false;

  constructor(deps: PanelDeps) {
    this.#deps = deps;
  }

  get active(): ShellTab | undefined {
    return this.tab(this.activeTab);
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
    this.#opening ??= this.#open().finally(() => (this.#opening = null));
    return this.#opening;
  }

  async #open(): Promise<void> {
    await this.#attach();
    if (this.tabs.length === 0) await this.newTerminal();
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
      const start: StartShell | null =
        info.kind === 'chat' ? null : (size) => port.open(info.kind, info.cwd, size);
      const id = this.#add({ kind: info.kind, label: info.label ?? undefined, tag: info.tag ?? null }, start);
      this.#running(id, attached.data);
    }
  }

  /** A new tab with the default shell, in the open chat's, worktree's or project's folder. */
  async newTerminal(): Promise<void> {
    await this.#attach();
    const port = this.#deps.port();
    if (!this.detected?.shells.length) {
      const detected = await port.detect();
      this.detected = detected.status === 'ok' ? detected.data : null;
      if (this.detected?.shells.length === 0) return;
      // What cannot be looked for cannot be started either: the tab says why.
    }
    const kind = this.#defaultKind();
    const folder = this.#deps.folder();
    const id = this.#add({ kind }, (size) => port.open(kind, folder, size));
    // Not before: the tab that was on screen would take it.
    this.wantsFocus = true;
    await this.#launch(id);
  }

  /**
   * A tab whose shell the core starts with a command of its own (a new worktree's setup,
   * git-profiles.md 6.16). The panel opens, the focus stays where it is and a terminal the user types
   * in stays on screen. Restart asks `start` again.
   */
  async openStarted(label: string, start: StartShell): Promise<void> {
    const id = this.#add({ label }, start, !this.#deps.typing());
    if (!this.#deps.shown()) {
      this.#quiet = true;
      this.#deps.show();
    }
    await this.#attach();
    await this.#launch(id);
  }

  /**
   * A tab whose program the core started on the user's click elsewhere (a chat's CLI, tagged with
   * the chat's id): it is added only once it runs, the panel opens on it and it takes the keyboard.
   * The start's refusal is the caller's to say. Restart asks `restart` (without the first click's
   * answers).
   */
  async openTagged(
    label: string,
    tag: string,
    start: StartShell,
    restart: StartShell,
  ): Promise<Result<null>> {
    await this.#attach();
    const result = await start(this.size);
    if (result.status === 'error') return result;
    const id = this.#add({ label, tag, kind: result.data.info.kind }, restart);
    this.#running(id, result.data);
    this.wantsFocus = true;
    if (!this.#deps.shown()) {
      this.#quiet = true;
      this.#deps.show();
    }
    return { status: 'ok', data: null };
  }

  /**
   * The running tab of `tag`'s program, shown and given the keyboard (after a reload the programs
   * that still run are attached first); false when none runs.
   */
  async showTagged(tag: string): Promise<boolean> {
    await this.#attach();
    const tab = this.tabs.find((t) => t.tag === tag && (t.state === 'running' || t.state === 'starting'));
    if (!tab) return false;
    this.select(tab.id, true);
    if (!this.#deps.shown()) {
      this.#quiet = true;
      this.#deps.show();
    }
    return true;
  }

  /** The tab's program can start again (a re-attached chat's CLI cannot: its chat opens it). */
  canRestart(id: string): boolean {
    return this.#starts.has(id);
  }

  /** Starts a shell again in a tab whose shell ended or did not start (the user's Restart). */
  async restart(id: string): Promise<void> {
    const tab = this.tab(id);
    if (!tab || tab.state === 'running' || tab.state === 'starting' || !this.#starts.has(id)) return;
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

  /** The shell ended on its own (`exit`) or was closed. */
  markExited(id: string, exitCode: number | null): void {
    const tab = this.tab(id);
    if (!tab) return;
    tab.state = 'exited';
    tab.exitCode = exitCode;
  }

  /** The shell the user picked when it is installed, else the detected default. */
  #defaultKind(): ShellKind | null {
    const preferred = this.#deps.preferred();
    const found = this.detected?.shells ?? [];
    if (preferred !== 'auto' && found.some((s) => s.kind === preferred)) return preferred;
    return this.detected?.default ?? null;
  }

  #add(
    tab: { label?: string; kind?: ShellKind | null; tag?: string | null },
    start: StartShell | null,
    show = true,
  ): string {
    const id = `t${++this.#counter}`;
    this.tabs.push({
      id,
      label: tab.label ?? null,
      tag: tab.tag ?? null,
      shellId: null,
      kind: tab.kind ?? null,
      cwd: null,
      cwdFallback: false,
      title: '',
      state: 'starting',
      exitCode: null,
      error: null,
    });
    if (start) this.#starts.set(id, start);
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
      still.state = 'failed';
      still.error = result.error.message;
      if (this.activeTab === id) this.wantsFocus = false;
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
