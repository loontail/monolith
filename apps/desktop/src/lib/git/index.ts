// The app's Git view state (W4-04), wired to the trust review of the sessions store.

import { sessions } from '$lib/stores';
import { GitStore } from './store.svelte';

export const git = new GitStore({
  askTrust: (projectId, worktreeId, resume) => sessions.askTrust(projectId, 'git', resume, null, worktreeId),
});

export { GitStore } from './store.svelte';
export type { HookPrompt } from './store.svelte';
