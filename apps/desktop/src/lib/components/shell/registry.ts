// The window's registries (docs/design/redesign/shell.md 5.5; ADR 0030): what a tab of each kind
// shows, and the right panel's four views. An area fills or replaces its part here with one
// line. The types are complete records, so nothing can be listed without a view.

import type { Component } from 'svelte';
import { agentsBusy } from '$lib/agents/model';
import { chatMark, type ChatMark } from '$lib/attention/marks';
import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
import type { ProjectId, SessionListItem } from '$lib/ipc/client';
import { hasPanels, type TabKind, type TabRef } from '$lib/layout/strip';
import { plainPlace, plainTitle } from '$lib/layout/title';
import { app, browser, sessions, ui } from '$lib/stores';
import type { PanelId } from '$lib/stores/layout.svelte';
import type { LiveSession } from '$lib/stores/sessions.svelte';
import type { IconComponent } from '$lib/components/ui';
import {
  Book,
  EyeOff,
  File,
  Git,
  GitCompare,
  GitPullRequestArrow,
  Globe,
  Inbox,
  MessageSquare,
  PanelAgents,
  PanelChanges,
  PanelContext as ContextIcon,
  PanelFiles,
  Plus,
} from '$lib/components/ui/icons';
import AgentsPanel from '../agents/AgentsPanel.svelte';
import AgentsStopAll from '../agents/AgentsStopAll.svelte';
import BrowserTab from '../browser/BrowserTab.svelte';
import InboxView from '../inbox/InboxView.svelte';
import EditorTab from '../workspace/EditorTab.svelte';
import PreviewTab from '../workspace/PreviewTab.svelte';
import ReviewTab from '../workspace/ReviewTab.svelte';
import ChangesPanel from './panels/ChangesPanel.svelte';
import ContextPanel from './panels/ContextPanel.svelte';
import FilesPanel from './panels/FilesPanel.svelte';
import { contextMark } from './panels/marks';
import { filePath } from './paths';
import ChatTab from './views/ChatTab.svelte';
import DocTab from './views/DocTab.svelte';
import GitTab from './views/GitTab.svelte';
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
  /** The right panel can show beside it. */
  readonly panels: boolean;
  /** What happens to its view while another tab shows: kept, kept for the last three, or gone. */
  readonly keep: 'always' | 'recent' | 'never';
  /** What it shows in place of its icon. */
  mark?(tab: TabRef): ChatMark | null;
  title?(tab: TabRef): string;
  /** Its tooltip; null: none. */
  tip?(tab: TabRef): string | null;
}

/** Views kept mounted of the kinds with `keep: 'recent'`. */
export const KEPT_VIEWS = 3;

const chatOf = (tab: TabRef) => (tab.chatId ? app.chat(tab.chatId) : undefined);

/** A chat's own title as it may be shown, or what a chat without one reads as. */
export function chatTitle(chat: SessionListItem | undefined): string {
  if (!chat) return '';
  const title = plainTitle(sessions.get(chat.session.id)?.title ?? chat.session.title);
  return title === '' ? i18n.t('shell.tab.new') : title;
}

/** "Untitled", then "Untitled 2"; '' for a file that has a name. */
function untitledName(n: number | undefined): string {
  if (n === undefined) return '';
  return n === 1 ? i18n.t('shell.tab.untitled') : i18n.t('shell.tab.untitledMore', { n });
}

const file = {
  icon: () => File,
  panels: hasPanels('file'),
  keep: 'never',
  title: (tab: TabRef) => tab.title || untitledName(tab.untitled),
  tip: filePath,
} as const;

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
    tip: (tab) => {
      const chat = chatOf(tab);
      const project = plainTitle(chat ? (app.project(chat.session.projectId)?.name ?? '') : '');
      return project ? i18n.t('shell.tab.tip', { title: chatTitle(chat), project }) : chatTitle(chat);
    },
  },
  new: {
    view: NewTab,
    icon: () => Plus,
    panels: hasPanels('new'),
    keep: 'never',
    title: () => i18n.t('shell.tab.new'),
    tip: () => null,
  },
  inbox: {
    view: InboxView,
    icon: () => Inbox,
    panels: hasPanels('inbox'),
    keep: 'never',
    title: () => i18n.t('shell.tab.inbox'),
    tip: () => null,
  },
  // FE-1 folds the previews, the diffs and the reviews into it.
  file: { ...file, view: EditorTab },
  preview: { ...file, view: PreviewTab, panels: hasPanels('preview') },
  doc: {
    view: DocTab,
    icon: () => Book,
    panels: hasPanels('doc'),
    keep: 'never',
    tip: (tab) => chatTitle(chatOf(tab)) || null,
  },
  git: {
    // GT-2 replaces the view.
    view: GitTab,
    icon: () => Git,
    panels: hasPanels('git'),
    keep: 'recent',
    title: (tab) => i18n.t('shell.tab.git', { project: app.project(tab.projectId ?? '')?.name ?? '' }),
    tip: (tab) => app.project(tab.projectId ?? '')?.path ?? null,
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
    tip: (tab) => filePath(tab) ?? browser.address(tab.id),
  },
  diff: {
    view: ReviewTab,
    icon: () => GitCompare,
    panels: hasPanels('diff'),
    keep: 'never',
    tip: filePath,
  },
  review: {
    view: ReviewTab,
    icon: () => GitPullRequestArrow,
    panels: hasPanels('review'),
    keep: 'never',
  },
};

/** A tab's title as it may be shown: text only, whatever a page or a file calls itself. */
export function tabTitle(tab: TabRef): string {
  return plainTitle(TABS[tab.kind].title?.(tab) ?? tab.title);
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
}

export type PanelMark = 'working' | 'needsYou' | 'failed' | null;

export interface PanelEntry {
  readonly id: PanelId;
  readonly label: MessageKey;
  readonly icon: IconComponent;
  readonly view: Component<{ context: PanelContext }>;
  /** The panel's own action, in its header after the name. */
  readonly actions?: Component<{ context: PanelContext }>;
  /** What its button shows besides its icon. */
  mark?(context: PanelContext): PanelMark;
}

/** In the order of their buttons. A panel area replaces its line (AI-2, GT-2, FE-2, CT-1). */
export const PANELS: readonly PanelEntry[] = [
  {
    id: 'agents',
    label: 'shell.panel.agents',
    icon: PanelAgents,
    view: AgentsPanel,
    actions: AgentsStopAll,
    // Anything works for the chat: an agent, a workflow, an MCP task, a cloud session or a command.
    mark: ({ session }) => (session && agentsBusy(session) ? 'working' : null),
  },
  { id: 'changes', label: 'shell.panel.changes', icon: PanelChanges, view: ChangesPanel },
  { id: 'files', label: 'shell.panel.files', icon: PanelFiles, view: FilesPanel },
  {
    id: 'context',
    label: 'shell.panel.context',
    icon: ContextIcon,
    view: ContextPanel,
    mark: contextMark,
  },
];
