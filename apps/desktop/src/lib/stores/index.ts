// The app's store instances, wired to the real bindings and the session runtime.

import { errorKey } from '$lib/browser/model';
import { PaneController } from '$lib/browser/pane.svelte';
import { browserPort } from '$lib/browser/port';
import { browserProfiles } from '$lib/browser/profiles.svelte';
import { BrowserStore } from '$lib/browser/store.svelte';
import { i18n } from '$lib/i18n/index.svelte';
import { api } from '$lib/ipc/client';
import { libraryPort } from '$lib/library/port';
import { LibraryStore } from '$lib/library/store.svelte';
import { lspPort } from '$lib/lsp/port';
import { LspPromptStore, LspStore } from '$lib/lsp/store.svelte';
import { runtime } from '$lib/runtime';
import { AccountsStore, CliStore } from './accounts.svelte';
import { AppStore } from './app.svelte';
import { AttentionStore } from './attention.svelte';
import { ChatActionsStore } from './chatActions.svelte';
import { LayoutStore } from './layout.svelte';
import { LineageStore } from './lineage.svelte';
import { LinkPrompt } from './links.svelte';
import { NoticeStore } from './notices.svelte';
import { PermissionsStore } from './permissions.svelte';
import { PolicyStore } from './policy.svelte';
import { ProjectActions } from './projects.svelte';
import { SessionsStore } from './sessions.svelte';
import { SettingsStore } from './settings.svelte';
import { UiStore } from './ui.svelte';
import { WindowStore } from './window.svelte';
import { WindowOptionsStore } from './windowOptions.svelte';
import { WorktreesStore } from './worktrees.svelte';

export const app = new AppStore(api);
export const settings = new SettingsStore(api);
export const links = new LinkPrompt(api);
export const notices = new NoticeStore();
export const projects = new ProjectActions(api, app, notices, i18n.t);
export const ui = new UiStore();
export const win = new WindowStore();
/** The window's tabs, panels and their sizes (W3-13 phase B). */
export const layout = new LayoutStore();
export const sessions = new SessionsStore(runtime, {
  reloadSessions: () => app.reloadSessions(),
  patchSession: (id, patch) => app.patchSession(id, patch),
  projectOf: (id) => app.chat(id)?.session.projectId ?? null,
  profileOf: (id) => app.chat(id)?.session.profileId ?? null,
  titleOf: (id) => app.chat(id)?.session.title ?? '',
  resultArrived: (id) => ui.resultArrived(id),
});
export const accounts = new AccountsStore(runtime, app, notices, i18n.t);
export const cli = new CliStore(runtime);
/** "Open when Windows starts", "Keep working in the tray", Windows' notifications (ADR 0027). */
export const windowOptions = new WindowOptionsStore(runtime, settings);
/**
 * Notifications, the taskbar count, the tray icon and what a notification click opens (W3-11,
 * AI-4): it reads every chat's live events after the session store's own readers. A click only
 * opens.
 */
export const attention = new AttentionStore({
  rt: runtime,
  enabled: (kind) => (kind === 'needsYou' ? settings.notifyNeedsYou : settings.notifyFinished),
  agentsRunning: (id) => sessions.activity.agentsRunning(id),
  openChat: (id) => {
    const chat = app.chat(id);
    if (chat) ui.openChat(id, chat.session.projectId);
    return chat !== undefined;
  },
  showCard: (requestId) => sessions.requestFocus(requestId),
  openInbox: () => ui.openInbox(),
  limitNotice: ({ label, window }) =>
    notices.push(
      'info',
      window === null
        ? i18n.t('notify.limitReset', { account: label })
        : i18n.t('notify.limitResetModel', { account: label, model: window }),
    ),
  expiryReported: (id, at) => {
    const profile = app.chat(id)?.session.profileId;
    const view = profile ? accounts.view(profile) : undefined;
    if (view && view.loginExpiresAt !== at) void accounts.loadViews();
  },
  cliChanged: () => void cli.load(),
});
sessions.observe(attention);
/** The lineage view of open branches (W3-12). */
export const lineage = new LineageStore(runtime);
export const policy = new PolicyStore(runtime);
/** The Permissions view (W3-07): rules as each chat's CLI reported them; read-only. */
export const permissions = new PermissionsStore({
  rt: runtime,
  openTab: (id) => {
    const chat = app.chat(id);
    if (ui.chatId !== id && chat) ui.openChat(id, chat.session.projectId);
    ui.panelTab = 'permissions';
    ui.panelOpen = true;
    // The context panel's chat section may be folded (W3-13 phase B): the user asked to see it.
    if (layout.panel.chatFolded) layout.patchPanel({ chatFolded: false });
  },
});
/** Language servers (W4-12): Settings › Language servers and the first-open prompt. */
export const lsp = new LspStore(lspPort, (kind, text) => notices.push(kind, text), i18n.t);
export const lspPrompts = new LspPromptStore(lspPort, lsp);
/** The browser pane (W4-08b): its pages, questions, downloads and settings. */
export const browser = new BrowserStore({
  layout,
  rootOf: async (target) => (await import('$lib/workspace/roots')).rootOf(target),
  askLink: (url) => void links.request(url),
  notify: (kind, code) => notices.push(kind, i18n.t(errorKey(code))),
  project: () => layout.key || null,
  loadProfiles: () => browserProfiles().ensure(),
  profiles: () => browserProfiles().list(),
  profileOfProject: (projectId) => browserProfiles().ofProject(projectId),
  profileOfHost: (host) => browserProfiles().ofHost(host),
  key: (init) => {
    // The app's own chords, pressed in a page: the UI gets the focus, then the key. The
    // page's own ones (reload, back, forward, tools) leave the focus in it.
    const page = init.altKey === true || ['F5', 'F12', 'KeyR'].includes(init.code ?? '');
    const press = () =>
      window.dispatchEvent(new KeyboardEvent('keydown', { ...init, bubbles: true, cancelable: true }));
    if (page && !init.ctrlKey) press();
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
});
layout.onRemoved = (tabs) => browser.removed(tabs);
links.pane = { open: (url) => void browser.open(url) };
/** Where the pane's window is (the engine's, over the app's own). */
export const browserPane = new PaneController((tab) => browser.shown(tab));
/** The extension library of one account (W4-06): Settings › Accounts › <account> › Extensions. */
export const library = new LibraryStore({
  port: libraryPort,
  chatRuns: (profileId) =>
    [...sessions.live].some(([id, live]) => live.running && app.chat(id)?.session.profileId === profileId),
});
export const worktrees = new WorktreesStore(runtime, {
  start: (request) => sessions.start(request),
  askTrust: (projectId, then, resume) => sessions.askTrust(projectId, then, resume),
  notify: (kind, text) => notices.push(kind, text),
  t: i18n.t,
});

/** The chat menu's and the sidebar rows' lifecycle actions (W3-08). */
export const chatActions = new ChatActionsStore({
  rt: runtime,
  chat: (id) => app.chat(id),
  patchChat: (id, patch) => app.patchSession(id, patch),
  removeChat: (id) => app.removeSession(id),
  live: (id) => sessions.get(id),
  forgetLive: (id) => sessions.forget(id),
  sendText: (id, text) => sessions.sendText(id, text),
  cancelQueued: (id, itemId) => sessions.activity.cancelQueued(id, itemId),
  openChatId: () => ui.chatId,
  goHome: (projectId) => ui.newChat(projectId),
  openFolder: async (chat) => {
    const worktreeId = chat.session.worktreeId ?? null;
    if (worktreeId) {
      await worktrees.openFolder(worktreeId);
      return true;
    }
    return projects.reveal(chat.session.projectId);
  },
  copy: async (text) => {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      return false;
    }
  },
  notify: (kind, text) => notices.push(kind, text),
  t: i18n.t,
  branch: (request) => sessions.branch(request),
  openChat: (id, projectId) => ui.openChat(id, projectId),
});

/** "Add account" everywhere (footer, home card, composer chip, palette, Settings). */
export function addAccount(): void {
  if (accounts.canAdd) {
    ui.paletteOpen = false;
    accounts.openAdd();
  } else ui.openSettings('accounts');
}
