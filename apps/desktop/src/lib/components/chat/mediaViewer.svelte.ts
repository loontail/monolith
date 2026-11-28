// Which chat shows its media viewer, at which picture (`ui/chat/media.ts` keys), and where. A click
// on a picture of a chat's rows asks for it, in the chat's column or in the Agents panel beside it.
// The chat's view draws it over its column while it is on screen; else the chat's Agents panel draws
// it over the window (ChatMedia.svelte). A chat no place draws has none.

import { untrack } from 'svelte';
import { SvelteMap } from 'svelte/reactivity';

/** Where a chat's viewer can be drawn: over its column, or over the window from its Agents panel. */
export type MediaPlace = 'column' | 'panel';

class MediaViewerState {
  shown = $state.raw<{ chatId: string; key: string } | null>(null);
  /** The places of each chat that can draw it now, with how many of each. */
  #hosts = new SvelteMap<string, Readonly<Record<MediaPlace, number>>>();

  /** Shows the media of `chatId` at `key`, where a place of the chat can draw it. */
  show(chatId: string, key: string): void {
    if (this.placeOf(chatId) !== null) this.shown = { chatId, key };
  }

  /** The picture `chatId` shows; null while it shows none. */
  keyIn(chatId: string): string | null {
    return this.shown?.chatId === chatId ? this.shown.key : null;
  }

  /** Closes the viewer of `chatId` (any one without it). */
  close(chatId?: string): void {
    if (chatId === undefined || this.shown?.chatId === chatId) this.shown = null;
  }

  /** Where `chatId`'s viewer is drawn: its column while it is on screen, else its Agents panel; null: nowhere. */
  placeOf(chatId: string): MediaPlace | null {
    const hosts = this.#hosts.get(chatId);
    if (!hosts) return null;
    return hosts.column > 0 ? 'column' : hosts.panel > 0 ? 'panel' : null;
  }

  /**
   * `place` of `chatId` can draw its viewer until the returned function is called. A viewer drawn
   * there then closes: the chat left the screen, or its panel closed. Untracked: an effect that hosts
   * does not depend on the hosts, which would host it again.
   */
  host(chatId: string, place: MediaPlace): () => void {
    untrack(() => this.#count(chatId, place, 1));
    let done = false;
    return () => {
      if (done) return;
      done = true;
      untrack(() => {
        const drawn = this.placeOf(chatId) === place;
        this.#count(chatId, place, -1);
        if (drawn && this.placeOf(chatId) !== place) this.close(chatId);
      });
    };
  }

  #count(chatId: string, place: MediaPlace, by: 1 | -1): void {
    const now = this.#hosts.get(chatId) ?? { column: 0, panel: 0 };
    const next = { ...now, [place]: Math.max(0, now[place] + by) };
    if (next.column === 0 && next.panel === 0) this.#hosts.delete(chatId);
    else this.#hosts.set(chatId, next);
  }
}

export const mediaViewer = new MediaViewerState();
