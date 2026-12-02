// Syntax colours for code blocks in chat messages.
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

/**
 * One run of text with the token class it belongs to: a role of code (lib/palette.ts `SYNTAX_ROLES`),
 * `addition` or `deletion` of a diff; null: plain.
 */
export interface Run {
  text: string;
  token: string | null;
}

/**
 * highlight.js scopes as the roles of code, the ones the editor's style hands out
 * (workspace/editor/theme.ts `appHighlight`). `null` is a scope that is plain text whatever it stands
 * in: `${…}` inside a string, a selector's id, the whole of a function's head. A scope that is not
 * listed takes what surrounds it. Some are decided by more than the scope: a keyword of control flow
 * (`CONTROL`), a built-in name (`builtIn`), a name inside a tag or a list of parameters (`attr`), a
 * function called through a field (a method).
 */
const TOKEN: Readonly<Record<string, string | null>> = {
  keyword: 'keyword',
  'variable.language': 'keyword',
  type: 'type',
  'title.class': 'type',
  'title.class.inherited': 'type',
  class: 'type',
  'selector-class': 'type',
  title: 'function',
  'title.function': 'function',
  'title.function.invoke': 'function',
  'template-tag': 'function',
  string: 'string',
  char: 'string',
  'char.escape': 'escape',
  regexp: 'regex',
  number: 'number',
  literal: 'constant',
  symbol: 'constant',
  'variable.constant': 'constant',
  'selector-pseudo': 'constant',
  variable: 'variable',
  'template-variable': 'variable',
  params: 'parameter',
  property: 'property',
  attribute: 'property',
  operator: 'operator',
  punctuation: 'punctuation',
  bullet: 'punctuation',
  tag: 'punctuation',
  name: 'tag',
  'selector-tag': 'tag',
  attr: 'attribute',
  'selector-attr': 'attribute',
  meta: 'attribute',
  comment: 'comment',
  quote: 'comment',
  section: 'heading',
  link: 'link',
  addition: 'addition',
  deletion: 'deletion',
  subst: null,
  'selector-id': null,
  function: null,
};

/** The keywords of control flow, which a grammar calls keywords as any other. */
const CONTROL: ReadonlySet<string> = new Set(
  'if else elif elsif for foreach while do switch case default break continue return throw raise try catch except finally match loop yield await goto when unless until then fi done esac defer fallthrough'.split(
    ' ',
  ),
);

/** Names of types that a grammar calls built-in names, as any other built-in name. */
const TYPES: Readonly<Record<string, ReadonlySet<string>>> = {
  typescript: new Set(
    'any bigint boolean never null number object string symbol undefined unknown void'.split(' '),
  ),
  csharp: new Set(
    'bool byte char decimal double dynamic float int long nint nuint object sbyte short string uint ulong ushort void'.split(
      ' ',
    ),
  ),
  kotlin: new Set('Any Boolean Byte Char Double Float Int Long Nothing Short String Unit'.split(' ')),
  python: new Set(
    'bool bytearray bytes complex dict float frozenset int list object set str tuple'.split(' '),
  ),
};

/** The fences' short names of those languages. */
const LANGUAGE_OF: Readonly<Record<string, string>> = {
  ts: 'typescript',
  tsx: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  cs: 'csharp',
  'c#': 'csharp',
  kt: 'kotlin',
  kts: 'kotlin',
  py: 'python',
};

/** The text of an element (a scope's own words). */
function textOf(element: Element): string {
  return element.children
    .map((child) => (child.type === 'text' ? child.value : child.type === 'element' ? textOf(child) : ''))
    .join('');
}

/** The scopes of an element: lowlight writes `title.class.inherited` as `hljs-title class_ inherited__`. */
function scopesOf(element: Element): string[] {
  const names = element.properties?.className;
  const list = Array.isArray(names) ? names.map(String) : typeof names === 'string' ? [names] : [];
  return list.map((name) => name.replace(/^hljs-/u, '').replace(/_+$/u, ''));
}

/**
 * A built-in name: a type where the language says so or where it is capitalised (`Number`, `Vec`),
 * else a function (`len`, `print`, `echo`).
 */
function builtIn(text: string, language: string): string {
  if (TYPES[language]?.has(text) || /^\p{Lu}/u.test(text)) return 'type';
  return 'function';
}

/** Where an element stands: inside a tag, or a list of parameters. */
interface Within {
  readonly tag: boolean;
  readonly params: boolean;
}

/** The role of an element; undefined when its scope says nothing. The joined scope is asked first. */
function tokenOf(element: Element, language: string, within: Within): string | null | undefined {
  const scopes = scopesOf(element);
  const text = textOf(element);
  if (scopes[0] === 'built_in') return builtIn(text, language);
  if (scopes[0] === 'keyword' && CONTROL.has(text)) return 'control';
  // A name in a tag is its attribute's, in a list of parameters a parameter's, anywhere else a key.
  if (scopes[0] === 'attr') return within.tag ? 'attribute' : within.params ? 'parameter' : 'property';
  for (const scope of [scopes.join('.'), ...scopes]) if (scope in TOKEN) return TOKEN[scope];
  return undefined;
}

/** Characters that are not part of a name: in a run of parameters they are punctuation. */
const NOT_NAME = /([^\p{L}\p{N}_$\s]+)/u;

/** Adds a run, joined to the last one where it has the same role. */
function push(out: Run[], text: string, token: string | null): void {
  if (!text) return;
  const last = out.at(-1);
  if (last && last.token === token) last.text += text;
  else out.push({ text, token });
}

function flatten(
  nodes: readonly Node[],
  token: string | null,
  language: string,
  within: Within,
  out: Run[],
): void {
  for (const node of nodes) {
    if (node.type === 'text') {
      // A list of parameters: its names are parameters, its commas and colons punctuation.
      if (token === 'parameter')
        node.value.split(NOT_NAME).forEach((part, i) => push(out, part, i % 2 ? 'punctuation' : token));
      else push(out, node.value, token);
    } else if (node.type === 'element') {
      let own = tokenOf(node, language, within);
      // JSON's `true` and `null` are keywords inside a literal: literals keep their colour.
      if (token === 'constant' && own === 'keyword') own = undefined;
      // A function called through a field is a method.
      if (own === 'function' && out.at(-1)?.text.endsWith('.')) own = 'method';
      const scope = scopesOf(node)[0];
      const inner = {
        tag: within.tag || scope === 'tag',
        params: within.params || scope === 'params',
      };
      flatten(node.children as Node[], own === undefined ? token : own, language, inner, out);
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
  flatten(tree.children, null, LANGUAGE_OF[name] ?? name, { tag: false, params: false }, out);
  return out;
}
