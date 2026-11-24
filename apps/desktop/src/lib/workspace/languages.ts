// The highlighter's language for a file name (W3-06b: Read excerpts in the chat), the same
// table the read-only file view uses. The highlighter itself loads lazily ($lib/chat/highlight).

const LANGS: Readonly<Record<string, string>> = {
  rs: 'rust',
  ts: 'typescript',
  tsx: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  js: 'javascript',
  jsx: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  py: 'python',
  pyi: 'python',
  go: 'go',
  java: 'java',
  kt: 'kotlin',
  kts: 'kotlin',
  c: 'c',
  h: 'c',
  cc: 'cpp',
  cpp: 'cpp',
  hpp: 'cpp',
  cs: 'csharp',
  css: 'css',
  scss: 'css',
  md: 'markdown',
  json: 'json',
  jsonc: 'json',
  yaml: 'yaml',
  yml: 'yaml',
  toml: 'ini',
  ini: 'ini',
  sh: 'bash',
  bash: 'bash',
  zsh: 'bash',
  ps1: 'powershell',
  psm1: 'powershell',
  sql: 'sql',
  html: 'xml',
  htm: 'xml',
  xml: 'xml',
  svelte: 'xml',
  vue: 'xml',
  svg: 'xml',
  diff: 'diff',
  patch: 'diff',
};

/** The language name for `name`, or null for plain text. */
export function languageFor(name: string): string | null {
  const base = (name.split(/[\\/]/u).pop() ?? '').toLowerCase();
  if (base === 'dockerfile') return 'dockerfile';
  const dot = base.lastIndexOf('.');
  return dot > 0 ? (LANGS[base.slice(dot + 1)] ?? null) : null;
}
