// The app's store instances, wired to the real bindings.

import { i18n } from '$lib/i18n/index.svelte';
import { api } from '$lib/ipc/client';
import { AppStore } from './app.svelte';
import { LinkPrompt } from './links.svelte';
import { NoticeStore } from './notices.svelte';
import { ProjectActions } from './projects.svelte';
import { SettingsStore } from './settings.svelte';
import { UiStore } from './ui.svelte';
import { WindowStore } from './window.svelte';

export const app = new AppStore(api);
export const settings = new SettingsStore(api);
export const links = new LinkPrompt(api);
export const notices = new NoticeStore();
export const projects = new ProjectActions(api, app, notices, i18n.t);
export const ui = new UiStore();
export const win = new WindowStore();
