// What the stories of Find in files do in the Files panel: type a search into its field and wait
// for what it finds, turn Replace on with a text.

import { click, find, keys, pause, type } from './play';

export const PANEL = '[data-files-panel]';
export const QUERY = `${PANEL} [data-find-query]`;
export const RESULT = `${PANEL} [data-find-results] [data-row-key]`;

/** `text` typed into "Find in files", Enter, then `wait` (a result row) on screen. */
export async function search(text: string, wait: string | null = RESULT): Promise<void> {
  await type(QUERY, `${text}{Enter}`);
  if (wait) await find(wait);
  await pause(400);
}

/** Replace on, with `text`. */
export async function replaceWith(text: string): Promise<void> {
  await click(`${PANEL} [data-find-chip="replace"]`);
  await type(`${PANEL} input[data-find-replacement]`, text);
  await pause(200);
}

/** Regular expressions on, from the field (Alt+R). */
export async function regex(): Promise<void> {
  await click(QUERY);
  await keys('{Alt>}r{/Alt}');
}
