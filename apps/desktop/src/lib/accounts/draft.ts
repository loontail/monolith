// The account New chat of a project would start in: the draft's own pick for the project, else
// what `resolveAccount` chooses. A lookup that changes nothing; marks such as New chat's tab show it.

import type { ProjectId } from '$lib/ipc/client';
import type { ProfileView } from '$lib/runtime/types';
import { accounts, app, sessions } from '$lib/stores';

export const draftAccount = (projectId: ProjectId | null): ProfileView | null =>
  accounts.resolve(sessions.home.pickFor(projectId), projectId, app.sessions);
