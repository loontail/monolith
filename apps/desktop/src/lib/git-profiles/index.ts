// The app's Git profiles (docs/design/redesign/git-profiles.md 5): one store, over the port that
// tests and the dev mocks can replace.

import { notices, ui } from '$lib/stores';
import { gitProfilesPort } from './port';
import { ProjectReposStore } from './projects.svelte';
import { GitProfilesStore } from './store.svelte';

export const gitProfiles = new GitProfilesStore(gitProfilesPort, {
  openSettings: (profileId, dialog) =>
    ui.openSettings('gitProfiles', {
      ...(profileId ? { gitProfile: profileId } : {}),
      ...(dialog ? { dialog } : {}),
    }),
  notice: (text) => void notices.push('info', text),
});

/** The repositories of each project with who commits in them (Settings › Projects). */
export const projectRepos = new ProjectReposStore(gitProfilesPort);
