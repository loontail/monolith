// The side bar's own view state: the project its list shows, or its Inbox instead; the projects
// whose archived chats show. Never stored: at a start the list shows the project in view.

import { SvelteSet } from 'svelte/reactivity';
import type { ProjectId } from '$lib/ipc/client';

class SideState {
  /** The project the user picked in the switcher; it gives way when a chat of another one comes in view. */
  picked = $state<ProjectId | null>(null);
  /** The column lists the Inbox (its Inbox row), until a project is picked or Inbox is again. */
  inbox = $state(false);
  /** The projects whose list shows their archived chats under "Archived N". */
  archived = new SvelteSet<ProjectId>();

  /** The list shows a project's chats: the one picked, not the Inbox. */
  show(id: ProjectId): void {
    this.picked = id;
    this.inbox = false;
  }

  toggleArchived(id: ProjectId): void {
    if (this.archived.has(id)) this.archived.delete(id);
    else this.archived.add(id);
  }
}

export const side = new SideState();
