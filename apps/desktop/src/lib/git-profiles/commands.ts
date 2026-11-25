// What Search finds of Git profiles (docs/design/redesign/git-profiles.md 2.8): "Add a Git
// profile", and each profile by its label, which opens Settings at it. "Git profiles" itself is a
// section of Settings.

import type { Command } from '$lib/components/shell/commands';
import { Branch } from '$lib/components/ui/icons';
import { gitProfiles } from './index';

export const ADD_GIT_PROFILE: Command = {
  id: 'add-git-profile',
  label: 'gitProfiles.command.add',
  icon: Branch,
  words: 'new git profile identity author',
  run: () => {
    gitProfiles.openNew();
    gitProfiles.openSettings(null, 'newGitProfile');
  },
};

/** One command per profile, in the order of Settings. */
export function profileCommands(): Command[] {
  return gitProfiles.profiles.map((profile) => ({
    id: `git-profile-${profile.id}`,
    label: 'gitProfiles.command.open',
    params: { label: profile.label },
    icon: Branch,
    words: `git profile ${profile.authorName} ${profile.authorEmail}`,
    run: () => gitProfiles.openSettings(profile.id),
  }));
}
