// DEV ONLY (tests): the shape of JSON values, the same reduction as the Rust side's
// (`crates/scrub-fixtures/src/shapes.rs`, which writes fixtures/claude/<version>/events/shapes.json):
// per path, how often it appears, its value types and, while they look like an enum, the words it
// holds. Paths: object keys joined with `.`, a list's items as `[]`; a key that is not a plain
// name is `*`. Words: strings of letters, `_` and `-` (no digits, so no ids), at most MAX_WORDS.

/** More distinct words than this and a field is not an enum. */
export const MAX_WORDS = 24;

export type TypeName = 'null' | 'bool' | 'number' | 'string' | 'list' | 'object';

export interface Field {
  count: number;
  types: Set<TypeName>;
  /** The words seen, or null for free text. */
  words: Set<string> | null;
}

export interface Shape {
  count: number;
  fields: Map<string, Field>;
}

/** The shapes.json form of one kind. */
export interface ShapeJson {
  count: number;
  fields: Record<string, { count: number; types: TypeName[]; values?: string[] }>;
  recordings?: string[];
}

export const typeName = (v: unknown): TypeName =>
  v === null || v === undefined
    ? 'null'
    : typeof v === 'boolean'
      ? 'bool'
      : typeof v === 'number'
        ? 'number'
        : typeof v === 'string'
          ? 'string'
          : Array.isArray(v)
            ? 'list'
            : 'object';

const ID_PREFIXES = ['toolu_', 'srvtoolu_', 'msg_', 'req_', 'call_'];

/** An object key as a path segment: itself when it is a plain name, else `*`. */
export function key(k: string): string {
  const plain = k.length > 0 && k.length <= 48 && /^[A-Za-z_$][A-Za-z0-9_$]*$/u.test(k);
  return plain && !ID_PREFIXES.some((p) => k.startsWith(p)) ? k : '*';
}

/** Whether a string is a word an enum may hold. */
export const isWord = (s: string): boolean => s.length <= 40 && /^[A-Za-z][A-Za-z_-]*$/u.test(s);

const join = (prefix: string, segment: string) => (prefix ? `${prefix}.${segment}` : segment);

export const emptyShape = (): Shape => ({ count: 0, fields: new Map() });

function note(fields: Map<string, Field>, path: string, v: unknown): void {
  let f = fields.get(path);
  if (!f) fields.set(path, (f = { count: 0, types: new Set(), words: new Set() }));
  f.count++;
  f.types.add(typeName(v));
  if (typeof v === 'string' && f.words) {
    if (isWord(v)) f.words.add(v);
    if (!isWord(v) || f.words.size > MAX_WORDS) f.words = null;
  }
}

function walk(v: unknown, prefix: string, fields: Map<string, Field>): void {
  if (Array.isArray(v)) {
    const path = `${prefix}[]`;
    for (const item of v) {
      note(fields, path, item);
      walk(item, path, fields);
    }
  } else if (v !== null && typeof v === 'object') {
    for (const [k, child] of Object.entries(v)) {
      // A field set to undefined is absent on the wire.
      if (child === undefined) continue;
      const path = join(prefix, key(k));
      note(fields, path, child);
      walk(child, path, fields);
    }
  }
}

/** Adds one value (an object: its fields are the paths). */
export function addTo(shape: Shape, v: unknown): void {
  shape.count++;
  walk(v, '', shape.fields);
}

/** A shape read back from shapes.json (a string field without `values` is free text). */
export function fromJson(j: ShapeJson): Shape {
  const fields = new Map<string, Field>();
  for (const [path, f] of Object.entries(j.fields))
    fields.set(path, {
      count: f.count,
      types: new Set(f.types),
      words: f.values ? new Set(f.values) : f.types.includes('string') ? null : new Set(),
    });
  return { count: j.count, fields };
}

/** The words of a field that holds strings, all of them words. */
export const enumWords = (f: Field): Set<string> | null => (f.words && f.words.size > 0 ? f.words : null);

/** The parent of a path (`a.b[]` → `a.b`, `a.b` → `a`, `a` → ''). */
export function parentPath(path: string): string {
  if (path.endsWith('[]')) return path.slice(0, -2);
  const dot = path.lastIndexOf('.');
  return dot < 0 ? '' : path.slice(0, dot);
}
