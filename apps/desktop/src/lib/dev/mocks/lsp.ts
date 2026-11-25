// DEV ONLY. The language-server manager in the dev mocks (W4-12): an excerpt of the real
// catalog (crates/monolith-lsp-manager/catalog/servers.toml), a store in memory, downloads that
// advance on a timer (the simulated network), detection with one installed Ruff on PATH, and
// update checks. Nothing here fetches. Paths use placeholders. With `ref` Rust and TypeScript have
// their servers, as the picture's list of languages has it, and a host in memory runs them.
//
// Flags: `lsp` (rust-analyzer, basedpyright and Node.js installed; Marksman has an update),
// `lsp-prompt` (the first-open prompt for Rust appears after load), `lsp-fail` (downloads fail
// their hash check).

import type { LspOverview, LspPort, LspPrompt, LspServer, LspUpdate } from '$lib/lsp/port';
import { useLspPort } from '$lib/lsp/port';
import { lspPrompts } from '$lib/stores';
import { useHostPort, type LaunchPreview, type LspFolder, type LspHostPort } from '$lib/workspace/lsp/port';
import { fail, later, ok, type MockArea } from './registry';
import type { MockWorld } from './world';

const HOME = 'C:\\Users\\<user>\\AppData\\Local\\Monolith\\lsp';
const GH = [
  'github.com',
  'api.github.com',
  'release-assets.githubusercontent.com',
  'objects.githubusercontent.com',
];

type Base = Pick<
  LspServer,
  'id' | 'name' | 'languages' | 'version' | 'licence' | 'sourceLabel' | 'downloadSize' | 'verification'
> &
  Partial<LspServer>;

function entry(b: Base): LspServer {
  return {
    kind: 'server',
    released: null,
    licenceUrl: `https://example.invalid/${b.id}/LICENSE`,
    licenceNote: null,
    licenceOnList: true,
    dependencyLicences: [],
    homepage: `https://example.invalid/${b.id}`,
    sourceKind: 'github',
    sourcePage: `https://example.invalid/${b.id}/releases`,
    hosts: GH,
    note: null,
    available: true,
    runtime: null,
    installed: null,
    installing: false,
    found: [],
    update: null,
    ...b,
  };
}

const node = { id: 'node', min: '22.22.2', downloadable: true, ready: null };

function catalog(): LspServer[] {
  return [
    entry({
      id: 'rust-analyzer',
      name: 'rust-analyzer',
      languages: ['rust'],
      version: '2026-11-23',
      licence: 'MIT OR Apache-2.0',
      sourceLabel: 'GitHub releases of rust-lang/rust-analyzer',
      downloadSize: 18147240,
      verification: ['githubDigest'],
      note: 'Needs a Rust toolchain (cargo) for most features.',
    }),
    entry({
      id: 'clangd',
      name: 'clangd',
      languages: ['c', 'cpp'],
      version: '23.1.0',
      licence: 'Apache-2.0 WITH LLVM-exception',
      sourceLabel: 'GitHub releases of clangd/clangd',
      downloadSize: 29690805,
      verification: ['githubDigest'],
    }),
    entry({
      id: 'basedpyright',
      name: 'basedpyright',
      languages: ['python'],
      version: '1.40.2',
      licence: 'MIT',
      sourceLabel: 'the npm registry (basedpyright)',
      sourceKind: 'npm',
      hosts: ['registry.npmjs.org'],
      downloadSize: 6210925,
      verification: ['npmRegistry'],
      runtime: { ...node, min: '14.0.0' },
    }),
    entry({
      id: 'ruff',
      name: 'Ruff',
      languages: ['python'],
      version: '0.17.6',
      licence: 'MIT',
      sourceLabel: 'GitHub releases of astral-sh/ruff',
      downloadSize: 10307801,
      verification: ['githubDigest', 'sha256File'],
      note: 'Linting and formatting; pair it with a type-checking server.',
    }),
    entry({
      id: 'typescript-language-server',
      name: 'TypeScript Language Server',
      languages: ['typescript', 'javascript'],
      version: '6.1.0',
      licence: 'Apache-2.0',
      sourceLabel: 'the npm registry (typescript-language-server, typescript)',
      sourceKind: 'npm',
      hosts: ['registry.npmjs.org'],
      downloadSize: 5038913,
      verification: ['npmRegistry'],
      runtime: node,
    }),
    entry({
      id: 'vscode-langservers-extracted',
      name: 'HTML, CSS, JSON and ESLint servers',
      languages: ['html', 'css', 'scss', 'less', 'json', 'jsonc'],
      version: '4.10.0',
      licence: 'MIT',
      sourceLabel: 'the npm registry (vscode-langservers-extracted and its dependencies)',
      sourceKind: 'npm',
      hosts: ['registry.npmjs.org'],
      downloadSize: 13771887,
      verification: ['npmLockfile'],
      runtime: { ...node, min: '18.0.0' },
      note: 'Installed with npm from Monolith’s reviewed lockfile (33 packages); no install script runs.',
    }),
    entry({
      id: 'bash-language-server',
      name: 'Bash Language Server',
      languages: ['shell'],
      version: '5.8.1',
      licence: 'MIT',
      licenceOnList: false,
      dependencyLicences: ['BlueOak-1.0.0'],
      sourceLabel: 'the npm registry (bash-language-server and its dependencies)',
      sourceKind: 'npm',
      hosts: ['registry.npmjs.org'],
      downloadSize: 3828299,
      verification: ['npmLockfile'],
      runtime: { ...node, min: '20.0.0' },
    }),
    entry({
      id: 'marksman',
      name: 'Marksman',
      languages: ['markdown'],
      version: '2026-02-08',
      licence: 'MIT',
      sourceLabel: 'GitHub releases of artempyanykh/marksman',
      downloadSize: 20502938,
      verification: ['githubDigest'],
    }),
    entry({
      id: 'zls',
      name: 'ZLS',
      languages: ['zig'],
      version: '0.17.0',
      licence: 'MIT',
      sourceLabel: 'GitHub releases of zigtools/zls',
      downloadSize: 4872862,
      verification: ['githubDigest', 'minisign'],
      note: 'Some features use an installed Zig.',
    }),
    entry({
      id: 'texlab',
      name: 'TexLab',
      languages: ['latex', 'bibtex'],
      version: '5.26.0',
      licence: 'GPL-3.0-only',
      licenceOnList: false,
      sourceLabel: 'GitHub releases of latex-lsp/texlab',
      downloadSize: 9997967,
      verification: ['githubDigest'],
      note: 'Building and previewing need an installed TeX distribution.',
    }),
    entry({
      id: 'jdtls',
      name: 'Eclipse JDT Language Server',
      languages: ['java'],
      version: '1.63.0',
      licence: 'EPL-2.0',
      licenceOnList: false,
      sourceLabel: 'download.eclipse.org (JDT LS milestones)',
      sourceKind: 'eclipse',
      hosts: ['download.eclipse.org'],
      downloadSize: 51143565,
      verification: ['sha256File'],
      runtime: { id: 'java', min: '21', downloadable: false, ready: null },
      note: 'Needs an installed Java 21 or later (JAVA_HOME or PATH).',
    }),
    entry({
      id: 'node',
      name: 'Node.js',
      kind: 'runtime',
      languages: [],
      version: '26.13.1',
      licence: 'MIT',
      licenceNote: 'Node.js’s LICENSE file also lists the licences of the third-party code it bundles.',
      sourceLabel: 'nodejs.org/dist',
      sourceKind: 'nodejs',
      hosts: ['nodejs.org'],
      downloadSize: 41166246,
      verification: ['sha256File'],
      note: 'Used only to run language servers published on npm.',
    }),
  ];
}

interface State {
  servers: LspServer[];
  checkOnStart: boolean;
  lastCheck: number | null;
  choices: Map<string, LspServer['languages']>;
  cancelled: Set<string>;
}

function installed(s: LspServer, world: MockWorld, version = s.version): NonNullable<LspServer['installed']> {
  return {
    version,
    origin: 'catalog',
    installedAt: world.now - 86_400_000,
    diskSize: Math.round(s.downloadSize * 2.6),
    path: `${HOME}\\${s.id}\\${version}`,
    checks: s.verification,
  };
}

function setup(world: MockWorld): State {
  const servers = catalog();
  const byId = (id: string) => servers.find((s) => s.id === id);
  const ruff = byId('ruff');
  if (ruff) ruff.found = [{ server: 'ruff', path: 'C:\\Users\\<user>\\.local\\bin\\ruff.exe', via: 'path' }];
  const ra = byId('rust-analyzer');
  if (ra && world.flags.has('lsp-prompt'))
    ra.found = [
      {
        server: 'rust-analyzer',
        path: 'C:\\Users\\<user>\\.rustup\\toolchains\\stable-x86_64-pc-windows-msvc\\bin\\rust-analyzer.exe',
        via: 'rustup',
      },
    ];
  const present = world.flags.has('ref') ? ['rust-analyzer', 'typescript-language-server', 'node'] : [];
  if (world.flags.has('lsp')) {
    present.push('rust-analyzer', 'basedpyright', 'node', 'marksman');
    const m = byId('marksman');
    if (m) m.update = { kind: 'available', version: '2026-11-20', verifiable: true, reason: null };
  }
  for (const id of present) {
    const s = byId(id);
    if (s) s.installed = installed(s, world);
  }
  const nodeReady = servers.some((s) => s.id === 'node' && s.installed);
  for (const s of servers)
    if (s.runtime?.id === 'node' && nodeReady) s.runtime = { ...s.runtime, ready: 'managed' };
  return {
    servers,
    checkOnStart: false,
    lastCheck: world.flags.has('lsp') ? world.now - 3 * 86_400_000 : null,
    choices: new Map(),
    cancelled: new Set(),
  };
}

function port(world: MockWorld): LspPort {
  const st = setup(world);
  const find = (id: string) => st.servers.find((s) => s.id === id);
  const overview = (): LspOverview => ({
    platform: 'windows-x64',
    catalogReviewed: '2026-11-24',
    servers: st.servers.map((s) => ({ ...s })),
    languages: [],
    checkOnStart: st.checkOnStart,
    lastCheck: st.lastCheck,
    diskUse: st.servers.reduce((n, s) => n + (s.installed?.diskSize ?? 0), 0),
  });
  const install = (id: string, onProgress: Parameters<LspPort['install']>[1], update: boolean) =>
    new Promise<Awaited<ReturnType<LspPort['install']>>>((resolve) => {
      const s = find(id);
      if (!s) return resolve(fail('unknownServer', `no server ${id}`, 'notFound'));
      const total = s.downloadSize;
      st.cancelled.delete(id);
      let received = 0;
      const step = () => {
        if (st.cancelled.has(id)) return resolve(fail('cancelled', 'cancelled'));
        received = Math.min(total, received + Math.ceil(total / 12));
        onProgress({ phase: 'downloading', received, total });
        if (received < total) return void later(160, step);
        onProgress({ phase: 'verifying', received, total });
        later(250, () => {
          if (world.flags.has('lsp-fail'))
            return resolve(fail('hashMismatch', 'the file does not match the catalog’s hash'));
          onProgress({ phase: 'extracting', received, total });
          later(250, () => {
            const version = update && s.update?.kind === 'available' ? s.update.version : s.version;
            s.installed = installed(s, world, version);
            if (update) s.update = { kind: 'upToDate', version };
            if (s.id === 'node')
              for (const x of st.servers)
                if (x.runtime?.id === 'node') x.runtime = { ...x.runtime, ready: 'managed' };
            resolve(ok(s.installed));
          });
        });
      };
      later(120, step);
    });
  return {
    available: true,
    overview: async () => ok(overview()),
    install: (id, onProgress) => install(id, onProgress, false),
    installUpdate: (id, onProgress) => install(id, onProgress, true),
    cancel: async (id) => {
      st.cancelled.add(id);
      return ok(true);
    },
    remove: async (id) => {
      const s = find(id);
      const freed = s?.installed?.diskSize ?? 0;
      if (s) s.installed = null;
      return ok(freed);
    },
    checkUpdates: async () => {
      await new Promise((r) => setTimeout(r, 400));
      st.lastCheck = Date.now();
      const out: LspUpdate[] = [];
      for (const s of st.servers) {
        if (s.id === 'jdtls' || s.id.startsWith('vscode') || s.id.startsWith('bash')) continue;
        s.update =
          s.id === 'marksman' && s.installed?.version === s.version
            ? { kind: 'available', version: '2026-11-20', verifiable: true, reason: null }
            : { kind: 'upToDate', version: s.installed?.version ?? s.version };
        out.push({ server: s.id, status: s.update });
      }
      return ok(out);
    },
    setCheckOnStart: async (enabled) => {
      st.checkOnStart = enabled;
      return ok(null);
    },
    setChoice: async () => ok(null),
    useInstalledNode: async () => ok('24.16.0'),
    prompt: async (language) => {
      const s = st.servers.find((x) => x.languages.includes(language));
      const view: LspPrompt = {
        language,
        ask: !!s && !s.installed,
        server: s ? { ...s } : null,
        found: st.servers.filter((x) => x.languages.includes(language)).flatMap((x) => x.found),
        answer: null,
      };
      return ok(view);
    },
    answerPrompt: async () => ok(null),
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
function host(world: MockWorld): LspHostPort {
  const servers = setup(world).servers;
  const receivers = new Map<string, (body: ArrayBuffer) => void>();
  const pathOf = ({ projectId, worktreeId }: LspFolder): string =>
    world.folders.get(worktreeId ?? '') ?? world.projects.find((p) => p.id === projectId)?.path ?? '';
  const preview = (language: string, folder: LspFolder): LaunchPreview | null => {
    const s = servers.find((x) => x.installed && x.languages.includes(language));
    if (!s?.installed) return null;
    const launch = {
      server: s.id,
      name: s.name,
      program: `${s.installed.path}\\${s.id}.exe`,
      args: [],
      envAdditions: [],
      version: s.installed.version,
      source: 'managed' as const,
    };
    return {
      launch,
      fingerprint: s.id,
      folder: pathOf(folder),
      trusted: true,
      confirmed: true,
      projectLocal: false,
    };
  };
  const none = (language: string) => fail('notInstalled', `no language server for ${language}`);
  const previewed = async (language: string, folder: LspFolder) => {
    const view = preview(language, folder);
    return view ? ok(view) : none(language);
  };
  return {
    preview: previewed,
    confirm: previewed,
    start: async (language, folder, onMessage) => {
      const view = preview(language, folder);
      if (!view) return none(language);
      const hostId = `lsp-${world.nextId()}`;
      receivers.set(hostId, onMessage);
      return ok({ hostId, launch: view.launch, attached: false });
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
    lsp: 'language servers: rust-analyzer, basedpyright and Node.js installed; an update for Marksman',
    'lsp-prompt': 'the first-open prompt for Rust appears (as when the first .rs file opens)',
    'lsp-fail': 'language-server downloads fail their hash check',
    'lsp-problems': 'with ref, the Rust server reports problems and answers references',
  },
  reference: (world) => useHostPort(host(world)),
  init: (world) => {
    useLspPort(port(world));
    if (world.flags.has('lsp-prompt')) later(300, () => void lspPrompts.fileOpened('rust'));
  },
};
