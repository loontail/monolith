// View state of the window besides its layout (stores/layout.svelte.ts): Settings, Search, the +
// menu, which projects are expanded, which chats hold a result not yet seen, and the few moves
// every area makes (open a chat, New chat, Inbox, a panel).

import { SvelteSet } from 'svelte/reactivity';
import type { ProjectId } from '$lib/ipc/client';
import type { SessionId } from '$lib/runtime/types';
import { isSection, type SettingsFocus, type SettingsSection } from '$lib/settings/sections';
import { LayoutStore, type ContextTab } from './layout.svelte';

export interface SettingsView {
  open: boolean;
  section: SettingsSection;
  focus: SettingsFocus | null;
}

/** Search's scopes, in their order. */
export const SEARCH_SCOPES = ['all', 'chats', 'files', 'commands', 'settings'] as const;
export type SearchScope = (typeof SEARCH_SCOPES)[number];
export interface SearchView {
  open: boolean;
  query: string;
  scope: SearchScope;
}

/** The + menu: its step, the project its File step starts in, and the text of its field. */
export type PlusStep = 'root' | 'file' | 'project' | 'git';
export interface PlusView {
  open: boolean;
  step: PlusStep;
  projectId: ProjectId | null;
  query: string;
}

/** Where the expanded projects are remembered (a per-window convenience, not a setting). */
const EXPANDED_KEY = 'monolith.sidebar.expanded';
/** Where the chats with a result not yet seen are remembered (the same kind of convenience). */
const UNSEEN_KEY = 'monolith.sidebar.unseen';
/** Where the last section of Settings is remembered (the same kind of convenience). */
const SECTION_KEY = 'monolith.settings.section';
const MAX_IDS = 500;

function loadIds(key: string): string[] {
  try {
    const raw = globalThis.localStorage?.getItem(key);
    const list: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(list)
      ? list.filter((x): x is string => typeof x === 'string').slice(0, MAX_IDS)
      : [];
  } catch {
    return [];
  }
}

function saveIds(key: string, ids: Iterable<string>): void {
  try {
    globalThis.localStorage?.setItem(key, JSON.stringify([...ids].slice(-MAX_IDS)));
  } catch {
    // No storage (private window, tests): the set lives for this run.
  }
}

function loadSection(): SettingsSection {
  try {
    const stored = globalThis.localStorage?.getItem(SECTION_KEY);
    return isSection(stored) ? stored : 'general';
  } catch {
    return 'general';
  }
}

export class UiStore {
  settings = $state<SettingsView>({ open: false, section: loadSection(), focus: null });
  search = $state<SearchView>({ open: false, query: '', scope: 'all' });
  plus = $state<PlusView>({ open: false, step: 'root', projectId: null, query: '' });
  /** The agent whose view the Agents panel shows; null: its list. */
  agentKey = $state.raw<{ chatId: SessionId; key: string } | null>(null);
  /** Several agents were asked for: the list points them out once. */
  agentsAsked = $state.raw<{ chatId: SessionId; keys: readonly string[] } | null>(null);
  #composer = $state<ProjectId | null>(null);
  /**
   * The project New chat starts a chat in, when the user picked one (or New chat showed in it). While
   * New chat is the head on screen its project's tabs come with it.
   */
  get composerProjectId(): ProjectId | null {
    return this.#composer;
  }
  set composerProjectId(id: ProjectId | null) {
    this.#composer = id;
    if (id !== null) this.#layout.moveNew(id);
  }
  /** A terminal has the keyboard focus: its keys belong to the program in it. */
  terminalFocused = $state(false);
  expanded = new SvelteSet<ProjectId>(loadIds(EXPANDED_KEY));
  /**
   * Chats with a finished answer the user has not dealt with yet (the green dot): it stays while its
   * chat is on screen, as the reference draws the open chat, and goes once the user leaves it.
   */
  unseen = new SvelteSet<SessionId>(loadIds(UNSEEN_KEY));
  /** Projects whose chat list shows every chat, not only the first few. */
  allShown = new SvelteSet<ProjectId>();

  readonly #layout: LayoutStore;
  readonly #focused: () => boolean;
  /** The chat that was on screen while the user looked at the window. */
  #looked: SessionId | null = null;

  /** `focused`: the user looks at the window. */
  constructor(layout: LayoutStore = new LayoutStore({ storage: null }), focused: () => boolean = () => true) {
    this.#layout = layout;
    this.#focused = focused;
  }

  // ---- Settings, Search, the + menu: one at a time ----

  /** Settings, at a section (else the last one) and at something in it. */
  openSettings(section?: SettingsSection, focus: SettingsFocus | null = null): void {
    this.closeSearch();
    this.closePlus();
    this.showSection(section ?? this.settings.section, focus);
    this.settings.open = true;
  }

  /** The section the Settings window shows; remembered for the next time. */
  showSection(section: SettingsSection, focus: SettingsFocus | null = null): void {
    this.settings.section = section;
    this.settings.focus = focus;
    try {
      globalThis.localStorage?.setItem(SECTION_KEY, section);
    } catch {
      // No storage: it lives for this run.
    }
  }

  /** What Settings was opened at was shown. */
  focusTaken(): void {
    this.settings.focus = null;
  }

  closeSettings(): void {
    this.settings.open = false;
    this.settings.focus = null;
  }

  openSearch(query = '', scope: SearchScope = 'all'): void {
    this.closePlus();
    this.search = { open: true, query, scope };
  }

  /** What Search looks in: a `>` in front means the commands. */
  get searchScope(): SearchScope {
    return this.search.query.startsWith('>') ? 'commands' : this.search.scope;
  }

  /** A scope of Search is picked; a `>` in front would be another one. */
  setSearchScope(scope: SearchScope): void {
    this.search.scope = scope;
    if (this.search.query.startsWith('>')) this.search.query = this.search.query.slice(1).trimStart();
  }

  closeSearch(): void {
    this.search.open = false;
  }

  toggleSearch(): void {
    if (this.search.open) this.closeSearch();
    else this.openSearch();
  }

  openPlus(step: PlusStep = 'root', projectId: ProjectId | null = null, query = ''): void {
    this.closeSearch();
    this.plus = { open: true, step, projectId, query };
  }

  closePlus(): void {
    this.plus.open = false;
  }

  // ---- Moves ----

  /** The head chat of the tabs on screen. */
  get chatId(): SessionId | null {
    return this.#layout.chatId;
  }

  /**
   * New chat at the head of a project's tabs: `projectId`'s, else the project's whose tabs are on
   * screen.
   */
  newChat(projectId?: ProjectId | null): void {
    this.#layout.showNew(projectId ?? null);
    // Its composer starts a chat in the project whose tabs it heads.
    const shown = this.#layout.setProject;
    if (shown !== null) this.#composer = shown;
  }

  /** A chat at the head of its project's tabs. */
  openChat(id: SessionId, projectId: ProjectId): void {
    this.#layout.showChat(id, projectId);
    this.#expand(projectId);
  }

  /** The chat New chat started takes its place at the head of the project's tabs. */
  chatStarted(id: SessionId, projectId: ProjectId): void {
    this.#layout.startChat(id, projectId);
    this.#expand(projectId);
  }

  #expand(projectId: ProjectId): void {
    if (this.expanded.has(projectId)) return;
    this.expanded.add(projectId);
    saveIds(EXPANDED_KEY, this.expanded);
  }

  /** The Inbox, whatever is on screen. */
  openInbox(): void {
    this.closeSearch();
    this.closePlus();
    this.closeSettings();
    this.#layout.showInbox();
  }

  /** The agents of a chat: their list, or the ones named (one opens its own view). */
  openAgents(chatId: SessionId, keys: readonly string[] = []): void {
    if (this.#layout.chatId !== chatId) {
      const project = this.#layout.projectOfChat(chatId);
      if (project === null) return;
      this.openChat(chatId, project);
    }
    const [key] = keys;
    this.agentKey = keys.length === 1 && key !== undefined ? { chatId, key } : null;
    this.agentsAsked = keys.length > 1 ? { chatId, keys } : null;
    this.#layout.openPanel('agents');
  }

  /** In the Agents panel of a chat: one agent's view by its key, or the list (null). */
  showAgent(chatId: SessionId, key: string | null): void {
    this.agentKey = key === null ? null : { chatId, key };
    this.agentsAsked = null;
  }

  /** The Context panel, at a tab and at one thing in it. */
  openContext(tab?: ContextTab, item?: string): void {
    this.#layout.openPanel('context', { ...(tab ? { tab } : {}), ...(item ? { item } : {}) });
  }

  toggleExpanded(id: ProjectId): void {
    if (this.expanded.has(id)) this.expanded.delete(id);
    else this.expanded.add(id);
    saveIds(EXPANDED_KEY, this.expanded);
  }

  toggleAllShown(id: ProjectId): void {
    if (this.allShown.has(id)) this.allShown.delete(id);
    else this.allShown.add(id);
  }

  /** A chat finished an answer (a live `turnCompleted`): marked unless the user looks at it. */
  resultArrived(id: SessionId): void {
    if ((this.#layout.chatOnScreen === id && this.#focused()) || this.unseen.has(id)) return;
    this.unseen.add(id);
    saveIds(UNSEEN_KEY, this.unseen);
  }

  /**
   * The chat on screen (`id`), and whether the user looks at the window. The chat they looked at and
   * left has no new result any more; one that was never looked at keeps it.
   */
  look(id: SessionId | null, looking: boolean): void {
    if (this.#looked !== null && this.#looked !== id) this.seen(this.#looked);
    if (looking) this.#looked = id;
    else if (this.#looked !== id) this.#looked = null;
  }

  /** The chat's result is not new any more. */
  seen(id: SessionId): void {
    if (this.unseen.delete(id)) saveIds(UNSEEN_KEY, this.unseen);
  }
}
