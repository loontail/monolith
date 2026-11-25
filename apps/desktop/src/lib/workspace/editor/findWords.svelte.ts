// What the window's editors look for (files-editor.md 2.8): one text for all of them, so the next
// file is searched for the same.

export interface FindText {
  text: string;
  replace: string;
  caseSensitive: boolean;
  wholeWord: boolean;
  regexp: boolean;
  preserveCase: boolean;
}

class FindWords implements FindText {
  text = $state('');
  replace = $state('');
  caseSensitive = $state(false);
  wholeWord = $state(false);
  regexp = $state(false);
  preserveCase = $state(false);
}

export const findWords = new FindWords();
