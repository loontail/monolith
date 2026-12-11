// What the stories of Git profiles stand on: the dev mocks' profiles (Personal, Work …), read as
// Settings › Git profiles reads them. Called from a story's `setup`.

import { gitProfiles } from '$lib/git-profiles';
import type { GitProfileView } from '$lib/git-profiles/contract';
import { settled } from './atlas';

/** The profiles read (or a moment of it, where the mocks never answer), and none of their dialogs open. */
export async function profiles(): Promise<readonly GitProfileView[]> {
  gitProfiles.dialog = null;
  await settled(gitProfiles.ensure(), 3000);
  return gitProfiles.profiles;
}

/** The `index`th profile, or the first, as a story's `loaded.profile`. */
export const profileAt =
  (index = 0) =>
  async () => {
    const all = await profiles();
    return { profile: all[index] ?? all[0] };
  };
