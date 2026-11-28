// The side bar's own view state: the project its list shows, or its Inbox instead; while it is
// folded to its rail, the project whose list (or the Inbox) floats over the window; the projects
// whose archived chats show; a rename asked for that its head or tile takes. Never stored: at a
// start the list shows the project in view.

import { SvelteSet } from 'svelte/reactivity';
import type { ProjectId } from '$lib/ipc/client';
import type { SessionId } from '$lib/runtime/types';

class SideState {
  /** The project the user picked on the rail; it gives way when a chat of another one comes in view. */
  picked = $state<ProjectId | null>(null);
  /** The panel shows the Inbox (the rail's Inbox), until a project is picked or Inbox is again. */
  inbox = $state(false);
  /** Folded: the project whose list floats beside the rail; null: none. */
  peek = $state<ProjectId | null>(null);
  /** Folded: the Inbox floats beside the rail. */
  peekInbox = $state(false);
  /** The projects whose list shows their archived chats under "Archived N". */
  archived = new SvelteSet<ProjectId>();
  /** Rename asked for a project (its menu, F2 on its tile): its list's head takes it as it shows. */
  renamingProject = $state<ProjectId | null>(null);
  /** Rename asked for a chat (the list's right click): its tile takes it. */
  renamingChat = $state<SessionId | null>(null);

  /** The list shows a project's chats: the one picked, not the Inbox. */
  show(id: ProjectId): void {
    this.picked = id;
    this.inbox = false;
  }

  /**
   * The project's name is renamed in place, in the head of its list: the list shows it (`folded`:
   * over the window), and the head takes the edit.
   */
  renameProject(id: ProjectId, folded: boolean): void {
    if (folded) this.float(id);
    else this.show(id);
    this.renamingProject = id;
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
