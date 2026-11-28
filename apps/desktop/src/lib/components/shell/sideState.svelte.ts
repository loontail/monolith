// The side bar's own view state: the project its list shows, and, while it is folded to its rail, the
// project whose list floats over the window. Never stored: at a start the list shows the project in
// view.

import type { ProjectId } from '$lib/ipc/client';

class SideState {
  /** The project the user picked on the rail; it gives way when a chat of another one comes in view. */
  picked = $state<ProjectId | null>(null);
  /** Folded: the project whose list floats beside the rail; null: none. */
  peek = $state<ProjectId | null>(null);
}

export const side = new SideState();
