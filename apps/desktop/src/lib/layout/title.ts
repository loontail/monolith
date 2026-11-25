// Titles as the window shows them (docs/design/redesign/shell.md 2.3): files, pages and chats name
// themselves, so a title is text only.

/** The longest title that is shown. */
export const MAX_TITLE = 200;

/** Control characters (C0, C1) and the ones that turn the reading direction around. */
// eslint-disable-next-line no-control-regex -- removing them is the point
const HIDDEN = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]+/gu;

/** A title without control and direction characters, on one line, 200 characters at most. */
export function plainTitle(title: string): string {
  const text = title.replace(HIDDEN, ' ').replace(/\s+/gu, ' ').trim();
  const characters = [...text];
  return characters.length > MAX_TITLE ? `${characters.slice(0, MAX_TITLE - 1).join('')}…` : text;
}
