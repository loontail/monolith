// The app's store instances, wired to the real bindings and the session runtime.

import { i18n } from '$lib/i18n/index.svelte';
import { api } from '$lib/ipc/client';
import { lspPort } from '$lib/lsp/port';
import { LspPromptStore, LspStore } from '$lib/lsp/store.svelte';
import { runtime } from '$lib/runtime';
import { AccountsStore, CliStore } from './accounts.svelte';
import { AppStore } from './app.svelte';
import { LinkPrompt } from './links.svelte';
import { NoticeStore } from './notices.svelte';
import { PolicyStore } from './policy.svelte';
import { ProjectActions } from './projects.svelte';
import { SessionsStore } from './sessions.svelte';
import { SettingsStore } from './settings.svelte';
import { UiStore } from './ui.svelte';
import { WindowStore } from './window.svelte';
import { WorktreesStore } from './worktrees.svelte';

export const app = new AppStore(api);
export const settings = new SettingsStore(api);
export const links = new LinkPrompt(api);
export const notices = new NoticeStore();
export const projects = new ProjectActions(api, app, notices, i18n.t);
export const ui = new UiStore();
export const win = new WindowStore();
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
export const policy = new PolicyStore(runtime);
/** Language servers (W4-12): Settings › Language servers and the first-open prompt. */
export const lsp = new LspStore(lspPort, (kind, text) => notices.push(kind, text), i18n.t);
export const lspPrompts = new LspPromptStore(lspPort, lsp);
export const worktrees = new WorktreesStore(runtime, {
  start: (request) => sessions.start(request),
  askTrust: (projectId, then, resume) => sessions.askTrust(projectId, then, resume),
  notify: (kind, text) => notices.push(kind, text),
  t: i18n.t,
});

/** "Add account" everywhere (footer, home card, composer chip, palette, Settings). */
export function addAccount(): void {
  if (accounts.canAdd) {
    ui.paletteOpen = false;
    accounts.openAdd();
  } else ui.openSettings('accounts');
}
