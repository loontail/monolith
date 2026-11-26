// DEV ONLY. The languages of Settings, Editor and terminal in the dev mocks: the languages of the real
// catalog (crates/monolith-lsp-manager/catalog/servers.toml) with a store in memory and installs that
// advance on a timer (the simulated network). Nothing here fetches. Paths use placeholders. With
// `ref` there are the languages the picture lists, Rust, TypeScript and Svelte have their servers,
// and a host in memory runs them.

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
    id: 'marksman',
    name: 'Marksman',
    languages: ['markdown'],
    version: '2026-02-08',
    licence: 'MIT',
    source: GITHUB('artempyanykh/marksman'),
    size: 20502938,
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

/** What the mock server says of a text (`lsp-problems`): an `expect` is a warning, a cast an error. */
function problemsOf(text: string): unknown[] {
  const out: unknown[] = [];
  text.split('\n').forEach((line, i) => {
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

/** The documents the mock server was given, by URI. */
const texts = new Map<string, string>();

/** Every whole-word use of the word at the position, in the documents it was given. */
function referencesOf(params: Record<string, unknown>): unknown[] {
  const doc = params.textDocument as { uri: string };
  const at = params.position as { line: number; character: number };
  const line = texts.get(doc.uri)?.split('\n')[at.line] ?? '';
  let found = '';
  for (const m of line.matchAll(/\w+/gu))
    if ((m.index ?? 0) <= at.character && at.character <= (m.index ?? 0) + m[0].length) found = m[0];
  if (!found) return [];
  const out: unknown[] = [];
  for (const [uri, text] of texts)
    text.split('\n').forEach((l, i) => {
      for (const m of l.matchAll(new RegExp(`\\b${found}\\b`, 'gu'))) {
        const from = m.index ?? 0;
        out.push({
          uri,
          range: { start: { line: i, character: from }, end: { line: i, character: from + found.length } },
        });
      }
    });
  return out;
}

/** A host in memory: the installed server of a language starts and finds nothing to say, or with
 * `lsp-problems` some problems and the references of a word. */
function host(world: MockWorld, languages: Languages): LspHostPort {
  const receivers = new Map<string, (body: ArrayBuffer) => void>();
  const pathOf = ({ projectId, worktreeId }: LspFolder): string =>
    world.folders.get(worktreeId ?? '') ?? world.projects.find((p) => p.id === projectId)?.path ?? '';
  const preview = (language: string, folder: LspFolder): LaunchPreview | null => {
    const l = languages.get(language);
    if (!l?.version || !l.on) return null;
    const launch = {
      server: l.server,
      name: l.name,
      program: `${HOME}\\${l.server}\\${l.version}\\${l.server}.exe`,
      args: [],
      envAdditions: [],
      version: l.version,
      source: 'managed' as const,
    };
    return {
      launch,
      fingerprint: l.server,
      folder: pathOf(folder),
      trusted: world.trusted.has(folder.worktreeId ?? folder.projectId),
      confirmed: true,
      projectLocal: false,
    };
  };
  const none = (language: string) => fail('notInstalled', `no language server for ${language}`);
  const previewed = async (language: string, folder: LspFolder) => {
    const found = preview(language, folder);
    return found ? ok(found) : none(language);
  };
  return {
    preview: previewed,
    confirm: previewed,
    start: async (language, folder, onMessage, onEvent) => {
      const found = preview(language, folder);
      if (!found) return none(language);
      const hostId = `lsp-${world.nextId()}`;
      receivers.set(hostId, onMessage);
      if (world.flags.has('lang-crashed')) later(50, () => onEvent({ kind: 'exited', code: 101 }));
      return ok({ hostId, launch: found.launch, attached: false });
    },
    send: async (hostId, message) => {
      const { id, method, params } = JSON.parse(message) as {
        id?: number | string;
        method?: string;
        params?: Record<string, unknown>;
      };
      const say = (body: unknown) =>
        receivers.get(hostId)?.(new TextEncoder().encode(JSON.stringify(body)).buffer as ArrayBuffer);
      const talks = world.flags.has('lsp-problems');
      if (talks && (method === 'textDocument/didOpen' || method === 'textDocument/didChange')) {
        const doc = params?.textDocument as { uri: string; text?: string };
        const changes = params?.contentChanges as { text: string }[] | undefined;
        const text = doc.text ?? changes?.at(-1)?.text ?? '';
        texts.set(doc.uri, text);
        say({
          jsonrpc: '2.0',
          method: 'textDocument/publishDiagnostics',
          params: { uri: doc.uri, diagnostics: problemsOf(text) },
        });
      }
      if (id !== undefined && method) {
        let result: unknown = null;
        if (method === 'initialize')
          result = { capabilities: talks ? { textDocumentSync: 1, referencesProvider: true } : {} };
        else if (method === 'textDocument/references' && talks) result = referencesOf(params ?? {});
        say({ jsonrpc: '2.0', id, result });
      }
      return ok(null);
    },
    stop: async (hostId) => {
      receivers.delete(hostId);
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
    'lang-slow': 'the languages are never read',
    'lang-unread': 'the languages cannot be read the first time',
    'lsp-problems': 'with ref, the Rust server reports problems and answers references',
  },
  init: (world) => {
    const languages = new Languages(world);
    useLspPort(port(world, languages));
    if (world.flags.has('ref')) useHostPort(host(world, languages));
  },
};
