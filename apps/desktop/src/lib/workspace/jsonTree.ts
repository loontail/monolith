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

// --- Expand all, filter (the viewer's bar) ---------------------------------------------------

/** Nodes Expand all lists at most; the rest stays folded. */
export const EXPAND_CAP = 5000;
/** Matches a filter lists at most. */
export const FILTER_CAP = 500;

/** The children shown under each open node, by `pathId`; every listed container is open. */
export interface TreeView {
  kids: Record<string, ChildPage>;
  /** Matching nodes (a filter), or listed nodes (Expand all). */
  count: number;
  /** The cap was reached: not everything is listed. */
  cut: boolean;
}

/** A node's id in the view: its path as JSON. */
export const pathId = (path: JsonPath): string => JSON.stringify(path);

function entries(node: unknown): [step: string | number, value: unknown][] {
  if (Array.isArray(node)) return node.map((v, i) => [i, v]);
  if (node !== null && typeof node === 'object') return Object.entries(node);
  return [];
}

/** Every container's first page of children, breadth first, until `cap` nodes are listed. */
export function expandAll(root: unknown, cap = EXPAND_CAP): TreeView {
  const kids: Record<string, ChildPage> = {};
  const queue: JsonPath[] = [[]];
  let count = 0;
  let cut = false;
  for (let i = 0; i < queue.length; i++) {
    const path = queue[i] as JsonPath;
    const page = childrenOf(root, path);
    if (count + page.items.length > cap) {
      cut = true;
      break;
    }
    kids[pathId(path)] = page;
    count += page.items.length;
    for (const item of page.items) if (item.size > 0) queue.push([...path, item.step]);
  }
  return { kids, count, cut };
}

/**
 * The nodes whose key or value holds `query` (any case), with the nodes on the way to them: at
 * most `cap` matches, in the order of the file. Nothing is evaluated; values are matched as the
 * tree shows them.
 */
export function filterTree(root: unknown, query: string, cap = FILTER_CAP): TreeView {
  const needle = query.trim().toLowerCase();
  const kids: Record<string, ChildPage> = {};
  if (!needle) return { kids, count: 0, cut: false };
  const add = (path: JsonPath, step: string | number, value: unknown) => {
    const id = pathId(path);
    const page = (kids[id] ??= { items: [], total: 0 });
    if (page.items.some((x) => x.step === step)) return;
    page.items.push({ ...summarize(String(step), value), step });
    page.total = page.items.length;
  };
  /** Lists `path` and the nodes above it. */
  const reach = (path: JsonPath) => {
    let node: unknown = root;
    for (let i = 0; i < path.length; i++) {
      const step = path[i] as string | number;
      node = at(node, [step]);
      add(path.slice(0, i), step, node);
    }
  };
  const stack: { path: JsonPath; value: unknown }[] = [{ path: [], value: root }];
  let count = 0;
  while (stack.length > 0) {
    const { path, value } = stack.pop() as { path: JsonPath; value: unknown };
    const children = entries(value);
    // Last first, so the file's order comes off the stack.
    for (let i = children.length - 1; i >= 0; i--) {
      const [step, child] = children[i] as [string | number, unknown];
      stack.push({ path: [...path, step], value: child });
    }
    if (path.length === 0) continue;
    const key = String(path[path.length - 1]);
    const shown =
      typeOf(value) === 'object' || typeOf(value) === 'array' ? '' : summarize(key, value).preview;
    if (!key.toLowerCase().includes(needle) && !shown.toLowerCase().includes(needle)) continue;
    if (count === cap) return { kids, count, cut: true };
    count++;
    reach(path);
  }
  return { kids, count, cut: false };
}

/** The worker's messages. */
export type JsonRequest =
  | { id: number; op: 'parse'; text: string; jsonc: boolean }
  | { id: number; op: 'children'; path: JsonPath; start: number; count: number }
  | { id: number; op: 'expandAll' }
  | { id: number; op: 'filter'; query: string };

export type JsonResponse =
  | { id: number; op: 'parse'; result: ParseResult }
  | { id: number; op: 'children'; page: ChildPage }
  | { id: number; op: 'tree'; view: TreeView };
