// Titles as the window shows them (docs/design/redesign/shell.md 2.3): files, pages and chats name
// themselves, so a title is text only.

/** The longest title that is shown. */
export const MAX_TITLE = 200;

/** Control characters (C0, C1) and the ones that turn the reading direction around. */
// eslint-disable-next-line no-control-regex -- removing them is the point
const HIDDEN = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]+/gu;

/** The longest place (a path, an address) that is shown: longer than any real one. */
export const MAX_PLACE = 2000;

function cut(text: string, max: number): string {
  // A character is one unit or two: a text of no more units than `max` fits, and one character
  // more than `max` is all that is looked at of a longer one.
  if (text.length <= max) return text;
  const characters = [...text.slice(0, 2 * (max + 1))];
  return characters.length > max ? `${characters.slice(0, max - 1).join('')}…` : text;
}

/** A title without control and direction characters, on one line, 200 characters at most. */
export function plainTitle(title: string): string {
  return cut(title.replace(HIDDEN, ' ').replace(/\s+/gu, ' ').trim(), MAX_TITLE);
}

/** A path or an address as it is spelled, without control and direction characters. */
export function plainPlace(place: string): string {
  return cut(place.replace(HIDDEN, ' '), MAX_PLACE);
}
