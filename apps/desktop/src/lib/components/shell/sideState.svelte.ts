// The side bar's own view state: the project its list shows, or its Inbox instead; while it is
// folded to its rail, the project whose list (or the Inbox) floats over the window; the projects
// whose archived chats show. Never stored: at a start the list shows the project in view.

import { SvelteSet } from 'svelte/reactivity';
import type { ProjectId } from '$lib/ipc/client';

class SideState {
  /** The project the user picked in the switcher; it gives way when a chat of another one comes in view. */
  picked = $state<ProjectId | null>(null);
  /** The column lists the Inbox (its Inbox row), until a project is picked or Inbox is again. */
  inbox = $state(false);
  /** Folded: the project whose list floats beside the rail; null: none. */
  peek = $state<ProjectId | null>(null);
  /** Folded: the Inbox floats beside the rail. */
  peekInbox = $state(false);
  /** The projects whose list shows their archived chats under "Archived N". */
  archived = new SvelteSet<ProjectId>();

  /** The list shows a project's chats: the one picked, not the Inbox. */
  show(id: ProjectId): void {
    this.picked = id;
    this.inbox = false;
  }

  /** Folded: a project's list floats, or the Inbox does (`null`), or nothing does any more. */
  float(id: ProjectId | 'inbox' | null): void {
    this.peek = id === 'inbox' ? null : id;
    this.peekInbox = id === 'inbox';
  }

  toggleArchived(id: ProjectId): void {
    if (this.archived.has(id)) this.archived.delete(id);
    else this.archived.add(id);
  }
}

export const side = new SideState();
