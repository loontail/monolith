// What a strip asks of the file popover: a choice that is only there ("Reopen with").

export type FileStep = 'facts' | 'language' | 'reopen' | 'saveWith' | 'server';

class FilePopoverAsked {
  #asked = $state.raw<{ tabId: string; step: FileStep } | null>(null);

  ask(tabId: string, step: FileStep): void {
    this.#asked = { tabId, step };
  }

  /** The step the popover of `tabId` was asked to open at, once. */
  take(tabId: string): FileStep | null {
    if (this.#asked?.tabId !== tabId) return null;
    const { step } = this.#asked;
    this.#asked = null;
    return step;
  }
}

export const filePopover = new FilePopoverAsked();
