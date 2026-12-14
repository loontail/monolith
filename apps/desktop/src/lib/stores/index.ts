// The app's store instances, wired to the real bindings and the session runtime.

import { needsYouChats, nextNeedsYou, waitingCard } from '$lib/attention/inbox';
import { errorKey, paneKey, staysInPage } from '$lib/browser/model';
import { PaneController } from '$lib/browser/pane.svelte';
import { browserPort } from '$lib/browser/port';
import { BrowserStore } from '$lib/browser/store.svelte';
import { continueSource } from '$lib/accounts/moves';
import { chatName, composerProject } from '$lib/chats';
import { i18n } from '$lib/i18n/index.svelte';
import { api, type SessionListItem } from '$lib/ipc/client';
import { lspPort } from '$lib/lsp/port';
import { LspStore } from '$lib/lsp/store.svelte';
import { overlays } from '@monolith/design-system/overlays';
import { runtime } from '$lib/runtime';
import { toolsPort } from '$lib/tools/port';
import { ToolsStore } from '$lib/tools/store.svelte';
import { updatesPort } from '$lib/updates/port';
import { UpdatesStore } from '$lib/updates/store.svelte';
import type { ProfileId } from '$lib/runtime/types';
import { WorktreeSetupStore } from '$lib/worktrees/setup.svelte';
import { AccountsStore, CliStore } from './accounts.svelte';
import { AppStore } from './app.svelte';
import { AttentionStore } from './attention.svelte';
import { ChatActionsStore } from './chatActions.svelte';
import { ContinueStore, handOffOptions } from './continue.svelte';
import { startedRow } from './home.svelte';
import { KeymapStore, layoutLabels } from './keymap.svelte';
import { LayoutStore } from './layout.svelte';
import { LineageStore } from './lineage.svelte';
import { LimitsStore } from './limits.svelte';
import { LinkStore } from './link.svelte';
import { LinkPrompt } from './links.svelte';
import { NoticeStore } from './notices.svelte';
import { OwnSetupStore } from './ownSetup.svelte';
import { PolicyStore } from './policy.svelte';
import { ProblemsStore } from './problems.svelte';
import { ProjectActions } from './projects.svelte';
import { ProjectMetaStore } from './projectMeta.svelte';
import { ProjectSettingsStore } from './projectSettings.svelte';
import { RulesStore } from './rules.svelte';
import { SessionsStore } from './sessions.svelte';
import { SettingsStore } from './settings.svelte';
import { SettingsAccountStore } from './settingsAccount.svelte';
import { UiStore } from './ui.svelte';
import { WindowStore } from './window.svelte';
import { WindowOptionsStore } from './windowOptions.svelte';
import { WorktreesStore } from './worktrees.svelte';

export const app = new AppStore(api);
/** Until the core said where it keeps them, the settings are taken to last. */
export const settings = new SettingsStore(api, () => app.info?.storage !== 'memory');
export const links = new LinkPrompt(api);
export const notices = new NoticeStore();
/** The app's own update: the notice at the foot of the side bar, Settings › About. */
export const updates = new UpdatesStore(updatesPort);
export const projects = new ProjectActions(api, app, notices, i18n.t);
/** What the side bar keeps of each project: its look, its pin, its pinned chats. */
export const projectMeta = new ProjectMetaStore(api, (message) =>
  notices.push('error', i18n.t('project.error.meta', { message })),
);
export const win = new WindowStore();
/** The window's tabs, its panels and their sizes. */
export const layout: LayoutStore = new LayoutStore({
  chatProject: (id) => app.chat(id)?.session.projectId ?? null,
  worktreeProject: (id) => worktrees.get(id)?.projectId ?? null,
  composerProject: () => composerProject(app.projects, app.sessions, ui.composerProjectId)?.id ?? null,
  presetProject: (id) => (ui.composerProjectId = id),
  hasProject: (id) => app.project(id) !== undefined,
});
export const ui: UiStore = new UiStore(layout, () => win.focused && win.visible);
/** The keys, with the user's own chords; the browser's engine hands the app's over. */
export const keymap = new KeymapStore({
  read: async () => {
    await settings.load();
    return settings.get('ui.keymap');
  },
  write: (value) => settings.set('ui.keymap', value),
  hand: (chords) => void browserPort().setChords(chords),
  labels: layoutLabels,
  fromPage: (e) => e instanceof Event && browser.pageKeys.has(e),
});
export const sessions = new SessionsStore(runtime, {
  reloadSessions: () => app.reloadSessions(),
  patchSession: (id, patch) => app.patchSession(id, patch),
  projectOf: (id) => app.chat(id)?.session.projectId ?? null,
  profileOf: (id) => app.chat(id)?.session.profileId ?? null,
  titleOf: (id) => app.chat(id)?.session.title ?? '',
  resultArrived: (id) => ui.resultArrived(id),
  ownSetup: (profileId, call) => ownSetup.run(profileId, call),
  started: () => void accounts.reload(),
  listed: (id, request) =>
    app.provisional(
      startedRow(id, request, {
        profile: accounts.view(request.profileId)?.profile ?? null,
        projectPath: app.project(request.projectId)?.path ?? '',
        sourceTitle: request.handoffFrom ? app.chat(request.handoffFrom)?.session.title : null,
      }),
    ),
  setupDue: (worktreeId, projectId) => {
    worktrees.setupDue(worktreeId, projectId);
    // What opens it is the terminal's, which loads at its first use: it opens the setup as it loads.
    void import('$lib/terminal');
  },
});
/** "Change your own setup?", once per account and run (components/settings/OwnSetup.svelte). */
// As the core asks (extcli::is_own_setup): an account without a folder of its own.
export const ownSetup = new OwnSetupStore((id) => accounts.view(id)?.profile.homeDir === null);
/** What each project gives its new worktrees (Settings, Projects). */
export const worktreeSetup = new WorktreeSetupStore(() => api);
/** What Settings, Projects shows of each project. */
export const projectSettings = new ProjectSettingsStore(api, {
  reloadProjects: () => app.reloadProjects(),
  removeChatFolder: async (chat, folder) => {
    const result = await runtime().sessions.removeFolder(chat, folder);
    if (result.status === 'error') return result.error.message;
    const live = sessions.get(chat);
    if (live) live.options = { ...live.options, addDirs: result.data };
    return null;
  },
});
/** The chats that need the user, the longest wait first: the Inbox, its number, the taskbar's. */
export function waitingChats(): SessionListItem[] {
  return needsYouChats(app.sessions, (id) => sessions.get(id));
}
/** The sign-in of the CLI on screen: a new account, or an account again. */
export const link: LinkStore = new LinkStore({
  rt: runtime,
  labels: () => accounts.live.map((v) => v.profile.label),
  colors: () => accounts.live.map((v) => v.profile.color),
  view: (id) => accounts.view(id),
  changed: () => accounts.reload(),
  done: (id, linked) => {
    if (linked || accounts.view(id)?.signIn === 'identityChanged')
      ui.openSettings('aiAccounts', { account: id });
  },
  cleanupLater: (label, reason) =>
    void notices.push('error', i18n.t('link.account.later', { account: label, reason })),
});
export const accounts: AccountsStore = new AccountsStore({
  rt: runtime,
  link: () => link,
  reloadSessions: () => app.reloadSessions(),
});
/** What the plan limits of the accounts come to. */
export const limits = new LimitsStore(runtime);
export const cli = new CliStore(runtime);
/** What keeps the app from working as it should: the strip over the content, Settings › About. */
export const problems = new ProblemsStore(() => ({
  warnings: app.warnings,
  runtime: cli.runtime?.warnings ?? [],
  unreachable: app.unreachable,
  saveError: [...settings.failed.values()].at(-1) ?? null,
  saveFailures: settings.failures,
  settingsOpen: ui.settings.open,
  debugBuild: app.info?.debug === true,
}));
/** "Open when Windows starts", and whether Windows shows notifications. */
export const windowOptions = new WindowOptionsStore(runtime);
/**
 * Notifications, the taskbar count, the tray icon and what a notification click opens:
 * it reads every chat's live events after the session store's own readers. A click only
 * opens.
 */
export const attention = new AttentionStore({
  rt: runtime,
  enabled: (kind) => settings.get(`notifications.${kind}`),
  agentsRunning: (id) => sessions.activity.agentsRunning(id),
  openChat: (id) => {
    const chat = app.chat(id);
    if (chat) ui.openChat(id, chat.session.projectId);
    return chat !== undefined;
  },
  showCard: (requestId) => sessions.requestFocus(requestId),
  nextWaiting: () => {
    const next = nextNeedsYou(waitingChats(), layout.chatOnScreen);
    if (!next) return null;
    return { id: next.session.id, requestId: waitingCard(sessions.get(next.session.id))?.id ?? null };
  },
  openInbox: () => ui.openInbox(),
  limitNotice: ({ label, window }) =>
    notices.push(
      'info',
      window === null
        ? i18n.t('notify.limitReset', { account: label })
        : i18n.t('notify.limitResetModel', { account: label, model: window }),
    ),
  cliChanged: () => void cli.load(),
});
sessions.observe(attention);
/** The lineage view of open branches. */
export const lineage = new LineageStore(runtime);
/** Continue in another account, its Undo, and the hand-off. */
/** The account a continue of the chat starts from ($lib/accounts/moves). */
function continueFrom(id: string): ProfileId | null {
  const row = app.chat(id)?.session;
  if (!row) return null;
  const there = (account: ProfileId) => {
    const view = accounts.view(account);
    return view !== undefined && !view.removed;
  };
  // The conversation shows a message after the move: it is no longer the move's to take back.
  const move = sessions.get(id)?.timeline.items.findLast((i) => i.kind === 'accountMove');
  return continueSource(row, there, move !== undefined && !move.undoable);
}

export const continuing = new ContinueStore({
  rt: runtime,
  chat: (id) => {
    const chat = app.chat(id);
    return chat ? { projectId: chat.session.projectId, worktreeId: chat.session.worktreeId ?? null } : null;
  },
  source: continueFrom,
  quietly: (id, target) => {
    const own = app.chat(id)?.session.profileId;
    if (own !== undefined && own !== target && continueFrom(id) === target) return true;
    const live = sessions.get(id);
    return live?.loaded === true && !live.timeline.items.some((i) => i.kind === 'user');
  },
  newOptions: () => handOffOptions(settings.get('chat.defaultPermission')),
  launch: (start) =>
    sessions.launch({
      projectId: start.projectId,
      profileId: start.profileId,
      options: start.options,
      text: start.text,
      attachments: [],
      worktreeId: start.worktreeId,
      handoffFrom: start.handoffFrom,
    }),
  moved: async (id) => {
    await sessions.moved(id);
    await accounts.reload();
  },
  open: (id, projectId) => ui.openChat(id, projectId),
  notice: (message) => notices.push('error', message),
  undoFailed: (reason) => i18n.t('continue.undoFailed', { reason }),
});
export const policy = new PolicyStore(runtime);
/** The account Settings, Tools and Permissions are about. */
export const settingsAccount = new SettingsAccountStore({
  accounts: () => accounts.live,
  chat: () => (ui.chatId ? (app.chat(ui.chatId)?.session.profileId ?? null) : null),
});
/** Settings, Permissions: the rules of the settings files. */
export const rules = new RulesStore({
  rt: runtime,
  ownSetup: (id) => ownSetup.allows(id),
  openFile: ({ root, path }, id) => {
    void import('$lib/workspace/open').then(({ openFile }) => {
      // The settings file's text (it opens in Edit).
      openFile({ scope: { kind: 'project', id }, base: root.path, path }, null, { mode: 'edit' });
      ui.closeSettings();
    });
  },
});
/** The languages of Settings, Editor and terminal, and their servers. */
export const lsp = new LspStore(lspPort);
/** The browser pane: its pages, questions, downloads and settings. */
export const browser = new BrowserStore({
  layout,
  rootOf: async (target) => (await import('$lib/workspace/roots')).rootOf(target),
  askLink: (url) => void links.request(url),
  failed: (code) => notices.push('error', i18n.t(errorKey(code))),
  project: () => layout.projectId,
  key: (init) => {
    // The app's own chords, pressed in a page: the UI gets the focus, then the key. The
    // page's own ones (reload, back, forward, tools, find's next, zoom) leave the focus in it.
    const event = new KeyboardEvent('keydown', { ...init, bubbles: true, cancelable: true });
    const press = () => {
      browser.pageKeys.add(event);
      window.dispatchEvent(event);
    };
    if (staysInPage(paneKey(event))) press();
    else void browserPort().focus(null).finally(press);
  },
  focusLeft: (_id, forward) => {
    void browserPort()
      .focus(null)
      .finally(() => {
        const bar = document.querySelector<HTMLElement>('[data-browser-bar]');
        const stops = bar?.querySelectorAll<HTMLElement>('button:not(:disabled), input');
        const to = forward ? stops?.[0] : stops?.[stops.length - 1];
        to?.focus();
      });
  },
  pageFocused: () => overlays.closeFloating(),
});
layout.onRemoved = (tabs) => browser.removed(tabs);
// A page that has the keyboard is the user in this window: the title bar stays as it is, and the chat
// beside it counts as seen.
win.followEngine(() => browser.focusedTab !== null);
links.pane = {
  open: (url) => {
    // The page would stand behind it.
    ui.closeSettings();
    void browser.open(url);
  },
  check: (url) => browser.check(url),
};
/** Where the pane's window is (the engine's, over the app's own). */
export const browserPane = new PaneController({
  shown: (tab) => browser.shown(tab),
  cutouts: () => browser.status?.capabilities.cutouts === true,
});
/** Settings, Tools: the MCP servers, skills, plugins and hooks of one account. */
export const tools = new ToolsStore({
  port: toolsPort,
  ownSetup,
  openFile: (file, projectId) => {
    void Promise.all([import('$lib/workspace/open'), import('$lib/workspace/roots')]).then(
      ([{ openFile }, { accountFile }]) => {
        const scope = { kind: 'project' as const, id: projectId ?? '' };
        const target =
          file.root.kind === 'account'
            ? accountFile(scope, file.root, file.path)
            : { scope, base: file.root.path, path: file.path };
        openFile(target, null, { mode: 'edit' });
        ui.closeSettings();
      },
    );
  },
  openLink: (url) => void links.request(url),
  askTrust: (projectId, resume) => sessions.askTrust(projectId, 'tools', resume),
});
export const worktrees = new WorktreesStore(runtime, {
  askTrust: (projectId, then, resume) => sessions.askTrust(projectId, then, resume),
  notify: (kind, text) => notices.push(kind, text),
  t: i18n.t,
});

/**
 * A chat's name as the window shows it, or what a chat without a title reads as; a fork that still
 * has its parent's title says whose fork it is (`chatName`).
 */
export function chatTitle(chat: SessionListItem | undefined): string {
  if (!chat) return '';
  return chatName(chat, app.sessions, (c) => sessions.get(c.session.id)?.title ?? c.session.title, i18n.t);
}

/** The chat menu's and the sidebar rows' lifecycle actions. */
export const chatActions = new ChatActionsStore({
  rt: runtime,
  chat: (id) => app.chat(id),
  title: (id) => chatTitle(app.chat(id)),
  patchChat: (id, patch) => app.patchSession(id, patch),
  removeChat: (id) => app.removeSession(id),
  live: (id) => sessions.get(id),
  forgetLive: (id) => sessions.forget(id),
  sendText: (id, text) => sessions.sendText(id, text),
  cancelQueued: (id, itemId) => sessions.activity.cancelQueued(id, itemId),
  openChatId: () => ui.chatId,
  // New chat takes its place at the head of its project's tabs, its composer in that project.
  leave: (id) => layout.leaveChat(id),
  notify: (kind, text, options) => notices.push(kind, text, options),
  dismissNotice: (id) => notices.dismiss(id),
  t: i18n.t,
  branch: (request) => sessions.branch(request),
  openChat: (id, projectId) => ui.openChat(id, projectId),
});

/** "Link an AI account" everywhere outside Settings: the dialog over its page. */
export function linkAccount(then: ((id: ProfileId) => void) | null = null): void {
  ui.openSettings('aiAccounts');
  accounts.openLink(then);
}
