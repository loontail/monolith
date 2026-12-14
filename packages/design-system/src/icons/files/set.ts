// The file-type icons: which one a file or a folder gets by its name, as VS Code's icon themes
// pick them, and where its picture is. A chunk of its own (load.svelte.ts asks for it), and the
// pictures are files of static/file-icons/: the start loads neither, and a picture loads where it
// is first on screen.

import type { Theme } from '../../base/theme.svelte';
import { EXTENSIONS, FILE_NAMES, FOLDERS, LIGHT } from './table';

/** Where static/file-icons/ is served. */
const PLACE = '/file-icons/';

const LIGHT_ONES = new Set(LIGHT);
const KNOWN = new Set([
  'file',
  'folder',
  'folder-open',
  ...Object.values(FILE_NAMES),
  ...Object.values(EXTENSIONS),
]);
for (const id of Object.values(FOLDERS)) KNOWN.add(`folder-${id}`).add(`folder-${id}-open`);

/** A folder's name as the table keeps it: `.github`, `_src`, `-src` and `__src__` are `github`, `src`. */
export const folderBase = (name: string): string =>
  name
    .toLowerCase()
    .replace(/^__(.+)__$/u, '$1')
    .replace(/^[._-]/u, '');

/**
 * The icon of a file by its whole name, else by what follows a dot of it, the longest first
 * (`app.test.ts` is a test before it is TypeScript); of a folder by its name, open or closed.
 */
export function iconId(name: string, folder: boolean, open = false): string {
  const lower = name.toLowerCase();
  if (folder) {
    const id = FOLDERS[folderBase(lower)];
    return `folder${id ? `-${id}` : ''}${open ? '-open' : ''}`;
  }
  const whole = FILE_NAMES[lower];
  if (whole) return whole;
  for (let dot = lower.indexOf('.'); dot >= 0; dot = lower.indexOf('.', dot + 1)) {
    const id = EXTENSIONS[lower.slice(dot + 1)];
    if (id) return id;
  }
  return 'file';
}

/** The picture of an icon in a theme, its light copy where it has one; null for no icon of ours. */
export function iconUrl(id: string, theme: Theme): string | null {
  if (!KNOWN.has(id)) return null;
  return `${PLACE}${theme === 'light' && LIGHT_ONES.has(id) ? `${id}_light` : id}.svg`;
}
