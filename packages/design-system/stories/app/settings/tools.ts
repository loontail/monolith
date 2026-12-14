// What the stories of Settings > Tools share: the account's rows read as the page reads them.

import type { ToolRow } from '$lib/tools/port';
import { tools } from '$lib/stores';

/** The first account's rows, read. */
export async function opened(profileId = 'refpersonal'): Promise<void> {
  await tools.open(profileId);
}

/** A row of the rows read, by its id (`plugin:issue-kit`). */
export function rowOf(id: string): ToolRow {
  const row = tools.view?.rows.find((one) => one.id === id);
  if (!row) throw new Error(`no row ${id} in the mocks`);
  return row;
}
