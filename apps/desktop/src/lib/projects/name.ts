// A project's name as the user may give it, wherever it is renamed (the side bar's switcher, its page
// in Settings). The core checks it again (projects.rs).

import type { MessageKey, Params } from '$lib/i18n/index.svelte';

/** As the core has it (projects.rs `MAX_NAME_CHARS`). */
export const MAX_PROJECT_NAME = 80;

/** What is wrong with a name, trimmed; null: nothing. */
export function projectNameProblem(
  name: string,
  t: (key: MessageKey, params?: Params) => string,
): string | null {
  if (name === '') return t('settings.projects.name.empty');
  if ([...name].length > MAX_PROJECT_NAME)
    return t('settings.projects.name.long', { count: MAX_PROJECT_NAME });
  return null;
}
