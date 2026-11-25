// Who may put the focus into a file's tab (files-editor.md 5.1): what opens or activates one asks,
// and the view takes the request once it stands. Without a request the focus stays where it is: in
// the tree, in a list of results, in the + menu's field.

class EditorFocus {
  #wanted = $state<string | null>(null);

  /** The user goes to this tab: its view takes the focus as soon as it is there. */
  request(tabId: string): void {
    this.#wanted = tabId;
  }

  /** The view of `tabId` may take the focus, once. Reactive: a view on screen hears of a request. */
  take(tabId: string): boolean {
    if (this.#wanted !== tabId) return false;
    this.#wanted = null;
    return true;
  }

  /** The user went elsewhere. */
  drop(): void {
    this.#wanted = null;
  }
}

export const editorFocus = new EditorFocus();
