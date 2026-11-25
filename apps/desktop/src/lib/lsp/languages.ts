// Display names of the catalog's language ids (crates/monolith-lsp-manager/catalog). Proper
// names, not translated; an id the table lacks shows as written.

export const LANGUAGE_NAMES: Readonly<Record<string, string>> = {
  bibtex: 'BibTeX',
  c: 'C',
  cpp: 'C++',
  css: 'CSS',
  go: 'Go',
  html: 'HTML',
  java: 'Java',
  javascript: 'JavaScript',
  json: 'JSON',
  jsonc: 'JSON with comments',
  latex: 'LaTeX',
  less: 'Less',
  lua: 'Lua',
  markdown: 'Markdown',
  python: 'Python',
  rust: 'Rust',
  scss: 'SCSS',
  shell: 'Shell',
  svelte: 'Svelte',
  typescript: 'TypeScript',
  typst: 'Typst',
  yaml: 'YAML',
  zig: 'Zig',
};

export function languageName(id: string): string {
  return LANGUAGE_NAMES[id] ?? id;
}

/** Download and disk sizes: "18 MB", "523 KB". */
export function sizeLabel(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${megabytes(bytes)} MB`;
}

/** "4.2", "18". */
export function megabytes(bytes: number): string {
  const mb = bytes / (1024 * 1024);
  return mb < 10 ? mb.toFixed(1) : String(Math.round(mb));
}
