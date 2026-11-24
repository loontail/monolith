// The chat title's edit in the header (CU-12): Enter or a blur saves, Esc cancels. Esc ends
// the edit before the input goes away, and the blur that removing a focused input fires
// (Blink does) finds nothing to save.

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
