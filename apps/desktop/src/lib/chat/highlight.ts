// Syntax colours for code blocks in chat messages (docs/design/chat-structured.md 5).
// lowlight (MIT) runs highlight.js grammars (BSD-3-Clause) and returns a syntax tree,
// which is flattened here into runs of text with one token class each. The view renders
// them as <span> elements with text: no HTML string, no inline style, nothing evaluated
// (CSP script-src 'self'). This module is loaded lazily, on the first code block shown.

import { createLowlight } from 'lowlight';
import bash from 'highlight.js/lib/languages/bash';
import c from 'highlight.js/lib/languages/c';
import cpp from 'highlight.js/lib/languages/cpp';
import csharp from 'highlight.js/lib/languages/csharp';
import css from 'highlight.js/lib/languages/css';
import diff from 'highlight.js/lib/languages/diff';
import dockerfile from 'highlight.js/lib/languages/dockerfile';
import go from 'highlight.js/lib/languages/go';
import ini from 'highlight.js/lib/languages/ini';
import java from 'highlight.js/lib/languages/java';
import javascript from 'highlight.js/lib/languages/javascript';
import json from 'highlight.js/lib/languages/json';
import kotlin from 'highlight.js/lib/languages/kotlin';
import markdown from 'highlight.js/lib/languages/markdown';
import powershell from 'highlight.js/lib/languages/powershell';
import python from 'highlight.js/lib/languages/python';
import rust from 'highlight.js/lib/languages/rust';
import shell from 'highlight.js/lib/languages/shell';
import sql from 'highlight.js/lib/languages/sql';
import typescript from 'highlight.js/lib/languages/typescript';
import xml from 'highlight.js/lib/languages/xml';
import yaml from 'highlight.js/lib/languages/yaml';

const lowlight = createLowlight({
  bash,
  c,
  cpp,
  csharp,
  css,
  diff,
  dockerfile,
  go,
  ini,
  java,
  javascript,
  json,
  kotlin,
  markdown,
  powershell,
  python,
  rust,
  shell,
  sql,
  typescript,
  xml,
  yaml,
});
lowlight.registerAlias({
  xml: ['svelte', 'vue', 'html', 'svg'],
  json: ['jsonc', 'json5'],
  ini: ['toml'],
  bash: ['sh', 'zsh'],
  shell: ['console', 'shellsession'],
  powershell: ['ps', 'ps1', 'pwsh'],
  typescript: ['tsx', 'mts', 'cts'],
  javascript: ['jsx', 'mjs', 'cjs'],
});

type Root = ReturnType<typeof lowlight.highlight>;
type Node = Root['children'][number];
type Element = Extract<Node, { type: 'element' }>;

/** Larger blocks stay plain: colouring them would cost more than it gives. */
export const MAX_HIGHLIGHT = 60_000;

/** One run of text with the token class it belongs to (null: plain). */
export interface Run {
  text: string;
  token: string | null;
}

/**
 * highlight.js scopes folded into the few classes the theme colours: keywords (with primitive
 * types, `this` and tag names), strings, numbers, comments. `null` is a scope that is plain
 * text whatever it stands in: names of functions, types and fields, `${…}` inside a string,
 * attribute names inside a tag. A scope that is not listed takes what surrounds it.
 */
const TOKEN: Readonly<Record<string, string | null>> = {
  keyword: 'keyword',
  'selector-tag': 'keyword',
  type: 'keyword',
  'variable.language': 'keyword',
  name: 'keyword',
  string: 'string',
  char: 'string',
  'char.escape': 'string',
  regexp: 'string',
  'template-tag': 'string',
  number: 'number',
  literal: 'number',
  symbol: 'number',
  comment: 'comment',
  quote: 'comment',
  section: 'heading',
  addition: 'addition',
  deletion: 'deletion',
  subst: null,
  variable: null,
  'template-variable': null,
  params: null,
  attr: null,
  attribute: null,
  property: null,
  'selector-attr': null,
  'selector-class': null,
  'selector-id': null,
  'selector-pseudo': null,
  title: null,
  class: null,
  function: null,
  built_in: null,
  meta: null,
  operator: null,
  punctuation: null,
};

/** Primitive types that a grammar calls built-in names: they are keywords here, as in the others. */
const PRIMITIVES: Readonly<Record<string, ReadonlySet<string>>> = {
  typescript: new Set(
    'any bigint boolean never null number object string symbol undefined unknown void'.split(' '),
  ),
  csharp: new Set(
    'bool byte char decimal double dynamic float int long nint nuint object sbyte short string uint ulong ushort void'.split(
      ' ',
    ),
  ),
  kotlin: new Set('Any Boolean Byte Char Double Float Int Long Nothing Short String Unit'.split(' ')),
};

/** The fences' short names of those languages. */
const PRIMITIVES_OF: Readonly<Record<string, string>> = {
  ts: 'typescript',
  tsx: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  cs: 'csharp',
  'c#': 'csharp',
  kt: 'kotlin',
  kts: 'kotlin',
};

/** The text of an element (a scope's own words). */
function textOf(element: Element): string {
  return element.children
    .map((child) => (child.type === 'text' ? child.value : child.type === 'element' ? textOf(child) : ''))
    .join('');
}

/**
 * The class of an element; undefined when its scope says nothing. lowlight writes a scope such
 * as `title.class` as two classes (`hljs-title`, `class_`), so the joined scope is asked first.
 */
function tokenOf(element: Element, language: string): string | null | undefined {
  const names = element.properties?.className;
  const list = Array.isArray(names) ? names.map(String) : typeof names === 'string' ? [names] : [];
  const scopes = list.map((name) => name.replace(/^hljs-/u, '').replace(/_$/u, ''));
  if (scopes[0] === 'built_in' && PRIMITIVES[language]?.has(textOf(element))) return 'keyword';
  for (const scope of [scopes.join('.'), ...scopes]) if (scope in TOKEN) return TOKEN[scope];
  return undefined;
}

function flatten(nodes: readonly Node[], token: string | null, language: string, out: Run[]): void {
  for (const node of nodes) {
    if (node.type === 'text') {
      const last = out.at(-1);
      if (last && last.token === token) last.text += node.value;
      else out.push({ text: node.value, token });
    } else if (node.type === 'element') {
      const own = tokenOf(node, language);
      // JSON's `true` and `null` are keywords inside a literal: literals keep their colour.
      const literal = token === 'number' && own === 'keyword';
      flatten(node.children as Node[], own === undefined || literal ? token : own, language, out);
    }
  }
}

/** Whether a fence's language has a grammar here. */
export function knownLanguage(lang: string | null): boolean {
  return !!lang && lowlight.registered(lang.toLowerCase());
}

/** The runs of `code` in `lang`, or null when it stays plain (unknown, too large, failed). */
export function highlight(lang: string | null, code: string): Run[] | null {
  if (!lang || code.length > MAX_HIGHLIGHT || !knownLanguage(lang)) return null;
  let tree: Root;
  try {
    tree = lowlight.highlight(lang.toLowerCase(), code);
  } catch {
    return null;
  }
  const out: Run[] = [];
  const name = lang.toLowerCase();
  flatten(tree.children, null, PRIMITIVES_OF[name] ?? name, out);
  return out;
}
