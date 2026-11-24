// The JSON viewer's model (W3-06b; ide-program §2.2: a tree, parsed in a worker, up to
// 50 MB). JSONC loses its comments and trailing commas before parsing; the parsed value
// stays in the worker and the view asks for one node's children at a time, a page at a
// time, so a large file never crosses into the page as a whole.

export const MAX_JSON_BYTES = 50 * 1024 * 1024;
/** Children per request. */
export const CHILD_PAGE = 200;
/** Characters of a value's preview. */
export const PREVIEW_CHARS = 120;

export type JsonType = 'object' | 'array' | 'string' | 'number' | 'boolean' | 'null';

export interface JsonNode {
  /** The key in its parent ("" for the root; an index as text in an array). */
  key: string;
  type: JsonType;
  /** A short text of the value (a string in quotes, a number, `{…}`). */
  preview: string;
  /** Children of an object or array, else 0. */
  size: number;
}

export type JsonPath = readonly (string | number)[];

export function typeOf(value: unknown): JsonType {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  switch (typeof value) {
    case 'object':
      return 'object';
    case 'string':
      return 'string';
    case 'number':
      return 'number';
    case 'boolean':
      return 'boolean';
    default:
      return 'null';
  }
}

function cut(text: string): string {
  return text.length > PREVIEW_CHARS ? `${text.slice(0, PREVIEW_CHARS)}…` : text;
}

export function summarize(key: string, value: unknown): JsonNode {
  const type = typeOf(value);
  switch (type) {
    case 'object': {
      const size = Object.keys(value as object).length;
      return { key, type, size, preview: size === 0 ? '{}' : '{…}' };
    }
    case 'array': {
      const size = (value as unknown[]).length;
      return { key, type, size, preview: size === 0 ? '[]' : '[…]' };
    }
    case 'string':
      return { key, type, size: 0, preview: cut(JSON.stringify(value)) };
    default:
      return { key, type, size: 0, preview: String(value) };
  }
}

/** The value at `path`, or undefined. */
export function at(root: unknown, path: JsonPath): unknown {
  let node: unknown = root;
  for (const step of path) {
    if (node === null || typeof node !== 'object') return undefined;
    node = Array.isArray(node)
      ? typeof step === 'number'
        ? node[step]
        : undefined
      : Object.hasOwn(node, String(step))
        ? (node as Record<string, unknown>)[String(step)]
        : undefined;
  }
  return node;
}

export interface ChildPage {
  items: (JsonNode & { step: string | number })[];
  total: number;
}

/** Children `start` … `start + count` of the node at `path`. */
export function childrenOf(root: unknown, path: JsonPath, start = 0, count = CHILD_PAGE): ChildPage {
  const node = at(root, path);
  if (Array.isArray(node)) {
    const items = node
      .slice(start, start + count)
      .map((v, i) => ({ ...summarize(String(start + i), v), step: start + i }));
    return { items, total: node.length };
  }
  if (node !== null && typeof node === 'object') {
    const keys = Object.keys(node);
    const items = keys
      .slice(start, start + count)
      .map((k) => ({ ...summarize(k, (node as Record<string, unknown>)[k]), step: k }));
    return { items, total: keys.length };
  }
  return { items: [], total: 0 };
}

/**
 * JSONC as JSON: `//` and `/* *\/` comments and trailing commas out, strings untouched.
 * Removed text becomes spaces (line breaks stay), so error positions still match the file.
 */
export function stripJsonc(text: string): string {
  let out = '';
  let i = 0;
  const n = text.length;
  while (i < n) {
    const c = text[i] as string;
    if (c === '"') {
      let j = i + 1;
      while (j < n && text[j] !== '"') j += text[j] === '\\' ? 2 : 1;
      out += text.slice(i, j + 1);
      i = j + 1;
    } else if (c === '/' && text[i + 1] === '/') {
      let j = i;
      while (j < n && text[j] !== '\n') j++;
      out += ' '.repeat(j - i);
      i = j;
    } else if (c === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      const j = end < 0 ? n : end + 2;
      out += text.slice(i, j).replace(/[^\n]/gu, ' ');
      i = j;
    } else if (c === ',') {
      let j = i + 1;
      while (j < n && /\s/u.test(text[j] as string)) j++;
      out += text[j] === '}' || text[j] === ']' ? ' ' : ',';
      i++;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

export type ParseResult =
  { ok: true; root: JsonNode } | { ok: false; message: string; line: number | null; column: number | null };

/** Line and column (1-based) of a character offset. */
export function lineColumn(text: string, offset: number): { line: number; column: number } {
  let line = 1;
  let last = -1;
  for (let i = 0; i < offset && i < text.length; i++)
    if (text.charCodeAt(i) === 10) {
      line++;
      last = i;
    }
  return { line, column: offset - last };
}

/**
 * Where a JSON text stops being valid (a character offset), found by a small validating
 * scanner: the engine's own message no longer names a position. Null when it is valid.
 */
export function errorOffset(text: string): number | null {
  let i = 0;
  const n = text.length;
  const ws = () => {
    while (i < n && ' \t\n\r'.includes(text[i] as string)) i++;
  };
  class Stop extends Error {}
  const fail = (): never => {
    throw new Stop();
  };
  const literal = (word: string) => {
    if (text.startsWith(word, i)) i += word.length;
    else fail();
  };
  const string = () => {
    i++;
    while (i < n && text[i] !== '"') {
      if (text.charCodeAt(i) < 0x20) fail();
      if (text[i] === '\\') {
        i++;
        if (text[i] === 'u') {
          if (!/^[0-9a-fA-F]{4}$/u.test(text.slice(i + 1, i + 5))) fail();
          i += 4;
        } else if (!'"\\/bfnrt'.includes(text[i] ?? 'x')) fail();
      }
      i++;
    }
    if (i >= n) fail();
    i++;
  };
  const number = () => {
    const m = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/u.exec(text.slice(i, i + 400));
    if (!m) fail();
    i += m?.[0].length ?? 0;
  };
  const value = (depth: number): void => {
    if (depth > 5000) fail();
    ws();
    const c = text[i];
    if (c === '{') {
      i++;
      ws();
      if (text[i] === '}') {
        i++;
        return;
      }
      for (;;) {
        ws();
        if (text[i] !== '"') fail();
        string();
        ws();
        if (text[i] !== ':') fail();
        i++;
        value(depth + 1);
        ws();
        if (text[i] === ',') i++;
        else if (text[i] === '}') {
          i++;
          return;
        } else fail();
      }
    } else if (c === '[') {
      i++;
      ws();
      if (text[i] === ']') {
        i++;
        return;
      }
      for (;;) {
        value(depth + 1);
        ws();
        if (text[i] === ',') i++;
        else if (text[i] === ']') {
          i++;
          return;
        } else fail();
      }
    } else if (c === '"') string();
    else if (c === 't') literal('true');
    else if (c === 'f') literal('false');
    else if (c === 'n') literal('null');
    else number();
  };
  try {
    value(0);
    ws();
    return i < n ? i : null;
  } catch (e) {
    if (e instanceof Stop) return i;
    return i;
  }
}

/** Parses `text` (JSONC when `jsonc`); an error names its line and column. */
export function parseJson(text: string, jsonc: boolean): { value: unknown; result: ParseResult } {
  const source = jsonc ? stripJsonc(text) : text;
  try {
    const value: unknown = JSON.parse(source.charCodeAt(0) === 0xfeff ? source.slice(1) : source);
    return { value, result: { ok: true, root: summarize('', value) } };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    const body = source.charCodeAt(0) === 0xfeff ? source.slice(1) : source;
    const at = errorOffset(body);
    if (at === null) return { value: undefined, result: { ok: false, message, line: null, column: null } };
    const { line, column } = lineColumn(body, at);
    return { value: undefined, result: { ok: false, message, line, column } };
  }
}

/** The worker's messages. */
export type JsonRequest =
  | { id: number; op: 'parse'; text: string; jsonc: boolean }
  | { id: number; op: 'children'; path: JsonPath; start: number; count: number };

export type JsonResponse =
  { id: number; op: 'parse'; result: ParseResult } | { id: number; op: 'children'; page: ChildPage };
