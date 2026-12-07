// DEV ONLY. The languages of Settings, Editor and terminal in the dev mocks: the languages of the real
// catalog (crates/monolith-lsp-manager/catalog/servers.toml) with a store in memory and installs that
// advance on a timer (the simulated network). Nothing here fetches. Paths use placeholders. With
// `ref` there are the languages the picture lists, Rust, TypeScript and Svelte have their servers,
// and a host in memory runs them: it answers `initialize` (never with `lang-starting`), reports
// problems (`lang-problems`: the ones drawn in session.rs), finds references to the word at the
// caret in the files opened on it, and hovers and completes the items those files declare as
// rust-analyzer does (its replies' shape). `lang-local` puts the servers' programs into the project's
// folder, so they wait for the user's Review.

import type { LspLanguage, LspOverview, LspPort, LspProgress } from '$lib/lsp/port';
import { useLspPort } from '$lib/lsp/port';
import type { Result } from '$lib/runtime/types';
import { useHostPort, type LaunchPreview, type LspFolder, type LspHostPort } from '$lib/workspace/lsp/port';
import { fail, later, ok, type MockArea } from './registry';
import type { MockWorld } from './world';

const HOME = 'C:\\Users\\<user>\\AppData\\Local\\Monolith\\lsp';
const TOOLCHAIN = 'C:\\Users\\<user>\\.rustup\\toolchains\\stable-x86_64-pc-windows-msvc\\bin';

interface Server {
  id: string;
  name: string;
  languages: readonly string[];
  version: string;
  licence: string;
  source: string;
  size: number;
  offList?: readonly string[];
  node?: boolean;
  needs?: LspLanguage['needs'];
  command?: string;
}

const GITHUB = (repository: string) => `GitHub releases of ${repository}`;
const NPM = (packages: string) => `the npm registry (${packages})`;

const SERVERS: readonly Server[] = [
  {
    id: 'rust-analyzer',
    name: 'rust-analyzer',
    languages: ['rust'],
    version: '2026-11-23',
    licence: 'MIT OR Apache-2.0',
    source: GITHUB('rust-lang/rust-analyzer'),
    size: 18147240,
  },
  {
    id: 'typescript-language-server',
    name: 'TypeScript Language Server',
    languages: ['typescript', 'javascript'],
    version: '6.1.0',
    licence: 'Apache-2.0',
    source: NPM('typescript-language-server, typescript'),
    size: 5038913,
    node: true,
  },
  {
    id: 'svelte-language-server',
    name: 'Svelte Language Server',
    languages: ['svelte'],
    version: '0.18.6',
    licence: 'MIT',
    source: NPM('svelte-language-server and its dependencies'),
    size: 10011292,
    node: true,
  },
  {
    id: 'basedpyright',
    name: 'basedpyright',
    languages: ['python'],
    version: '1.40.2',
    licence: 'MIT',
    source: NPM('basedpyright'),
    size: 6210925,
    node: true,
  },
  {
    id: 'gopls',
    name: 'gopls',
    languages: ['go'],
    version: '0.24.0',
    licence: 'BSD-3-Clause',
    source: 'the Go module proxy (golang.org/x/tools/gopls)',
    size: 0,
    command: 'go install golang.org/x/tools/gopls@v0.24.0',
  },
  {
    id: 'clangd',
    name: 'clangd',
    languages: ['c', 'cpp'],
    version: '23.1.0',
    licence: 'Apache-2.0 WITH LLVM-exception',
    source: GITHUB('clangd/clangd'),
    size: 29690805,
  },
  {
    id: 'vscode-langservers-extracted',
    name: 'HTML, CSS, JSON and ESLint servers',
    languages: ['html', 'css', 'scss', 'less', 'json', 'jsonc'],
    version: '4.10.0',
    licence: 'MIT',
    source: NPM('vscode-langservers-extracted and its dependencies'),
    size: 13771887,
    node: true,
  },
  {
    id: 'yaml-language-server',
    name: 'YAML Language Server',
    languages: ['yaml'],
    version: '2.0.0',
    licence: 'MIT',
    source: NPM('yaml-language-server and its dependencies'),
    size: 4390706,
    node: true,
  },
  {
    id: 'bash-language-server',
    name: 'Bash Language Server',
    languages: ['shell'],
    version: '5.8.1',
    licence: 'MIT',
    offList: ['BlueOak-1.0.0'],
    source: NPM('bash-language-server and its dependencies'),
    size: 3828299,
    node: true,
  },
  {
    id: 'lua-language-server',
    name: 'Lua Language Server',
    languages: ['lua'],
    version: '3.19.2',
    licence: 'MIT',
    source: GITHUB('LuaLS/lua-language-server'),
    size: 4455290,
  },
  {
    id: 'marksman',
    name: 'Marksman',
    languages: ['markdown'],
    version: '2026-02-08',
    licence: 'MIT',
    source: GITHUB('artempyanykh/marksman'),
    size: 20502938,
  },
  {
    id: 'tinymist',
    name: 'Tinymist',
    languages: ['typst'],
    version: '0.15.12',
    licence: 'Apache-2.0',
    source: GITHUB('Myriad-Dreamin/tinymist'),
    size: 30079432,
  },
  {
    id: 'zls',
    name: 'ZLS',
    languages: ['zig'],
    version: '0.17.0',
    licence: 'MIT',
    source: GITHUB('zigtools/zls'),
    size: 4872862,
  },
  {
    id: 'texlab',
    name: 'TexLab',
    languages: ['latex', 'bibtex'],
    version: '5.26.0',
    licence: 'GPL-3.0-only',
    offList: ['GPL-3.0-only'],
    source: GITHUB('latex-lsp/texlab'),
    size: 9997967,
  },
  {
    id: 'jdtls',
    name: 'Eclipse JDT Language Server',
    languages: ['java'],
    version: '1.63.0',
    licence: 'EPL-2.0',
    offList: ['EPL-2.0'],
    source: 'download.eclipse.org (JDT LS milestones)',
    size: 51143565,
    needs: { program: 'java', min: '21', page: 'https://adoptium.net/temurin/releases/' },
  },
];

/** The picture's list. */
const DRAWN = ['rust', 'typescript', 'svelte', 'python', 'go'];
const NODE = { version: '26.13.1', size: 41166246 };

function view(server: Server, id: string): LspLanguage {
  return {
    id,
    server: server.id,
    name: server.name,
    state: 'notInstalled',
    installing: false,
    on: false,
    version: null,
    available: null,
    found: null,
    sizeOnDisk: 0,
    needs: server.needs ?? null,
    offer: {
      version: server.version,
      licence: server.licence,
      offList: [...(server.offList ?? [])],
      source: server.source,
      size: server.size + (server.node ? NODE.size : 0),
      node: server.node ? NODE.version : null,
      command: server.command ?? null,
    },
  };
}

/** A world's languages: one store for the manager and the host. */
class Languages {
  all: LspLanguage[];

  constructor(world: MockWorld) {
    const has = (flag: string) => world.flags.has(flag);
    const listed = SERVERS.flatMap((s) => s.languages.map((id) => view(s, id)));
    this.all = has('ref') ? listed.filter((l) => DRAWN.includes(l.id)) : listed;
    const there = has('ref')
      ? ['rust', 'typescript', 'svelte']
      : has('lsp')
        ? ['rust', 'python', 'html']
        : [];
    for (const id of there) this.install(id);
    if (has('lang-found'))
      this.change('rust', {
        state: 'found',
        on: false,
        version: null,
        sizeOnDisk: 0,
        found: { server: 'rust-analyzer', path: `${TOOLCHAIN}\\rust-analyzer.exe`, via: 'rustup' },
      });
    if (has('lang-update')) this.change('rust', { version: '2026-10-05', available: '2026-11-23' });
    if (has('lang-off')) this.change('svelte', { on: false });
    if (has('lang-needs'))
      this.change('go', { needs: { program: 'go', min: '1.27.0', page: 'https://go.dev/doc/install' } });
  }

  get(id: string): LspLanguage | undefined {
    return this.all.find((l) => l.id === id);
  }

  change(id: string, patch: Partial<LspLanguage>): void {
    this.all = this.all.map((l) => (l.id === id ? { ...l, ...patch } : l));
  }

  install(id: string): void {
    const server = this.get(id)?.server;
    this.all = this.all.map((l) =>
      l.server === server
        ? {
            ...l,
            state: 'installed',
            // A first install switches on; an update keeps the switch (the manager's install_with).
            on: l.state !== 'installed' || l.on,
            version: l.offer.version,
            available: null,
            found: null,
            sizeOnDisk: Math.round((l.offer.size - (l.offer.node ? NODE.size : 0)) * 2.6) || 24_000_000,
          }
        : // Node.js came with it.
          { ...l, offer: { ...l.offer, node: null, size: l.offer.size - (l.offer.node ? NODE.size : 0) } },
    );
  }

  remove(id: string): void {
    const server = this.get(id)?.server;
    this.all = this.all.map((l) =>
      l.server === server ? { ...l, state: 'notInstalled', on: false, version: null, sizeOnDisk: 0 } : l,
    );
  }

  overview(): LspOverview {
    return { languages: this.all.map((l) => ({ ...l })) };
  }
}

function port(world: MockWorld, languages: Languages): LspPort {
  const cancelled = new Set<string>();
  const slow = world.flags.has('lang-slow');
  let unread = world.flags.has('lang-unread');
  const install = (id: string, onProgress: (p: LspProgress) => void) =>
    new Promise<Result<LspOverview>>((resolve) => {
      const l = languages.get(id);
      if (!l) return resolve(fail('unknownLanguage', `no server for ${id}`, 'notFound'));
      const total = l.offer.size;
      cancelled.delete(l.server);
      let received = 0;
      const step = () => {
        if (cancelled.has(l.server)) return resolve(fail('cancelled', 'cancelled'));
        // Held where the picture of an install is taken.
        if (world.flags.has('lang-installing') && received > total / 5) return void later(100, step);
        received = Math.min(total, received + Math.ceil(total / 12));
        if (total > 0) onProgress({ phase: 'downloading', received, total });
        if (received < total) return void later(160, step);
        onProgress({ phase: 'verifying', received, total });
        later(250, () => {
          if (world.flags.has('lang-failed'))
            return resolve(fail('hashMismatch', 'the file does not match its pinned hash'));
          onProgress({ phase: 'installing', received, total });
          later(250, () => {
            languages.install(id);
            resolve(ok(languages.overview()));
          });
        });
      };
      later(120, step);
    });
  return {
    overview: async () => {
      if (slow) return new Promise(() => {});
      if (unread) {
        unread = false;
        return fail('io', 'the catalog cannot be read', 'platform');
      }
      return ok(languages.overview());
    },
    install,
    cancel: async (id) => {
      cancelled.add(languages.get(id)?.server ?? '');
      return ok(true);
    },
    remove: async (id) => {
      languages.remove(id);
      return ok(languages.overview());
    },
    set: async (id, on) => {
      if (world.flags.has('settings-refused')) return fail('io', 'disk full', 'platform');
      languages.change(id, { on });
      return ok(languages.overview());
    },
  };
}

interface Place {
  line: number;
  character: number;
}

/** Where `word` stands in `text`, as LSP ranges (UTF-16 columns). */
function places(text: string, word: string): { start: Place; end: Place }[] {
  if (!word) return [];
  const out: { start: Place; end: Place }[] = [];
  const pattern = new RegExp(`\\b${word.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}\\b`, 'gu');
  text.split(/\r\n|\r|\n/u).forEach((line, n) => {
    for (const m of line.matchAll(pattern))
      out.push({
        start: { line: n, character: m.index },
        end: { line: n, character: m.index + word.length },
      });
  });
  return out;
}

/** What the mock server says of a text (`lang-problems`): an `expect` is a warning, a cast an error. */
function problemsOf(text: string): unknown[] {
  const out: unknown[] = [];
  text.split(/\r\n|\r|\n/u).forEach((line, i) => {
    const expect = line.indexOf('.expect(');
    if (expect >= 0)
      out.push({
        range: { start: { line: i, character: expect + 1 }, end: { line: i, character: expect + 7 } },
        severity: 2,
        source: 'clippy',
        code: 'expect_used',
        message: 'used `expect()` on a `Result` value',
      });
    const cast = line.indexOf('(size >> 16) as u16');
    if (cast >= 0)
      out.push({
        range: { start: { line: i, character: cast }, end: { line: i, character: cast + 19 } },
        severity: 1,
        source: 'rustc',
        code: 'E0308',
        message: 'mismatched types: expected `u16`, found `u32`',
      });
  });
  return out;
}

/** The word at a place of a text. */
function wordAt(text: string, at: Place): string {
  return wordAround(text, at).word;
}

/** The word at a place of a text, and where it starts and ends on its line. */
function wordAround(text: string, at: Place): { word: string; start: number; end: number } {
  const line = text.split(/\r\n|\r|\n/u)[at.line] ?? '';
  const left = /\w*$/u.exec(line.slice(0, at.character))?.[0] ?? '';
  const right = /^\w*/u.exec(line.slice(at.character))?.[0] ?? '';
  return { word: left + right, start: at.character - left.length, end: at.character + right.length };
}

/** What a text declares at a line's start, as a server reads its items. */
interface Declared {
  name: string;
  keyword: string;
  /** Its line without the body or the `;`, as a hover shows it: `pub fn size_for(cols: u16, rows: u16) -> (u16, u16)`. */
  signature: string;
  /** Its `///` lines over it, Markdown. */
  docs: string;
}

const DECLARATION =
  /^\s*(?:pub(?:\([^)]*\))?\s+|export\s+)?(?:async\s+)?(fn|function|struct|class|enum|trait|interface|type|const|static|mod)\s+(\w+)/u;

function declarations(text: string): Declared[] {
  const lines = text.split(/\r\n|\r|\n/u);
  const out: Declared[] = [];
  lines.forEach((line, i) => {
    const m = DECLARATION.exec(line);
    if (!m?.[1] || !m[2]) return;
    const docs: string[] = [];
    for (let j = i - 1; j >= 0; j--) {
      const above = lines[j]?.trim() ?? '';
      if (above.startsWith('#[')) continue;
      if (!above.startsWith('///')) break;
      docs.unshift(above.replace(/^\/\/\/ ?/u, ''));
    }
    const signature = line
      .trim()
      .replace(/\s*\{\s*$/u, '')
      .replace(/;\s*$/u, '');
    out.push({ name: m[2], keyword: m[1], signature, docs: docs.join('\n') });
  });
  return out;
}

/** The module of a Rust file as rust-analyzer names it over a hover: `atlas_runtime::session`. */
function modulePath(uri: string): string {
  const parts = decodeURIComponent(uri).split('/');
  const src = parts.lastIndexOf('src');
  const dir = parts[src - 1] ?? '';
  // The mock world's crates are named `<workspace>-<folder>` (atlas-bridge, atlas-pty).
  const crate = parts[src - 2] === 'crates' ? `${parts[src - 3] ?? ''}-${dir}` : dir;
  const file = (parts.at(-1) ?? '').replace(/\.rs$/u, '');
  const module = ['lib', 'main', 'mod'].includes(file) ? [] : [file];
  return [crate.replaceAll('-', '_'), ...module].join('::');
}

/** A Rust file's or another's, as the server of `language` reads it. */
const serves = (language: string, uri: string): boolean => (language === 'rust') === uri.endsWith('.rs');

/**
 * `textDocument/hover` as rust-analyzer answers it: the item's module, its signature, a rule and its
 * docs, in Markdown, over the word's range; null where the word declares nothing the server read.
 * Other languages' servers give the signature and the docs.
 */
function hoverOf(language: string, texts: ReadonlyMap<string, string>, uri: string, at: Place): unknown {
  const { word, start, end } = wordAround(texts.get(uri) ?? '', at);
  if (!word) return null;
  const found = [...texts]
    .filter(([u]) => serves(language, u))
    .flatMap(([u, text]) => declarations(text).map((d) => ({ uri: u, d })))
    .find(({ d }) => d.name === word);
  if (!found) return null;
  const fence = language === 'rust' ? 'rust' : 'typescript';
  const blocks = [
    ...(language === 'rust' ? [`\`\`\`rust\n${modulePath(found.uri)}\n\`\`\``] : []),
    `\`\`\`${fence}\n${found.d.signature}\n\`\`\``,
    ...(found.d.docs ? ['---', found.d.docs] : []),
  ];
  return {
    contents: { kind: 'markdown', value: blocks.join('\n\n') },
    range: { start: { line: at.line, character: start }, end: { line: at.line, character: end } },
  };
}

/** The parameters of a function's signature: each name and type, `self`'s its own (`&self`). */
function parameters(signature: string): { name: string; type: string }[] {
  const open = signature.indexOf('(');
  if (open < 0) return [];
  let depth = 0;
  let close = open;
  for (let i = open; i < signature.length; i++) {
    if ('(<['.includes(signature[i] ?? '')) depth++;
    if (')>]'.includes(signature[i] ?? '') && signature[i - 1] !== '-') depth--;
    if (depth === 0) {
      close = i;
      break;
    }
  }
  const out: { name: string; type: string }[] = [];
  let part = '';
  depth = 0;
  for (const c of `${signature.slice(open + 1, close)},`) {
    if ('(<['.includes(c)) depth++;
    if (')>]'.includes(c)) depth--;
    if (c === ',' && depth === 0) {
      const [name = '', ...type] = part.split(':');
      const self = /^&?(mut )?self$/u.test(name.trim());
      if (name.trim())
        out.push({ name: self ? 'self' : name.trim(), type: self ? name.trim() : type.join(':').trim() });
      part = '';
    } else part += c;
  }
  return out;
}

/** The CompletionItemKind of a declaration: Function, Method, Struct, Class, Enum, Interface, Constant, Module. */
function kindOf(d: Declared): number {
  if (d.keyword === 'fn' || d.keyword === 'function')
    return /\(\s*&?(mut )?self\b/u.test(d.signature) ? 2 : 3;
  const kinds: Record<string, number> = {
    struct: 22,
    class: 7,
    enum: 13,
    trait: 8,
    interface: 8,
    type: 22,
    const: 21,
    static: 21,
    mod: 9,
  };
  return kinds[d.keyword] ?? 6;
}

/** Whether `name` has the letters typed, in their order (rust-analyzer's fuzzy match). */
const matches = (typed: string, name: string): boolean => {
  let at = 0;
  for (const c of name.toLowerCase()) if (c === typed[at]?.toLowerCase()) at++;
  return at === typed.length;
};

/**
 * `textDocument/completion` as rust-analyzer answers it: the items the server read whose names have
 * the letters typed before the caret, a function's as a snippet of its parameters (`size_for(…)`,
 * `fn(u16, u16) -> (u16, u16)`), each replacing what was typed, the list incomplete (asked again
 * as one types). Other languages' servers answer the same way here.
 */
function completionsOf(
  language: string,
  texts: ReadonlyMap<string, string>,
  uri: string,
  at: Place,
): unknown {
  const line = (texts.get(uri) ?? '').split(/\r\n|\r|\n/u)[at.line] ?? '';
  const typed = /\w*$/u.exec(line.slice(0, at.character))?.[0] ?? '';
  const range = { start: { line: at.line, character: at.character - typed.length }, end: at };
  const seen = new Set<string>();
  const items: unknown[] = [];
  for (const [u, text] of texts) {
    if (!serves(language, u)) continue;
    for (const d of declarations(text)) {
      if (seen.has(d.name) || !matches(typed, d.name)) continue;
      seen.add(d.name);
      const kind = kindOf(d);
      const fn = kind === 2 || kind === 3;
      const all = fn ? parameters(d.signature) : [];
      // The detail has `self`'s type (`fn(&self, u32)`); the snippet fills in the rest.
      const params = all.filter((p) => p.name !== 'self');
      const returns = /\)\s*->\s*(.+)$/u.exec(d.signature)?.[1]?.trim();
      const typeOf = /:\s*([^=]+?)\s*(=|$)/u.exec(d.signature.slice(d.signature.indexOf(d.name)))?.[1];
      items.push({
        label: fn ? `${d.name}(${params.length > 0 ? '…' : ''})` : d.name,
        kind,
        ...(fn
          ? { detail: `fn(${all.map((p) => p.type).join(', ')})${returns ? ` -> ${returns}` : ''}` }
          : typeOf && (d.keyword === 'const' || d.keyword === 'static')
            ? { detail: typeOf }
            : {}),
        ...(d.docs ? { documentation: { kind: 'markdown', value: d.docs } } : {}),
        // More relevant first: the names that start with what was typed.
        sortText: typed && d.name.startsWith(typed) ? 'ffffffef' : 'fffffff0',
        filterText: d.name,
        textEdit: {
          range,
          newText: fn ? `${d.name}(${params.map((p, i) => `\${${i + 1}:${p.name}}`).join(', ')})$0` : d.name,
        },
        ...(fn ? { insertTextFormat: 2 } : {}),
      });
    }
  }
  return { isIncomplete: true, items };
}

/** What a language's server says it triggers completion on (rust-analyzer's, typescript-language-server's). */
const TRIGGERS: Readonly<Record<string, readonly string[]>> = {
  rust: [':', '.', "'", '('],
  typescript: ['.', '"', "'", '/', '@', '<'],
  javascript: ['.', '"', "'", '/', '@', '<'],
  svelte: ['.', '"', "'", '`', '/', '@', '<', '#'],
};

/**
 * A host in memory: the installed server of a language starts, reports, finds references, hovers
 * and completes.
 */
function host(world: MockWorld, languages: Languages): LspHostPort {
  const receivers = new Map<string, (body: ArrayBuffer) => void>();
  /** The language each running server serves, by host. */
  const languageOf = new Map<string, string>();
  /** The text of each file a host has open, by URI. */
  const texts = new Map<string, string>();
  /** Fingerprints the user reviewed and started, by folder. */
  const reviewed = new Set<string>();
  const local = world.flags.has('lang-local');
  const pathOf = ({ projectId, worktreeId }: LspFolder): string =>
    world.folders.get(worktreeId ?? '') ?? world.projects.find((p) => p.id === projectId)?.path ?? '';
  const preview = (language: string, folder: LspFolder): LaunchPreview | null => {
    const l = languages.get(language);
    if (!l?.version || !l.on) return null;
    const place = pathOf(folder);
    const launch = {
      server: l.server,
      name: l.name,
      program: local
        ? `${place}\\tools\\${l.server}.exe`
        : `${HOME}\\${l.server}\\${l.version}\\${l.server}.exe`,
      args: local ? ['--stdio'] : [],
      envAdditions: [],
      version: l.version,
      source: 'managed' as const,
    };
    const confirmed = local && reviewed.has(`${l.server}|${place}`);
    return {
      launch,
      fingerprint: l.server,
      folder: place,
      trusted: world.trusted.has(folder.worktreeId ?? folder.projectId),
      confirmed,
      projectLocal: local,
      needsConfirm: local && !confirmed,
    };
  };
  const none = (language: string) => fail('notInstalled', `no language server for ${language}`);
  const send = (hostId: string, message: unknown) => {
    const body = new TextEncoder().encode(JSON.stringify({ jsonrpc: '2.0', ...(message as object) }));
    receivers.get(hostId)?.(body.buffer as ArrayBuffer);
  };
  /** What the server finds in a file's text, on every open and change. */
  const report = (hostId: string, uri: string, text: string) => {
    if (!world.flags.has('lang-problems')) return;
    send(hostId, {
      method: 'textDocument/publishDiagnostics',
      params: { uri, diagnostics: problemsOf(text) },
    });
  };
  return {
    preview: async (language, folder) => {
      const found = preview(language, folder);
      return found ? ok(found) : none(language);
    },
    confirm: async (language, folder, fingerprint) => {
      const found = preview(language, folder);
      if (!found) return none(language);
      if (!found.trusted) return fail('trustRequired', 'The folder is not trusted yet.');
      if (found.fingerprint !== fingerprint) return fail('launchChanged', 'the launch changed');
      if (!found.projectLocal) return fail('notNeeded', 'this server starts without a confirmation');
      reviewed.add(`${found.launch.server}|${found.folder}`);
      return ok({ ...found, confirmed: true, needsConfirm: false });
    },
    start: async (language, folder, onMessage, onEvent) => {
      const found = preview(language, folder);
      if (!found) return none(language);
      if (!found.trusted) return fail('trustRequired', 'The folder is not trusted yet.');
      if (found.needsConfirm) return fail('confirmationNeeded', 'review the program first');
      const hostId = `lsp-${world.nextId()}`;
      receivers.set(hostId, onMessage);
      languageOf.set(hostId, language);
      if (world.flags.has('lang-crashed')) later(50, () => onEvent({ kind: 'exited', code: 101 }));
      return ok({ hostId, launch: found.launch, attached: false });
    },
    send: async (hostId, message) => {
      const m = JSON.parse(message) as {
        id?: number | string;
        method?: string;
        params?: Record<string, unknown>;
      };
      const doc = (m.params?.textDocument ?? {}) as { uri?: string; text?: string };
      if (m.method === 'textDocument/didOpen' && doc.uri && typeof doc.text === 'string') {
        texts.set(doc.uri, doc.text);
        report(hostId, doc.uri, doc.text);
      }
      if (m.method === 'textDocument/didChange' && doc.uri) {
        const changes = (m.params?.contentChanges ?? []) as { range?: unknown; text: string }[];
        const whole = changes.findLast((c) => c.range === undefined);
        if (whole) {
          texts.set(doc.uri, whole.text);
          report(hostId, doc.uri, whole.text);
        }
      }
      if (m.id === undefined || !m.method) return ok(null);
      if (m.method === 'initialize' && world.flags.has('lang-starting')) return ok(null);
      const language = languageOf.get(hostId) ?? '';
      const position = m.params?.position as Place;
      let result: unknown = null;
      if (m.method === 'initialize')
        result = {
          capabilities: {
            textDocumentSync: 1,
            referencesProvider: true,
            hoverProvider: true,
            completionProvider: { triggerCharacters: [...(TRIGGERS[language] ?? [])] },
          },
        };
      else if (m.method === 'textDocument/references' && doc.uri) {
        const word = wordAt(texts.get(doc.uri) ?? '', position);
        result = [...texts].flatMap(([uri, text]) => places(text, word).map((range) => ({ uri, range })));
      } else if (m.method === 'textDocument/hover' && doc.uri)
        result = hoverOf(language, texts, doc.uri, position);
      else if (m.method === 'textDocument/completion' && doc.uri)
        result = completionsOf(language, texts, doc.uri, position);
      send(hostId, { id: m.id, result });
      return ok(null);
    },
    stop: async (hostId) => {
      receivers.delete(hostId);
      languageOf.delete(hostId);
      return ok(null);
    },
    output: async () => ok(''),
  };
}

export const lsp: MockArea = {
  flags: {
    lsp: 'language servers: rust-analyzer, basedpyright and the HTML, CSS and JSON servers are installed',
    'lang-found': 'rust-analyzer is the one rustup installed, switched off',
    'lang-update': 'the catalog has a newer rust-analyzer than the installed one',
    'lang-off': 'the installed Svelte server is switched off',
    'lang-needs': 'there is no Go on this PC',
    'lang-installing': 'an install stays on its way',
    'lang-failed': 'installs fail their hash check',
    'lang-crashed': 'every language server ends as it starts',
    'lang-starting': 'every language server stays starting: it never answers `initialize`',
    'lang-slow': 'the languages are never read',
    'lang-unread': 'the languages cannot be read the first time',
    'lang-local': 'the language servers run a program inside the project folder (strip 14)',
    'lang-problems': 'the Rust server reports the problems drawn in session.rs (an `expect`, a cast)',
  },
  init: (world) => {
    const languages = new Languages(world);
    useLspPort(world.paths(port(world, languages)));
    if (world.flags.has('ref')) useHostPort(world.paths(host(world, languages)));
  },
};
