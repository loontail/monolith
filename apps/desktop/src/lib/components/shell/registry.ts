// The window's registries (docs/design/redesign/shell.md 5.5; ADR 0030): what a tab of each kind
// shows, and the right panel's four views. An area fills or replaces its part here with one
// line. The types are complete records, so nothing can be listed without a view.

import Book from '@lucide/svelte/icons/book';
import EyeOff from '@lucide/svelte/icons/eye-off';
import File from '@lucide/svelte/icons/file';
import Files from '@lucide/svelte/icons/files';
import GitBranch from '@lucide/svelte/icons/git-branch';
import GitCompare from '@lucide/svelte/icons/git-compare';
import GitPullRequestArrow from '@lucide/svelte/icons/git-pull-request-arrow';
import Globe from '@lucide/svelte/icons/globe';
import Inbox from '@lucide/svelte/icons/inbox';
import Layers from '@lucide/svelte/icons/layers';
import MessageSquare from '@lucide/svelte/icons/message-square';
import Network from '@lucide/svelte/icons/network';
import Plus from '@lucide/svelte/icons/plus';
import SquarePlus from '@lucide/svelte/icons/square-plus';
import type { Component } from 'svelte';
import { chatMark, type ChatMark } from '$lib/attention/marks';
import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
import type { ProjectId, SessionListItem } from '$lib/ipc/client';
import { hasPanels, type TabKind, type TabRef } from '$lib/layout/strip';
import { plainPlace, plainTitle } from '$lib/layout/title';
import { app, browser, sessions, ui } from '$lib/stores';
import type { PanelId } from '$lib/stores/layout.svelte';
import type { LiveSession } from '$lib/stores/sessions.svelte';
import BrowserTab from '../browser/BrowserTab.svelte';
import InboxView from '../inbox/InboxView.svelte';
import EditorTab from '../workspace/EditorTab.svelte';
import PreviewTab from '../workspace/PreviewTab.svelte';
import ReviewTab from '../workspace/ReviewTab.svelte';
import AgentsPanel from './panels/AgentsPanel.svelte';
import ChangesPanel from './panels/ChangesPanel.svelte';
import ContextPanel from './panels/ContextPanel.svelte';
import FilesPanel from './panels/FilesPanel.svelte';
import ChatTab from './views/ChatTab.svelte';
import DocTab from './views/DocTab.svelte';
import GitTab from './views/GitTab.svelte';
import NewTab from './views/NewTab.svelte';

export type Icon = Component<{ class?: string }>;

// ---- Tabs ----

export interface TabViewProps {
  tab: TabRef;
  /** The tab is on screen (views pause work and keys while hidden). */
  visible: boolean;
}

export interface TabEntry {
  readonly view: Component<TabViewProps>;
  icon(tab: TabRef): Icon;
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

/** Where a tab's file is, as the system spells it. */
function fullPath(tab: TabRef): string | null {
  const target = tab.target;
  if (!target) return null;
  if (target.path === '') return target.base;
  const separator = target.base.includes('/') && !target.base.includes('\\') ? '/' : '\\';
  const base = target.base.endsWith(separator) ? target.base.slice(0, -1) : target.base;
  return `${base}${separator}${target.path.split('/').join(separator)}`;
}

const file = {
  icon: () => File,
  panels: hasPanels('file'),
  keep: 'never',
  title: (tab: TabRef) => tab.title || (tab.untitled === undefined ? '' : i18n.t('shell.tab.untitled')),
  tip: fullPath,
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
    icon: () => GitBranch,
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
    tip: (tab) => fullPath(tab) ?? browser.address(tab.id),
  },
  diff: {
    view: ReviewTab,
    icon: () => GitCompare,
    panels: hasPanels('diff'),
    keep: 'never',
    tip: fullPath,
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

export interface PanelEntry {
  readonly id: PanelId;
  readonly label: MessageKey;
  readonly icon: Icon;
  readonly view: Component<{ context: PanelContext }>;
  /** The panel's own action, in its header after the name. */
  readonly actions?: Component<{ context: PanelContext }>;
  /** What its button shows besides its icon. */
  mark?(context: PanelContext): 'working' | 'needsYou' | 'failed' | null;
}

/** In the order of their buttons. A panel area replaces its line (AI-2, GT-2, FE-2, CT-1). */
export const PANELS: readonly PanelEntry[] = [
  { id: 'agents', label: 'shell.panel.agents', icon: Network, view: AgentsPanel },
  { id: 'changes', label: 'shell.panel.changes', icon: SquarePlus, view: ChangesPanel },
  { id: 'files', label: 'shell.panel.files', icon: Files, view: FilesPanel },
  { id: 'context', label: 'shell.panel.context', icon: Layers, view: ContextPanel },
];
