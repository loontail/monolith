// The app's store instances, wired to the real bindings.

import { api } from '$lib/ipc/client';
import { AppStore } from './app.svelte';
import { LinkPrompt } from './links.svelte';
import { SettingsStore } from './settings.svelte';
import { UiStore } from './ui.svelte';

export const app = new AppStore(api);
export const settings = new SettingsStore(api);
export const links = new LinkPrompt(api);
export const ui = new UiStore();
