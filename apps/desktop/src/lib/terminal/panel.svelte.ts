// The terminal panel's state (W3-15; ADR 0012): the user's own shells as tabs, each tab one
// or more side-by-side panes. Hidden at start and lazy: nothing is detected or started
// before the user opens the panel (Ctrl+`), and only the user's clicks and keys start,
// split, rename, clear or end a terminal. The panel never writes into a shell: its only
// path to a shell's input is the view's input gate (./input.ts), fed by the user's events.
//
// It knows no chat. The folder a new terminal starts in comes from `folder()` (./folder.ts
// reads the open chat's, worktree's or project's folder, and nothing else).

import { InputGate } from './input';
import type { ShellHandle, ShellInfo, ShellKind, ShellPort, ShellsView, TerminalSize } from './shells';

/** Panes side by side in one tab. */
export const MAX_PANES = 4;
/** Where "the first-use tip was dismissed" is remembered (a per-window convenience). */
const TIP_KEY = 'monolith.terminal.tipSeen';

export type PaneState = 'starting' | 'running' | 'exited' | 'failed';

export interface ShellPane {
  readonly id: string;
  shellId: string | null;
  kind: ShellKind | null;
  /** The folder it was asked to start in (null: the home folder). */
  cwd: string | null;
  /** The core's folder (after a fallback to home when the asked one was gone). */
  startedIn: string | null;
  cwdFallback: boolean;
  /** The program's title (xterm.js), shown when the tab has no name. */
  title: string;
  state: PaneState;
  exitCode: number | null;
  error: string | null;
}

export interface ShellTab {
  readonly id: string;
  /** The user's name for the tab; null shows the shell's title or kind. */
  name: string | null;
  panes: ShellPane[];
  activePane: string;
}

export interface PanelDeps {
  port: () => ShellPort;
  /** The folder a new terminal starts in: the open chat's, worktree's or project's. */
  folder: () => string | null;
  /** The user's default shell ('auto' or a kind). */
  preferred: () => ShellKind | 'auto';
}

function loadTipSeen(): boolean {
  try {
    return globalThis.localStorage?.getItem(TIP_KEY) === '1';
  } catch {
    return false;
  }
}

export class ShellPanelStore {
  tabs = $state<ShellTab[]>([]);
  activeTab = $state<string | null>(null);
  detected = $state<ShellsView | null>(null);
  /** Why the last start failed (shown in the panel until the next start). */
  problem = $state<string | null>(null);
  tipSeen = $state(loadTipSeen());
  /** The panel has been opened in this window (the lazy start ran). */
  started = $state(false);

  // The views' sources and input gates: class instances, kept out of the reactive state
  // (a view reads them once, when it mounts).
  /* eslint-disable svelte/prefer-svelte-reactivity */
  readonly #handles = new Map<string, ShellHandle>();
  readonly #gates = new Map<string, InputGate>();
  /* eslint-enable svelte/prefer-svelte-reactivity */
  readonly #deps: PanelDeps;
  #counter = 0;
  #starting: Promise<void> | null = null;

  constructor(deps: PanelDeps) {
    this.#deps = deps;
  }

  get active(): ShellTab | undefined {
    return this.tabs.find((t) => t.id === this.activeTab);
  }

  /** The running shell behind a pane, for its view. */
  handle(paneId: string): ShellHandle | undefined {
    return this.#handles.get(paneId);
  }

  /** The pane's input gate (its write counter). */
  gate(paneId: string): InputGate {
    let gate = this.#gates.get(paneId);
    if (!gate) {
      gate = new InputGate();
      this.#gates.set(paneId, gate);
    }
    return gate;
  }

  pane(paneId: string): ShellPane | undefined {
    for (const tab of this.tabs) {
      const pane = tab.panes.find((p) => p.id === paneId);
      if (pane) return pane;
    }
    return undefined;
  }

  /** The shell a new terminal starts: the user's pick when installed, else the default. */
  defaultKind(): ShellKind | null {
    const preferred = this.#deps.preferred();
    const found = this.detected?.shells ?? [];
    if (preferred !== 'auto' && found.some((s) => s.kind === preferred)) return preferred;
    return this.detected?.default ?? null;
  }

  /**
   * The user opened the panel. The first time: the shells a UI reload left running are
   * attached again, or the default shell starts in the open chat's folder.
   */
  opened(size: TerminalSize): Promise<void> {
    this.#starting ??= this.#start(size);
    return this.#starting;
  }

  async #start(size: TerminalSize): Promise<void> {
    this.started = true;
    const port = this.#deps.port();
    const [detected, list] = await Promise.all([port.detect(), port.list()]);
    if (detected.status === 'ok') this.detected = detected.data;
    else this.problem = detected.error.message;
    const running = list.status === 'ok' ? list.data.filter((s) => !s.ended) : [];
    for (const info of running) {
      const attached = await port.attach(info.shellId);
      if (attached.status !== 'ok') continue;
      const pane = this.#newPane(info.kind, info.cwd);
      this.#addTab(pane);
      this.#running(pane.id, attached.data);
    }
    if (this.tabs.length === 0 && detected.status === 'ok') await this.newTerminal(null, size);
  }

  /** A new tab with a shell of `kind` (the default when null) in the open chat's folder. */
  async newTerminal(kind: ShellKind | null, size: TerminalSize): Promise<void> {
    const pane = this.#newPane(kind ?? this.defaultKind(), this.#deps.folder());
    this.#addTab(pane);
    await this.#launch(pane.id, size);
  }

  /** A second shell beside the active one, of the same kind and in the same folder. */
  async split(size: TerminalSize): Promise<void> {
    const tab = this.active;
    if (!tab || tab.panes.length >= MAX_PANES) return;
    const from = tab.panes.find((p) => p.id === tab.activePane);
    const pane = this.#newPane(from?.kind ?? this.defaultKind(), from ? from.cwd : this.#deps.folder());
    tab.panes.push(pane);
    tab.activePane = pane.id;
    await this.#launch(pane.id, size);
  }

  /** Starts a new shell in a pane whose shell ended (the user's Restart). */
  async restart(paneId: string, size: TerminalSize): Promise<void> {
    const pane = this.pane(paneId);
    if (!pane || pane.state === 'running' || pane.state === 'starting') return;
    this.#handles.get(paneId)?.source.close();
    this.#handles.delete(paneId);
    this.#gates.delete(paneId);
    await this.#launch(paneId, size);
  }

  /** Ends a pane's shell and removes the pane (and its tab when it was the last). */
  kill(paneId: string): void {
    const tab = this.tabs.find((t) => t.panes.some((p) => p.id === paneId));
    this.#handles.get(paneId)?.source.close();
    this.#handles.delete(paneId);
    this.#gates.delete(paneId);
    if (!tab) return;
    const index = tab.panes.findIndex((p) => p.id === paneId);
    tab.panes.splice(index, 1);
    if (tab.panes.length === 0) {
      this.#removeTab(tab.id);
      return;
    }
    if (tab.activePane === paneId) tab.activePane = (tab.panes[Math.max(0, index - 1)] as ShellPane).id;
  }

  /** Ends every shell of a tab and removes it. */
  closeTab(tabId: string): void {
    const tab = this.tabs.find((t) => t.id === tabId);
    if (!tab) return;
    for (const pane of [...tab.panes]) this.kill(pane.id);
  }

  select(tabId: string): void {
    if (this.tabs.some((t) => t.id === tabId)) this.activeTab = tabId;
  }

  focusPane(paneId: string): void {
    const tab = this.tabs.find((t) => t.panes.some((p) => p.id === paneId));
    if (!tab) return;
    tab.activePane = paneId;
    this.activeTab = tab.id;
  }

  /** The user's name for a tab; an empty name returns to the shell's own title. */
  rename(tabId: string, name: string): void {
    const tab = this.tabs.find((t) => t.id === tabId);
    if (tab) tab.name = name.trim().slice(0, 80) || null;
  }

  setTitle(paneId: string, title: string): void {
    const pane = this.pane(paneId);
    if (pane) pane.title = title.slice(0, 200);
  }

  /** The shell ended on its own (`exit`) or was closed. */
  markExited(paneId: string, exitCode: number | null): void {
    const pane = this.pane(paneId);
    if (!pane) return;
    pane.state = 'exited';
    pane.exitCode = exitCode;
  }

  dismissTip(): void {
    this.tipSeen = true;
    try {
      globalThis.localStorage?.setItem(TIP_KEY, '1');
    } catch {
      // No storage: the tip stays dismissed for this run.
    }
  }

  #newPane(kind: ShellKind | null, cwd: string | null): ShellPane {
    return {
      id: `p${++this.#counter}`,
      shellId: null,
      kind,
      cwd,
      startedIn: null,
      cwdFallback: false,
      title: '',
      state: 'starting',
      exitCode: null,
      error: null,
    };
  }

  #addTab(pane: ShellPane): void {
    const tab: ShellTab = { id: `t${++this.#counter}`, name: null, panes: [pane], activePane: pane.id };
    this.tabs.push(tab);
    this.activeTab = tab.id;
  }

  #removeTab(tabId: string): void {
    const index = this.tabs.findIndex((t) => t.id === tabId);
    if (index < 0) return;
    this.tabs.splice(index, 1);
    if (this.activeTab === tabId)
      this.activeTab = this.tabs[Math.min(index, this.tabs.length - 1)]?.id ?? null;
  }

  async #launch(paneId: string, size: TerminalSize): Promise<void> {
    const pane = this.pane(paneId);
    if (!pane) return;
    pane.state = 'starting';
    pane.error = null;
    pane.exitCode = null;
    this.problem = null;
    const result = await this.#deps.port().open(pane.kind, pane.cwd, size);
    if (result.status === 'error') {
      const still = this.pane(paneId);
      if (still) {
        still.state = 'failed';
        still.error = result.error.message;
      }
      this.problem = result.error.message;
      return;
    }
    if (!this.pane(paneId)) {
      // Closed while it started: end the new shell too.
      result.data.source.close();
      return;
    }
    this.#running(paneId, result.data);
  }

  #running(paneId: string, handle: ShellHandle): void {
    const pane = this.pane(paneId);
    if (!pane) return;
    const info: ShellInfo = handle.info;
    this.#handles.set(paneId, handle);
    pane.shellId = info.shellId;
    pane.kind = info.kind;
    pane.startedIn = info.cwd;
    pane.cwdFallback = info.cwdFallback;
    pane.state = info.ended ? 'exited' : 'running';
    pane.exitCode = info.exitCode;
  }
}
