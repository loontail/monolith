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

/**
 * What is wrong with the name of a new project folder, trimmed (as the core's `new_folder_name`
 * has it); null: nothing, or nothing typed yet.
 */
export function folderNameProblem(
  name: string,
  t: (key: MessageKey, params?: Params) => string,
): string | null {
  if (name === '') return null;
  if ([...name].length > MAX_PROJECT_NAME)
    return t('settings.projects.name.long', { count: MAX_PROJECT_NAME });
  // eslint-disable-next-line no-control-regex
  if (name === '.' || name === '..' || /[\\/:*?"<>|\u0000-\u001f\u007f]|\.$/u.test(name))
    return t('project.new.nameBad');
  return null;
}

/** The folder a folder is in ("C:\src\atlas": "C:\src"); a drive's root is its own. */
export function parentFolder(path: string): string {
  const trimmed = path.replace(/[\\/]+$/u, '');
  const at = Math.max(trimmed.lastIndexOf('\\'), trimmed.lastIndexOf('/'));
  if (at < 0) return path;
  const parent = trimmed.slice(0, at);
  // "C:" alone is the drive's current folder, not its root.
  return /^[A-Za-z]:$/u.test(parent) ? `${parent}\\` : parent || path;
}

/** A folder in a folder, by the separator the place has ("C:\src" and "atlas": "C:\src\atlas"). */
export function inFolder(place: string, name: string): string {
  const separator = place.includes('/') && !place.includes('\\') ? '/' : '\\';
  return `${place.replace(/[\\/]+$/u, '')}${separator}${name}`;
}
