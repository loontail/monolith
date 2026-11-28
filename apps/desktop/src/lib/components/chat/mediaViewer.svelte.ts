// Which chat shows its media viewer, at which picture (`ui/chat/media.ts` keys). A click on a
// picture of a chat's rows asks for it, in the chat's column or in the Agents panel beside it; the
// chat's view draws it over its column while it is on screen (ChatMedia.svelte).

class MediaViewerState {
  shown = $state.raw<{ chatId: string; key: string } | null>(null);

  /** Shows the media of `chatId` at `key`. */
  show(chatId: string, key: string): void {
    this.shown = { chatId, key };
  }

  /** The picture `chatId` shows; null while it shows none. */
  keyIn(chatId: string): string | null {
    return this.shown?.chatId === chatId ? this.shown.key : null;
  }

  /** Closes the viewer of `chatId` (any one without it). */
  close(chatId?: string): void {
    if (chatId === undefined || this.shown?.chatId === chatId) this.shown = null;
  }
}

export const mediaViewer = new MediaViewerState();
