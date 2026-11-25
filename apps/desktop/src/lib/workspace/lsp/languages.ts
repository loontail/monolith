// Which language server a file belongs to (W4-10): the catalog's language id (what the
// manager resolves, crates/monolith-lsp-manager/catalog) and the LSP `languageId` the server
// sees in `didOpen`. By the file's extension, or its whole
// name for a few well-known files; anything else has no server.

export interface ServedLanguage {
  /** The catalog's id: `rust`, `python`, `typescript`, `cpp`, … */
  readonly language: string;
  /** LSP's language identifier: `rust`, `typescriptreact`, `shellscript`, … */
  readonly languageId: string;
}

const S = (language: string, languageId = language): ServedLanguage => ({ language, languageId });

const BY_EXTENSION: Readonly<Record<string, ServedLanguage>> = {
  rs: S('rust'),
  py: S('python'),
  pyi: S('python'),
  ts: S('typescript'),
  mts: S('typescript'),
  cts: S('typescript'),
  tsx: S('typescript', 'typescriptreact'),
  js: S('javascript'),
  mjs: S('javascript'),
  cjs: S('javascript'),
  jsx: S('javascript', 'javascriptreact'),
  c: S('c'),
  h: S('c'),
  cc: S('cpp'),
  cpp: S('cpp'),
  cxx: S('cpp'),
  hh: S('cpp'),
  hpp: S('cpp'),
  hxx: S('cpp'),
  ipp: S('cpp'),
  html: S('html'),
  htm: S('html'),
  css: S('css'),
  scss: S('scss'),
  less: S('less'),
  json: S('json'),
  jsonc: S('jsonc'),
  yaml: S('yaml'),
  yml: S('yaml'),
  sh: S('shell', 'shellscript'),
  bash: S('shell', 'shellscript'),
  zsh: S('shell', 'shellscript'),
  lua: S('lua'),
  md: S('markdown'),
  markdown: S('markdown'),
  typ: S('typst'),
  zig: S('zig'),
  zon: S('zig'),
  tex: S('latex'),
  sty: S('latex'),
  cls: S('latex'),
  bib: S('bibtex'),
  java: S('java'),
  svelte: S('svelte'),
  go: S('go'),
};

const BY_NAME: Readonly<Record<string, ServedLanguage>> = {
  'tsconfig.json': S('jsonc'),
  'jsconfig.json': S('jsonc'),
  '.eslintrc.json': S('jsonc'),
  'go.mod': S('go', 'go.mod'),
  'go.work': S('go', 'go.work'),
};

/** The server language of a file, by its name; null when no catalog language serves it. */
export function servedLanguage(fileName: string): ServedLanguage | null {
  const name = (fileName.split(/[\\/]/u).pop() ?? fileName).toLowerCase();
  const byName = BY_NAME[name];
  if (byName) return byName;
  const dot = name.lastIndexOf('.');
  if (dot <= 0 && !name.startsWith('.')) return null;
  return BY_EXTENSION[name.slice(dot + 1)] ?? null;
}
