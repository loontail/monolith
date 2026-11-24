// What a model says about its other files (W5-04): its buffers, materials and textures. A
// reference never becomes a request here: it is data inside the file, a path beside the
// model that the parent reads through the guard, or it is refused and listed (remote
// addresses, and everything the parent does not find).

import { isResourcePath } from '../../src/lib/viewers/protocol';
import { SIBLINGS_MAX } from './limits';
import { dataUri } from './images';
import type { Note, NoteKind } from './wire';

/** Names shown in the list, at most. */
const NOTES_MAX = 200;
const NAME_SHOWN = 160;

export type Reference =
  | { kind: 'data'; bytes: Uint8Array }
  /** Paths beside the model to try, in order. */
  | { kind: 'paths'; paths: string[] }
  | { kind: 'remote' }
  | { kind: 'bad' };

/** `a/./b/../c` as plain segments; leading `..` stay (the parent resolves them in its root). */
function normal(path: string): string {
  const out: string[] = [];
  for (const seg of path.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..' && out.length > 0 && out[out.length - 1] !== '..') out.pop();
    else out.push(seg);
  }
  return out.join('/');
}

export function baseName(path: string): string {
  return path.replaceAll('\\', '/').split('/').pop() ?? '';
}

/**
 * A reference as a model wrote it. `encoded`: a URI (glTF), so `%20` is a space; the other
 * formats write plain file names. An absolute path is the authoring machine's: only its file
 * name is tried, beside the model (ide §7.2). `folders` are further folders that name is
 * tried in.
 */
export function reference(raw: string, encoded: boolean, folders: readonly string[] = []): Reference {
  const ref = raw.trim();
  if (ref === '' || ref.length > 64 * 1024 * 1024) return { kind: 'bad' };
  if (/^data:/iu.test(ref)) {
    const bytes = dataUri(ref);
    return bytes ? { kind: 'data', bytes } : { kind: 'bad' };
  }
  if (ref.length > 1024) return { kind: 'bad' };
  const drive = /^[a-z]:[\\/]/iu.test(ref);
  if (!drive && (/^[a-z][a-z0-9+.-]*:/iu.test(ref) || ref.startsWith('//'))) return { kind: 'remote' };
  let path = ref;
  if (encoded) {
    try {
      path = decodeURIComponent(ref);
    } catch {
      return { kind: 'bad' };
    }
  }
  path = path.replaceAll('\\', '/');
  const absolute = drive || path.startsWith('/') || /^[a-z]:/iu.test(path);
  const name = baseName(path);
  const tries = absolute ? [name] : [normal(path)];
  for (const folder of folders) tries.push(folder === '' ? name : `${folder}/${name}`);
  const paths = [...new Set(tries)].filter(isResourcePath);
  return paths.length > 0 ? { kind: 'paths', paths } : { kind: 'bad' };
}

/** The files beside one model, read by the parent, and the list of what was not used. */
export class Siblings {
  readonly notes: Note[] = [];
  readonly #ask: (path: string) => Promise<ArrayBuffer | null>;
  readonly #read = new Map<string, Promise<ArrayBuffer | null>>();

  constructor(ask: (path: string) => Promise<ArrayBuffer | null>) {
    this.#ask = ask;
  }

  note(kind: NoteKind, name: string): void {
    // A path shows as its name's last part; control characters never reach the list.
    const clean = [...name].filter((c) => c >= ' ' && c !== '\u007f').join('');
    const shown = clean.length > NAME_SHOWN ? `…${clean.slice(-NAME_SHOWN)}` : clean;
    if (this.notes.length >= NOTES_MAX) return;
    if (this.notes.some((n) => n.kind === kind && n.name === shown)) return;
    this.notes.push({ kind, name: shown });
  }

  async #file(path: string): Promise<ArrayBuffer | null> {
    let p = this.#read.get(path);
    if (!p) {
      if (this.#read.size >= SIBLINGS_MAX) return null;
      p = this.#ask(path);
      this.#read.set(path, p);
    }
    return p;
  }

  /** The bytes a reference names, or null; what is not used is noted under `raw`. */
  async read(raw: string, encoded: boolean, folders: readonly string[] = []): Promise<Uint8Array | null> {
    const r = reference(raw, encoded, folders);
    const label = /^data:/iu.test(raw) ? 'data:' : raw;
    if (r.kind === 'data') return r.bytes;
    if (r.kind === 'remote') this.note('remote', label);
    else if (r.kind === 'bad') this.note('missing', label);
    else {
      for (const path of r.paths) {
        const data = await this.#file(path);
        if (data) return new Uint8Array(data);
      }
      this.note('missing', label);
    }
    return null;
  }
}
