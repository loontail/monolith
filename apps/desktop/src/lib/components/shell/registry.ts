// The window's registries: what a tab of each kind
// shows, the right column's four standard views and the panes a kind of tab adds to them. An area
// fills or replaces its part here with one line. The types are complete records, so nothing can be
// listed without a view.

import type { Component } from 'svelte';
import { agentsBusy } from '$lib/agents/model';
import { chatMark, type ChatMark } from '$lib/attention/marks';
import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
import type { ProjectId, SessionListItem } from '$lib/ipc/client';
import { hasPanels, type TabKind, type TabRef } from '$lib/layout/strip';
import { plainPlace, plainTitle, untitledName } from '$lib/layout/title';
import { git } from '$lib/git';
import type { PanelChat } from '$lib/git/projects.svelte';
import { app, browser, chatTitle, sessions, ui } from '$lib/stores';
import { filesPanel } from '$lib/workspace/filesPanel.svelte';
import { nameOf } from '$lib/workspace/open';
import type { ColumnId, ExtraId } from '$lib/stores/layout.svelte';
import type { LiveSession } from '$lib/stores/sessions.svelte';
import type { IconComponent } from '@monolith/design-system';
import {
  Book,
  EyeOff,
  File,
  Git,
  Globe,
  Inbox,
  MessageSquare,
  MessageSquarePlus,
  PanelAgents,
  PanelChanges,
  PanelCommit,
  PanelContext as ContextIcon,
  PanelFiles,
} from '@monolith/design-system/icons';
import AgentsPanel from '../agents/AgentsPanel.svelte';
import AgentsStopAll from '../agents/AgentsStopAll.svelte';
import BrowserTab from '../browser/BrowserTab.svelte';
import FileTab from '../file/FileTab.svelte';
import FilesPanel from '../files/FilesPanel.svelte';
import CommitPane from '../git/CommitPane.svelte';
import GitTab from '../git/GitTab.svelte';
import ChangesActions from '../git/panel/ChangesActions.svelte';
import ChangesPanel from '../git/panel/ChangesPanel.svelte';
import BranchButton from '../git/panel/BranchButton.svelte';
import ChangesRepo from '../git/panel/ChangesRepo.svelte';
import InboxView from '../inbox/InboxView.svelte';
import { contextMark } from '$lib/context/model';
import ContextPageMenu from '../context/ContextPageMenu.svelte';
import ContextView from '../context/ContextView.svelte';
import { filePath } from './paths';
import ChatTab from './views/ChatTab.svelte';
import DocTab from './views/DocTab.svelte';
import NewTab from './views/NewTab.svelte';

// ---- Tabs ----

export interface TabViewProps {
  tab: TabRef;
  /** The tab is on screen (views pause work and keys while hidden). */
  visible: boolean;
}

export interface TabEntry {
  readonly view: Component<TabViewProps>;
  icon(tab: TabRef): IconComponent;
  /** The name of the file it shows, drawn with its file type's icon in place of `icon`; null: none. */
  file?(tab: TabRef): string | null;
  /** The right panel can show beside it. */
  readonly panels: boolean;
  /**
   * Its view draws its own row of islands and says where its main one stands (`islands.claim`,
   * layout/island.svelte.ts); else the view is one island, the main one.
   */
  readonly islands?: boolean;
  /** What happens to its view while another tab shows: kept, kept for the last three, or gone. */
  readonly keep: 'always' | 'recent' | 'never';
  /** What it shows in place of its icon. */
  mark?(tab: TabRef): ChatMark | null;
  title?(tab: TabRef): string;
  /** Its name to the keys and a screen reader, where its icon says what its title does not; else its title. */
  label?(tab: TabRef): string;
  /** Its tooltip; null: none. */
  tip?(tab: TabRef): string | null;
}

/**
 * Views of the kinds with `keep: 'recent'` kept mounted, the one on screen among them, of any
 * project's set (kept.ts). Their data lives in the stores anyway; this keeps their editors, scroll
 * and what they laid out, at the cost of their DOM.
 */
export const KEPT_VIEWS = 5;

const chatOf = (tab: TabRef) => (tab.chatId ? app.chat(tab.chatId) : undefined);

/** A chat's name in the window (it lives with the stores, whose actions name chats too). */
export { chatTitle };

export const TABS: Readonly<Record<TabKind, TabEntry>> = {
  chat: {
    view: ChatTab,
    icon: () => MessageSquare,
    panels: hasPanels('chat'),
    // Its scroll, draft and live rows survive.
    keep: 'always',
    mark: (tab) => {
      const chat = chatOf(tab);
      return chat ? chatMark(chat, sessions.get(chat.session.id), ui.unseen.has(chat.session.id)) : null;
    },
    title: (tab) => chatTitle(chatOf(tab)),
    // Its tooltip is its name, which a long one cuts short; what its mark says goes after it.
    tip: (tab) => chatTitle(chatOf(tab)),
  },
  new: {
    view: NewTab,
    // A chat to be: the chat's icon with a plus.
    icon: () => MessageSquarePlus,
    panels: hasPanels('new'),
    keep: 'never',
    title: () => i18n.t('shell.tab.new'),
    tip: () => i18n.t('shell.tab.new'),
  },
  inbox: {
    view: InboxView,
    icon: () => Inbox,
    panels: hasPanels('inbox'),
    keep: 'never',
    title: () => i18n.t('shell.tab.inbox'),
    tip: () => null,
  },
  file: {
    view: FileTab,
    icon: () => File,
    panels: hasPanels('file'),
    // Its editor, its scroll and its Blame survive a look elsewhere.
    keep: 'recent',
    title: (tab) => tab.title || untitledName(tab.untitled),
    file: (tab) => tabTitle(tab),
    tip: filePath,
  },
  doc: {
    view: DocTab,
    icon: () => Book,
    panels: hasPanels('doc'),
    keep: 'never',
    tip: (tab) => chatTitle(chatOf(tab)) || null,
  },
  git: {
    view: GitTab,
    icon: () => Git,
    panels: hasPanels('git'),
    // The refs and the graph (the main one); the right column stands beside them.
    islands: true,
    keep: 'recent',
    // While an operation of its repository takes its time, a spinner in its icon's place, as a
    // chat's while it works: what runs shows in the graph where it was started.
    mark: (tab) => {
      const view =
        git.project(tab.projectId ?? '').repos.find((r) => r.key === tab.repo) ??
        (tab.repo === undefined ? git.view(tab.projectId ?? '', 'tab') : null);
      const repo = view ? git.repo(view.id) : undefined;
      return repo?.running.some((run) => run.slow) ? 'working' : null;
    },
    // Its repository's name, the project's for the project's own folder: the icon says it is Git, and
    // its name to the keys does.
    title: (tab) => tab.title || app.project(tab.projectId ?? '')?.name || i18n.t('shell.tab.gitAlone'),
    label: (tab) =>
      i18n.t('shell.tab.git', { project: tab.title || (app.project(tab.projectId ?? '')?.name ?? '') }),
    tip: (tab) =>
      (tab.repo !== undefined
        ? git.project(tab.projectId ?? '').repos.find((r) => r.key === tab.repo)?.path
        : undefined) ??
      app.project(tab.projectId ?? '')?.path ??
      null,
  },
  browser: {
    view: BrowserTab,
    icon: (tab) => {
      if (tab.target) return File;
      return browser.page(tab.id)?.identity.kind === 'private' ? EyeOff : Globe;
    },
    panels: hasPanels('browser'),
    keep: 'never',
    mark: (tab) => {
      const page = browser.page(tab.id);
      return page && browser.asked(page).length > 0 ? 'needsYou' : null;
    },
    title: (tab) => tab.title || browser.title(tab.id) || i18n.t('shell.tab.newPage'),
    // A local page is its file: an HTML file's icon whatever the page calls itself.
    file: (tab) => (tab.target ? nameOf(tab.target) : null),
    tip: (tab) => filePath(tab) ?? browser.address(tab.id),
  },
};

/** A tab's title as it may be shown: text only, whatever a page or a file calls itself. */
export function tabTitle(tab: TabRef): string {
  return plainTitle(TABS[tab.kind].title?.(tab) ?? tab.title);
}

/** Its name to the keys and a screen reader, as plain as its title. */
export function tabLabel(tab: TabRef): string {
  const label = TABS[tab.kind].label;
  return label ? plainTitle(label(tab)) : tabTitle(tab);
}

/** Its tooltip, as free of what turns text around as its title; null: none. */
export function tabTip(tab: TabRef): string | null {
  const tip = TABS[tab.kind].tip;
  if (!tip) return plainTitle(tab.title);
  const text = tip(tab);
  return text === null ? null : plainPlace(text);
}

// ---- The right panel ----

/** What every panel is given: the project in view, and the chat of the first tab. */
export interface PanelContext {
  projectId: ProjectId | null;
  chat: SessionListItem | null;
  session: LiveSession | null;
  /** Whose checkout Changes shows: the chat; beside New chat the chat it would start. Absent: `chat`. */
  checkout?: PanelChat | null;
}

export type PanelMark = 'working' | 'needsYou' | 'failed' | null;

export interface PanelEntry {
  readonly id: ColumnId;
  readonly label: MessageKey;
  readonly icon: IconComponent;
  readonly view: Component<{ context: PanelContext }>;
  /** The page it shows, right after its name in its header ("Context / Overview"), and its menu. */
  readonly page?: Component<{ context: PanelContext }>;
  /**
   * What stands at its header's end before its actions, giving way with its page as the header
   * narrows (Changes' repository beside a chat).
   */
  readonly end?: Component<{ context: PanelContext }>;
  /** The panel's own action, in its header after the name. */
  readonly actions?: Component<{ context: PanelContext }>;
  /** What its button shows besides its icon. */
  mark?(context: PanelContext): PanelMark;
  /** The tooltip of its name in its header (the Files panel's folder); null: none. */
  tip?(): string | null;
  /**
   * Its header stands over its view (a glass head, `Bar` `over`): the view is one scroller right under
   * it that keeps the header's height free at its top (`PanelBody`).
   */
  readonly over?: boolean;
  /** Its view draws its own head, of the same height and insets, in place of the column's. */
  readonly ownHead?: boolean;
}

/** In the order of their buttons. */
export const PANELS: readonly PanelEntry[] = [
  {
    id: 'agents',
    label: 'shell.panel.agents',
    icon: PanelAgents,
    view: AgentsPanel,
    actions: AgentsStopAll,
    over: true,
    // Anything works for the chat: an agent, a workflow, an MCP task, a cloud session or a command.
    mark: ({ session }) => (session && agentsBusy(session) ? 'working' : null),
  },
  {
    id: 'changes',
    label: 'shell.panel.changes',
    icon: PanelChanges,
    view: ChangesPanel,
    page: BranchButton,
    end: ChangesRepo,
    actions: ChangesActions,
    over: true,
  },
  {
    id: 'files',
    label: 'shell.panel.files',
    icon: PanelFiles,
    view: FilesPanel,
    tip: () => filesPanel.rootPath,
  },
  {
    id: 'context',
    label: 'shell.panel.context',
    icon: ContextIcon,
    view: ContextView,
    page: ContextPageMenu,
    mark: contextMark,
    over: true,
  },
];

/** The panes a kind of tab adds before the standard ones (`EXTRAS_OF`), each with its own button. */
export const EXTRAS: Readonly<Record<ExtraId, PanelEntry>> = {
  // What Git's graph selects: a commit, several or a stash, under a head that says which.
  commit: {
    id: 'commit',
    label: 'shell.panel.commit',
    icon: PanelCommit,
    view: CommitPane,
    ownHead: true,
  },
};

/** Any pane of the column by its id. */
export function columnEntry(id: ColumnId | null): PanelEntry | undefined {
  if (id === null) return undefined;
  return PANELS.find((p) => p.id === id) ?? Object.values(EXTRAS).find((p) => p.id === id);
}
