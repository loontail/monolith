// View state of the window besides its layout (stores/layout.svelte.ts): Settings, Search, the +
// menu, which projects are expanded, which chats hold a result not yet seen, and the few moves
// every area makes (open a chat, New chat, Inbox, a panel).

import { SvelteSet } from 'svelte/reactivity';
import type { MessageKey } from '$lib/i18n/index.svelte';
import type { ProjectId } from '$lib/ipc/client';
import type { SessionId } from '$lib/runtime/types';
import { LayoutStore, type ContextTab } from './layout.svelte';

/**
 * A registry entry: an id the view state keeps and the label of its button.
 * SETTINGS_SECTION_VIEWS pairs it with its component; the pair is checked by the type (a Record
 * over the ids), and the components stay out of the stores, which components import.
 */
export interface ViewEntry<Id extends string = string> {
  readonly id: Id;
  readonly label: MessageKey;
}

/** Settings sections, in the order of the dialog's list (components/settings/sections.ts). */
export const SETTINGS_SECTIONS = [
  { id: 'general', label: 'settings.general' },
  { id: 'chats', label: 'settings.chats' },
  { id: 'accounts', label: 'settings.accounts' },
  { id: 'projects', label: 'settings.projects' },
  { id: 'terminal', label: 'settings.terminal' },
  // W4-08b: links, search, third parties and the identities of the browser pane.
  { id: 'browser', label: 'browser.section' },
  { id: 'commandLine', label: 'settings.commandLine' },
  // W4-12: the section shell; W4-10 adds its panel inside (components/settings/languages).
  { id: 'languageServers', label: 'lsp.section' },
  // W3-07: the rules of a running chat, read-only (components/permissions).
  { id: 'permissions', label: 'permissions.section' },
  { id: 'about', label: 'settings.about' },
] as const satisfies readonly ViewEntry[];
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number]['id'];

/** What Settings opens at inside a section (accounts-settings.md 2.1). */
export interface SettingsFocus {
  row?: string;
  account?: string;
  project?: ProjectId;
  gitProfile?: string;
  dialog?: 'linkAccount';
}

export interface SettingsView {
  open: boolean;
  section: SettingsSection;
  focus: SettingsFocus | null;
}

/** Search's scopes (shell.md 2.9). */
export type SearchScope = 'all' | 'chats' | 'files' | 'commands' | 'settings';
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

export class UiStore {
  settings = $state<SettingsView>({ open: false, section: 'general', focus: null });
  search = $state<SearchView>({ open: false, query: '', scope: 'all' });
  plus = $state<PlusView>({ open: false, step: 'root', projectId: null, query: '' });
  /** The agent whose view the Agents panel shows; null: its list. */
  agentKey = $state.raw<{ chatId: SessionId; key: string } | null>(null);
  /** Several agents were asked for: the list points them out once. */
  agentsAsked = $state.raw<{ chatId: SessionId; keys: readonly string[] } | null>(null);
  /** The project New chat starts a chat in, when the user picked one. */
  composerProjectId = $state<ProjectId | null>(null);
  /** A terminal has the keyboard focus: its keys belong to the program in it (brief 8.7). */
  terminalFocused = $state(false);
  expanded = new SvelteSet<ProjectId>(loadIds(EXPANDED_KEY));
  /** Chats with a finished answer the user has not seen yet (the green dot). */
  unseen = new SvelteSet<SessionId>(loadIds(UNSEEN_KEY));
  /** Projects whose chat list shows every chat, not only the first few. */
  allShown = new SvelteSet<ProjectId>();

  readonly #layout: LayoutStore;
  readonly #focused: () => boolean;

  /** `focused`: the user looks at the window. */
  constructor(layout: LayoutStore = new LayoutStore({ storage: null }), focused: () => boolean = () => true) {
    this.#layout = layout;
    this.#focused = focused;
  }

  // ---- Settings, Search, the + menu: one at a time ----

  openSettings(section?: SettingsSection, focus: SettingsFocus | null = null): void {
    this.closeSearch();
    this.closePlus();
    this.settings = { open: true, section: section ?? this.settings.section, focus };
  }

  closeSettings(): void {
    this.settings.open = false;
  }

  openSearch(query = '', scope: SearchScope = 'all'): void {
    this.closePlus();
    this.search = { open: true, query, scope };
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

  /** The chat of the first tab. */
  get chatId(): SessionId | null {
    return this.#layout.chatId;
  }

  /** New chat, in `projectId` when given. */
  newChat(projectId?: ProjectId | null): void {
    if (projectId) this.composerProjectId = projectId;
    this.#layout.showNew();
  }

  openChat(id: SessionId, projectId: ProjectId): void {
    this.#layout.showChat(id, projectId);
    this.seen(id);
    if (!this.expanded.has(projectId)) {
      this.expanded.add(projectId);
      saveIds(EXPANDED_KEY, this.expanded);
    }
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

  /** The user looks at the chat: its result is not new any more. */
  seen(id: SessionId): void {
    if (this.unseen.delete(id)) saveIds(UNSEEN_KEY, this.unseen);
  }
}
