// The chat title's edit in place (CU-12): Enter or a blur saves, Esc cancels. Esc ends the edit
// before the input goes away, and the blur that removing a focused input fires (Blink does) finds
// nothing to save. The chat on screen is renamed in its tab, its head tab (`tabRename`); a chat's
// tile in the side bar is renamed where it stands.

import type { SessionId } from '$lib/runtime/types';

export class TitleEdit {
  editing = $state(false);
  draft = $state('');

  begin(title: string): void {
    this.draft = title;
    this.editing = true;
  }

  /** Esc: the edit ends and nothing is saved. */
  cancel(): void {
    this.editing = false;
  }

  /**
   * Enter or blur: the edit ends; returns the title to save, or null when there is nothing
   * to save (the edit ended already, the text is empty or unchanged).
   */
  commit(current: string): string | null {
    if (!this.editing) return null;
    this.editing = false;
    const next = this.draft.trim();
    return next === '' || next === current ? null : next;
  }
}

/**
 * The head tab's title is renamed in place: asked for by F2, a double click on the tab or the chat
 * menu's Rename, wherever they are heard; the tab of that chat takes it and ends it.
 */
class TabRename {
  /** The chat whose tab's title is a field now, or null. */
  chatId = $state<SessionId | null>(null);

  ask(id: SessionId): void {
    this.chatId = id;
  }

  /** The edit of `id` ended (another one's ask stays). */
  end(id: SessionId): void {
    if (this.chatId === id) this.chatId = null;
  }
}

export const tabRename = new TabRename();
