// Display names of the catalog's language ids (crates/dardanus-lsp-manager/catalog). Proper
// names, not translated; an id the table lacks shows as written.

const NAMES: Readonly<Record<string, string>> = {
  bibtex: 'BibTeX',
  c: 'C',
  cpp: 'C++',
  css: 'CSS',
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
  tailwindcss: 'Tailwind CSS',
  typescript: 'TypeScript',
  typst: 'Typst',
  yaml: 'YAML',
  zig: 'Zig',
};

export function languageName(id: string): string {
  return NAMES[id] ?? id;
}

/** "Rust", "C, C++", "HTML, CSS, SCSS and 3 more". */
export function languageList(ids: readonly string[], max = 4): string {
  const names = ids.map(languageName);
  if (names.length <= max) return names.join(', ');
  return `${names.slice(0, max - 1).join(', ')} +${names.length - max + 1}`;
}

/** Download and disk sizes: "18 MB", "523 KB". */
export function sizeLabel(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  const mb = bytes / (1024 * 1024);
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
}
