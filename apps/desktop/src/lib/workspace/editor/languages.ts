// The editor's language, the grammar that colours a text: from the file name (extension or whole
// name, as `@codemirror/language-data` lists them), then the shebang. Each language loads lazily, in
// its own chunk. Files with no match open as plain text with indentation.

import { LanguageDescription, LanguageSupport } from '@codemirror/language';
import { languages } from '@codemirror/language-data';
import { rustPrimitives } from './theme';

/** Interpreters named by `#!` lines, by the language-data name they map to. */
const SHEBANG: Readonly<Record<string, string>> = {
  python: 'Python',
  python2: 'Python',
  python3: 'Python',
  node: 'JavaScript',
  nodejs: 'JavaScript',
  deno: 'TypeScript',
  bun: 'TypeScript',
  sh: 'Shell',
  bash: 'Shell',
  zsh: 'Shell',
  dash: 'Shell',
  ksh: 'Shell',
  ruby: 'Ruby',
  perl: 'Perl',
  pwsh: 'PowerShell',
  powershell: 'PowerShell',
  lua: 'Lua',
  php: 'PHP',
  tclsh: 'Tcl',
  Rscript: 'R',
};

/** Names language-data does not list, mapped onto one it does. */
const EXTRA: Readonly<Record<string, string>> = {
  'cargo.lock': 'TOML',
  '.gitignore': 'Properties files',
  '.gitattributes': 'Properties files',
  '.editorconfig': 'Properties files',
  '.npmrc': 'Properties files',
  '.env': 'Properties files',
  'pnpm-lock.yaml': 'YAML',
  jsonc: 'JSON',
  mts: 'TypeScript',
  cts: 'TypeScript',
  mjs: 'JavaScript',
  cjs: 'JavaScript',
  ps1: 'PowerShell',
  psm1: 'PowerShell',
  psd1: 'PowerShell',
  pyi: 'Python',
  zsh: 'Shell',
};

/**
 * Languages language-data has no grammar of, coloured by one that is close: the language the file is
 * in, and the grammar that stands in for it. Svelte's `<script lang="ts">` is TypeScript in HTML's;
 * its `{#each}` blocks are nothing to it.
 */
const STAND_INS: Readonly<Record<string, { language: string; grammar: string }>> = {
  svelte: { language: 'Svelte', grammar: 'HTML' },
};

const extensionOf = (lower: string): string => lower.slice(lower.lastIndexOf('.') + 1);

/** The language a file is in where another one's grammar colours it ("Svelte"); null: its own does. */
export function standInOf(fileName: string): string | null {
  const lower = (fileName.split('/').pop() ?? fileName).toLowerCase();
  if (EXTRA[lower]) return null;
  return STAND_INS[extensionOf(lower)]?.language ?? null;
}

function byName(name: string): LanguageDescription | null {
  const lower = name.toLowerCase();
  return languages.find((l) => l.name.toLowerCase() === lower || l.alias.includes(lower)) ?? null;
}

/** The interpreter of a `#!` first line (`#!/usr/bin/env -S python3 -u` gives python3). */
export function shebangOf(firstLine: string): string | null {
  const m = /^#!\s*(\S+)(.*)$/u.exec(firstLine);
  if (!m) return null;
  const program = (m[1] ?? '').split('/').pop() ?? '';
  if (program !== 'env') return program.replace(/\.exe$/iu, '') || null;
  const words = (m[2] ?? '')
    .trim()
    .split(/\s+/u)
    .filter((w) => w && !w.startsWith('-'));
  return words[0] ?? null;
}

/** The language for a file name and its first line, or null (plain text). */
export function languageFor(fileName: string, firstLine = ''): LanguageDescription | null {
  const name = fileName.split('/').pop() ?? fileName;
  const lower = name.toLowerCase();
  const extension = extensionOf(lower);
  const extra = EXTRA[lower] ?? EXTRA[extension] ?? STAND_INS[extension]?.grammar;
  if (extra) return byName(extra);
  const matched =
    LanguageDescription.matchFilename(languages, name) ??
    (lower.includes('.') ? LanguageDescription.matchFilename(languages, lower) : null);
  if (matched) return matched;
  const interpreter = shebangOf(firstLine);
  const mapped = interpreter ? (SHEBANG[interpreter] ?? SHEBANG[interpreter.replace(/[\d.]+$/u, '')]) : null;
  return mapped ? byName(mapped) : null;
}

const supports = new WeakMap<LanguageSupport, LanguageSupport>();

/** Rust's support with its primitive types coloured as keywords (`rustPrimitives`). */
function withPrimitives(support: LanguageSupport): LanguageSupport {
  let own = supports.get(support);
  if (!own) {
    own = new LanguageSupport(support.language, [support.support, rustPrimitives]);
    supports.set(support, own);
  }
  return own;
}

/** Loads a language (its chunk), or null when it fails to load. */
export async function loadLanguage(desc: LanguageDescription): Promise<LanguageSupport | null> {
  try {
    const support = desc.support ?? (await desc.load());
    return desc.name === 'Rust' ? withPrimitives(support) : support;
  } catch {
    return null;
  }
}

/** A language by the name `languageNames` lists it under. */
export const languageNamed = (name: string): LanguageDescription | null =>
  languages.find((l) => l.name === name) ?? null;

/** Every language the editor colours, by name. */
export const languageNames = (): string[] =>
  languages.map((l) => l.name).sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' }));
