// The side bar's own view state: the project its list shows, or its Inbox instead; the projects
// whose archived chats show; a rename asked for that its switcher or a chat's tile takes. Never
// stored: at a start the list shows the project in view.

import { SvelteSet } from 'svelte/reactivity';
import type { ProjectId } from '$lib/ipc/client';
import type { SessionId } from '$lib/runtime/types';

class SideState {
  /** The project the user picked in the switcher; it gives way when a chat of another one comes in view. */
  picked = $state<ProjectId | null>(null);
  /** The column lists the Inbox (its Inbox row), until a project is picked or Inbox is again. */
  inbox = $state(false);
  /** The projects whose list shows their archived chats under "Archived N". */
  archived = new SvelteSet<ProjectId>();
  /** Rename asked for a project (Rename of its menu): the switcher takes it as it shows the project. */
  renamingProject = $state<ProjectId | null>(null);
  /** Rename asked for a chat (Rename of its menu): its tile takes it. */
  renamingChat = $state<SessionId | null>(null);

  /** The list shows a project's chats: the one picked, not the Inbox. */
  show(id: ProjectId): void {
    this.picked = id;
    this.inbox = false;
  }

  /** A project's name is renamed in place, in the switcher: the column shows it, and it takes the edit. */
  renameProject(id: ProjectId): void {
    this.show(id);
    this.renamingProject = id;
  }

  toggleArchived(id: ProjectId): void {
    if (this.archived.has(id)) this.archived.delete(id);
    else this.archived.add(id);
  }
}

export const side = new SideState();
