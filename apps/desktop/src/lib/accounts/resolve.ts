// The account a new chat starts under (docs/design/redesign/accounts-settings.md A9). Pure: the user's
// pick, what the project was used with, the latest chats. No limit, usage, error or running chat is an
// input (hard constraint 5), so none of them changes the answer, and a signed-out account stays chosen.

import { lastActivity } from '$lib/chats';
import type { ProjectId, SessionListItem } from '$lib/ipc/client';
import type { ProfileId, ProfileView } from '$lib/runtime/types';

type Account = Pick<ProfileView, 'removed' | 'signIn'> & { readonly profile: { readonly id: ProfileId } };

export interface ResolveInput<V extends Account> {
  /** Every account, in the order they were linked. */
  views: readonly V[];
  /** The draft's pick for this project. */
  pick: ProfileId | null;
  project: ProjectId | null;
  /** The account the last chat of each project started under. */
  memory: Readonly<Partial<Record<ProjectId, ProfileId>>>;
  chats: readonly SessionListItem[];
}

/** The account, or null when there is none. */
export function resolveAccount<V extends Account>(input: ResolveInput<V>): V | null {
  const live = input.views.filter((v) => !v.removed);
  const find = (id: ProfileId | null | undefined) => live.find((v) => v.profile.id === id);
  const open = input.chats
    .filter((c) => !c.session.archived)
    .sort((a, b) => lastActivity(b) - lastActivity(a));
  const project = input.project;
  return (
    find(input.pick) ??
    find(project === null ? null : input.memory[project]) ??
    // The latest chat whose account is there.
    open
      .filter((c) => c.session.projectId === project)
      .map((c) => find(c.session.profileId))
      .find(Boolean) ??
    open.map((c) => find(c.session.profileId)).find(Boolean) ??
    live.find((v) => v.signIn === 'signedIn') ??
    live[0] ??
    null
  );
}
