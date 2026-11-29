// What a strip asks of the status line under a text: a list of one of its facts ("Reopen with").

/** The lists the status line opens over itself. */
export type StatusList = 'language' | 'reopen' | 'saveWith';

class FileStatusAsked {
  #asked = $state.raw<{ tabId: string; list: StatusList } | null>(null);

  ask(tabId: string, list: StatusList): void {
    this.#asked = { tabId, list };
  }

  /** The list the status line of `tabId` was asked to open, once. */
  take(tabId: string): StatusList | null {
    if (this.#asked?.tabId !== tabId) return null;
    const { list } = this.#asked;
    this.#asked = null;
    return list;
  }
}

export const fileStatus = new FileStatusAsked();
