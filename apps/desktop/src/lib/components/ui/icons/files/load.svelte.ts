// The file-type icons' chunk, asked for once, at the first icon that is drawn.

type FileIcons = typeof import('./set');

let loaded = $state.raw<FileIcons | 'failed' | null>(null);
let asked = false;

/**
 * The icons once their chunk is in, null while it loads (the first call asks for it), `failed`
 * when it did not load: the plain marks of a file and a folder stand in then.
 */
export function fileIcons(): FileIcons | 'failed' | null {
  if (!asked) {
    asked = true;
    void import('./set').then(
      (set) => (loaded = set),
      () => (loaded = 'failed'),
    );
  }
  return loaded;
}
