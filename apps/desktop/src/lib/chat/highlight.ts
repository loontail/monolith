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

/** highlight.js scopes folded into the few colours the theme defines. */
const TOKEN: Readonly<Record<string, string>> = {
  keyword: 'keyword',
  'selector-tag': 'keyword',
  doctag: 'keyword',
  built_in: 'builtin',
  type: 'type',
  class: 'type',
  literal: 'literal',
  number: 'number',
  string: 'string',
  char: 'string',
  regexp: 'string',
  'template-tag': 'string',
  'template-variable': 'variable',
  subst: 'variable',
  variable: 'variable',
  params: 'variable',
  attr: 'attr',
  attribute: 'attr',
  property: 'attr',
  'selector-attr': 'attr',
  'selector-class': 'attr',
  'selector-id': 'attr',
  title: 'title',
  'title.function': 'title',
  'title.class': 'type',
  function: 'title',
  section: 'title',
  tag: 'tag',
  name: 'tag',
  meta: 'meta',
  'meta keyword': 'meta',
  symbol: 'literal',
  bullet: 'meta',
  comment: 'comment',
  quote: 'comment',
  addition: 'addition',
  deletion: 'deletion',
  operator: 'operator',
  punctuation: 'punctuation',
};

function tokenOf(element: Element): string | null {
  const names = element.properties?.className;
  const list = Array.isArray(names) ? names.map(String) : typeof names === 'string' ? [names] : [];
  for (const name of list) {
    const scope = name.replace(/^hljs-/u, '').replace(/_$/u, '');
    const token = TOKEN[scope] ?? TOKEN[scope.split('.')[0] ?? ''];
    if (token) return token;
  }
  return null;
}

function flatten(nodes: readonly Node[], token: string | null, out: Run[]): void {
  for (const node of nodes) {
    if (node.type === 'text') {
      const last = out.at(-1);
      if (last && last.token === token) last.text += node.value;
      else out.push({ text: node.value, token });
    } else if (node.type === 'element') {
      flatten(node.children as Node[], tokenOf(node) ?? token, out);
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
  flatten(tree.children, null, out);
  return out;
}
