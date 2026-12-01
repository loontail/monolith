// Whether a script was started as the program (`node scripts/<name>.mjs`) or imported (by a
// test or another script). Node loads the entry module by its real path, while
// process.argv[1] keeps the path as it was typed: through a symbolic link or a junction the two
// differ, so they are never compared as they are. Node names the entry module itself
// (import.meta.main); where it does not, both sides are compared after resolving their links.

import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** True when the module of `meta` (its import.meta) is the program Node was started with. */
export function isMainModule(meta, entry = process.argv[1]) {
  if (typeof meta.main === 'boolean') return meta.main;
  if (!entry) return false;
  try {
    return realpathSync(entry) === realpathSync(fileURLToPath(meta.url));
  } catch {
    return false;
  }
}
