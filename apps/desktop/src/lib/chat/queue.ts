// The queue of a chat's dock (docs/design/redesign/chat.md 2.11): messages sent while a turn runs,
// in the order the CLI takes them. Edit takes one back into the composer; nothing typed is lost.

import type { DraftAttachment } from './composer';

export interface Draft {
  text: string;
  attachments: readonly DraftAttachment[];
}

/**
 * The composer after Edit (or Undo of Remove) took `item` back: its text and files come before
 * what the composer holds, a blank line between the texts. A file that is there already is not
 * added twice.
 */
export function mergeDraft(draft: Draft, item: Draft): { text: string; attachments: DraftAttachment[] } {
  const own = item.text.replace(/\s+$/u, '');
  const rest = draft.text.replace(/^\s+/u, '');
  const text = own === '' ? draft.text : rest === '' ? own : `${own}\n\n${rest}`;
  const ids = new Set(item.attachments.map((a) => a.id));
  return {
    text,
    attachments: [...item.attachments, ...draft.attachments.filter((a) => !ids.has(a.id))],
  };
}

/** Where the caret goes after Edit: at the end of the message that came back. */
export function editCaret(item: Draft): number {
  return item.text.replace(/\s+$/u, '').length;
}
