// @vitest-environment happy-dom
// The editor's client end to end: the real fake-lsp process (crates/fake-lsp)
// behind the host port, the app's transport (one ArrayBuffer per message), LSPClient, the
// workspace, the features and the edit flow. Only the IPC call and the stores are stand-ins.

import { CompletionContext } from '@codemirror/autocomplete';
import { forEachDiagnostic } from '@codemirror/lint';
import { formatDocument, jumpToDefinition, showSignatureHelp } from '@codemirror/lsp-client';
import { EditorState, Text } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FileVersion, TextMeta } from '$lib/ipc/bindings';
import type { TabTarget } from '$lib/layout/strip';
import { applyPlan, type EditHost, planEdit } from './edits';
import {
  clientExtensions,
  codeActionCommand,
  editorCommands,
  editorCompletion,
  type FeatureHost,
  hoverMarkdown,
  hoverSource,
  lspSlot,
  type ReferencePlace,
  requestRename,
  runAction,
} from './features';
import { plainHtml } from './plain';
import { ProblemsStore } from './problems.svelte';
import type { CodeAction, Hover, WorkspaceEdit } from './protocol';
import { LspServer } from './server.svelte';
import { FakeLspPort, fakeLspExe, until } from './testkit';
import { parseMarkdown } from '$lib/markdown';
import { useOs } from '$lib/platform';
import { fileUri, uriKey, uriPath, within } from './uri';

const exe = fakeLspExe();
const suite = exe ? describe : describe.skip;
// The gate and CI build it first (cargo-test before js-test): there, missing is a failure.
if (!exe && process.env.CI) throw new Error('fake-lsp is not built (cargo build -p fake-lsp).');
if (!exe)
  console.warn('fake-lsp is not built (cargo build -p fake-lsp): the LSP end-to-end tests are skipped.');

// A real process on this machine's files: the paths are the host's.
beforeAll(() =>
  useOs(process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'macos' : 'linux'),
);
afterAll(() => useOs(null));

const MAIN = 'fn main() {   \n    let bad = helper();\n    // TODO tidy\n}';
const LIB = 'pub fn helper() -> u32 {\n    7\n}\n';

let dir = '';
let port: FakeLspPort;
const views: EditorView[] = [];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'monolith-lsp-'));
  mkdirSync(join(dir, 'src'));
  writeFileSync(join(dir, 'src', 'main.rs'), MAIN);
  writeFileSync(join(dir, 'src', 'lib.rs'), LIB);
});

afterEach(async () => {
  for (const v of views.splice(0)) v.destroy();
  await port?.dispose();
  rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
});

/** A buffer as the workspace needs it, with an editor view showing it. */
class Buf {
  view: EditorView | null = null;
  state: EditorState;
  writable = true;

  constructor(text: string, extensions: unknown[] = []) {
    this.state = EditorState.create({ doc: text, extensions: [lspSlot.of([]), ...(extensions as [])] });
  }

  show(): EditorView {
    const parent = document.createElement('div');
    document.body.appendChild(parent);
    this.view = new EditorView({
      state: this.state,
      parent,
      dispatchTransactions: (trs, v) => {
        v.update(trs);
        this.state = v.state;
      },
    });
    views.push(this.view);
    return this.view;
  }

  apply(spec: Parameters<EditorView['dispatch']>[0]): void {
    if (this.view) {
      this.view.dispatch(spec as never);
      return;
    }
    this.state = this.state.update(spec as never).state;
  }
}

interface World {
  server: LspServer;
  problems: ProblemsStore;
  buffers: Map<string, Buf>;
  /** The preview the user is asked about, and the answer. */
  pending: { edit: WorkspaceEdit; label: string }[];
  approve: boolean;
  opened: string[];
  external: string[];
  notes: string[];
  writes: { path: string; text: string; expected: FileVersion }[];
  host: EditHost;
  features(): FeatureHost;
  /** What the References list was told, in order (null: "Looking"). */
  references: { symbol: string; places: readonly ReferencePlace[] | null }[];
}

/** A file on disk as the app's read and write commands see it. */
function diskHost(w: () => World): EditHost {
  const tagOf = (path: string) => {
    try {
      return `${readFileSync(path, 'utf8').length}`;
    } catch {
      return null;
    }
  };
  return {
    resolve: async (uri) => {
      // The guard: only files inside the folder resolve.
      const path = uriPath(uri);
      if (!path || path === dir || !within(dir, path)) return null;
      const rel = path
        .slice(dir.length + 1)
        .split(sep)
        .join('/');
      const target: TabTarget = { scope: { kind: 'project', id: 'p1' }, base: dir, path: rel };
      return { target, rootId: 'r1', display: rel };
    },
    buffer: (target) => {
      const b = w().buffers.get(uriKey(fileUri(join(target.base, target.path))));
      if (!b) return null;
      return {
        get text() {
          return b.state.doc as Text;
        },
        writable: b.writable,
        change: (changes, userEvent) => b.apply({ changes: [...changes], userEvent } as never),
      };
    },
    syncedVersion: (uri) => w().server.workspace.versionOf(uri),
    read: async (_root, path) => {
      const full = join(dir, path);
      const text = readFileSync(full, 'utf8');
      const version: FileVersion = { size: text.length, mtimeMs: 0, tag: tagOf(full) ?? '', sha256: null };
      const meta = { encoding: 'utf-8', bom: false, lossy: false } as unknown as TextMeta;
      return { text, version, meta, writable: true };
    },
    tags: async (_root, paths) => paths.map((p) => tagOf(join(dir, p))),
    write: async (_root, path, text, _meta, expected) => {
      const full = join(dir, path);
      if (tagOf(full) !== expected.tag) return 'conflict';
      w().writes.push({ path, text, expected });
      writeFileSync(full, text);
      return null;
    },
  };
}

async function start(args: string[] = [], open: string[] = ['main.rs']): Promise<World> {
  port = new FakeLspPort({ exe: exe ?? '', args, folder: dir });
  const problems = new ProblemsStore();
  const w = {} as World;
  const features = (): FeatureHost => ({
    get client() {
      return w.server.client;
    },
    previewEdit: (edit, label) => preview(w, edit, label),
    solicit: (label, fn) => w.server.solicit(label, fn),
    diagnostics: (uri) => problems.raw(uri),
    pickAction: async (_view, actions) => actions[0] ?? null,
    writable: () => true,
    mark: () => undefined,
    notify: (_kind, text) => void w.notes.push(text),
    resolve: async (uri) => (await w.host.resolve(uri))?.target ?? null,
    references: {
      looking: (symbol) => {
        w.references.push({ symbol, places: null });
        return {
          found: (places) => void w.references.push({ symbol, places }),
          failed: () => void w.references.push({ symbol, places: [] }),
        };
      },
    },
  });
  const server = new LspServer('k', 'rust', { projectId: 'p1', worktreeId: null }, port.launchPreview(), {
    port: () => port,
    problems,
    resolve: async () => null,
    displayFile: async (uri) => {
      w.opened.push(uri);
      const b = w.buffers.get(uriKey(uri));
      if (b) return b.view ?? b.show();
      const path = uriPath(uri) ?? '';
      const buf = new Buf(readFileSync(path, 'utf8'));
      w.buffers.set(uriKey(uri), buf);
      return buf.show();
    },
    extensions: () => clientExtensions(features()),
    requests: {
      openFile: async (uri) => {
        w.opened.push(uri);
        return true;
      },
      openExternal: (uri) => void w.external.push(uri),
    },
    previewEdit: (_s, edit, label) => preview(w, edit, label),
    changed: () => undefined,
  });
  Object.assign(w, {
    server,
    problems,
    buffers: new Map<string, Buf>(),
    pending: [],
    approve: true,
    opened: [],
    external: [],
    notes: [],
    writes: [],
    features,
    references: [],
  });
  w.host = diskHost(() => w);
  expect(await server.start()).toBe(true);
  expect(server.status).toBe('running');
  for (const name of open) {
    const path = join(dir, 'src', name);
    const buf = new Buf(readFileSync(path, 'utf8'));
    const uri = fileUri(path);
    w.buffers.set(uriKey(uri), buf);
    server.add(uri, 'rust', buf);
    buf.show().dispatch({ effects: lspSlot.reconfigure(server.client.plugin(uri, 'rust')) });
  }
  return w;
}

/** The preview flow as the app runs it, with the user's answer. */
async function preview(w: World, edit: WorkspaceEdit, label: string) {
  w.pending.push({ edit, label });
  const planned = await planEdit(edit, label, w.host);
  if (!planned.ok) return { applied: false, failureReason: planned.reason };
  if (!w.approve) return { applied: false, failureReason: 'cancelled' };
  const r = await applyPlan(planned.plan, w.host, 'lsp.edit');
  return { applied: r.refused === null && r.failed.length === 0 };
}

const mainView = (w: World) =>
  w.buffers.get(uriKey(fileUri(join(dir, 'src', 'main.rs'))))?.view as EditorView;

/** The fake server's own record of what happened. */
async function serverState(
  w: World,
): Promise<{ answers: { method: string; result: unknown }[]; open: string[] }> {
  return w.server.client.request('fake/state', null);
}

suite('fake-lsp end to end', () => {
  it('publishes diagnostics into the editor and the Problems list', async () => {
    const w = await start();
    const view = mainView(w);
    await until('diagnostics', () => {
      let n = 0;
      forEachDiagnostic(view.state, () => n++);
      return n === 2;
    });
    const files = w.problems.forProject('p1');
    expect(files).toHaveLength(1);
    expect(files[0]?.display).toBe(join('src', 'main.rs'));
    expect(files[0]?.items.map((i) => [i.severity, i.line, i.code])).toEqual([
      [1, 2, 'no-bad'],
      [2, 3, null],
    ]);
    // Editing updates them (didChange goes out on sync).
    view.dispatch({
      changes: {
        from: view.state.doc.toString().indexOf('bad'),
        to: view.state.doc.toString().indexOf('bad') + 3,
        insert: 'good',
      },
    });
    await until('the diagnostic to go', () => w.problems.counts('p1').errors === 0);
    await w.server.stop();
    expect(w.problems.forProject('p1')).toEqual([]);
  });

  it('pulls what a server keeps for pull, after each change, beside what it pushes', async () => {
    const w = await start(['--pull-diagnostics']);
    const view = mainView(w);
    const messages = () => {
      const out: string[] = [];
      forEachDiagnostic(view.state, (d) => out.push(d.message));
      return out.sort();
    };
    // Pushed: `bad` and the TODO. Nothing to pull yet.
    await until('the pushed diagnostics', () => messages().length === 2);
    view.dispatch({ changes: { from: 0, insert: 'let pulled = 1;\n' } });
    await until('the pulled one beside them', () => messages().length === 3);
    expect(messages()).toContain('`pulled` is reported on request');
    expect(w.problems.forProject('p1')[0]?.items.map((i) => i.code)).toContain('pull-word');
    // The next change: the pulled list follows, the pushed one stays.
    view.dispatch({ changes: { from: 4, to: 10, insert: 'gone' } });
    await until('the pulled one to go', () => messages().length === 2);
    expect(messages().some((m) => m.includes('`bad`'))).toBe(true);
    await w.server.stop();
  });

  it('answers hover with Markdown for the safe renderer', async () => {
    const w = await start();
    const view = mainView(w);
    const uri = fileUri(join(dir, 'src', 'main.rs'));
    const at = view.state.doc.toString().indexOf('helper');
    const tip = await hoverSource(view, at + 1);
    expect(tip).toMatchObject({ pos: at, end: at + 'helper'.length, above: true });
    const hover = await w.server.client.request<unknown, Hover>('textDocument/hover', {
      textDocument: { uri },
      position: { line: 1, character: 15 },
    });
    expect(hoverMarkdown(hover.contents)).toContain('**helper**: a symbol fake-lsp knows');
    // The renderer the tooltip uses never makes elements of the server's HTML: it stays text.
    view.dispatch({ changes: { from: 0, insert: 'html_probe\n' } });
    w.server.client.sync();
    const probe = await w.server.client.request<unknown, Hover>('textDocument/hover', {
      textDocument: { uri },
      position: { line: 0, character: 3 },
    });
    const blocks = parseMarkdown(hoverMarkdown(probe.contents));
    expect(JSON.stringify(blocks)).toContain('<img src=x onerror=alert(1)>');
    // And only as raw text: no image or link node came out of it.
    expect(JSON.stringify(blocks)).not.toMatch(/"t":"(image|link)"/u);
    // A view without a plugin has no hover.
    expect(await hoverSource(new Buf('x').show(), 0)).toBeNull();
  });

  it('completes from the server once it serves the file', async () => {
    const w = await start();
    const view = mainView(w);
    const result = await editorCompletion(
      new CompletionContext(view.state, view.state.doc.length, true, view),
    );
    expect(result?.options.map((o) => o.label)).toEqual(expect.arrayContaining(['fake_alpha', 'helper']));
  });

  it('never makes elements of the HTML in completion and signature documentation', async () => {
    const w = await start();
    const view = mainView(w);
    const result = await editorCompletion(
      new CompletionContext(view.state, view.state.doc.length, true, view),
    );
    const alpha = result?.options.find((o) => o.label === 'fake_alpha');
    const info = typeof alpha?.info === 'function' ? await alpha.info(alpha) : null;
    const dom = info as HTMLElement;
    expect(dom.textContent).toContain('Offers alpha.');
    expect(dom.querySelectorAll('img, a, style, script')).toHaveLength(0);

    view.dispatch({ selection: { anchor: view.state.doc.toString().indexOf('helper()') + 7 } });
    expect(showSignatureHelp(view)).toBe(true);
    await until('the signature', () => view.dom.querySelector('.cm-lsp-signature-tooltip') !== null);
    const tip = view.dom.querySelector('.cm-lsp-signature-tooltip');
    expect(tip?.textContent).toContain('helper(a: u32)');
    expect(tip?.textContent).toContain('Offers alpha.');
    expect(tip?.querySelectorAll('img, a, style, script')).toHaveLength(0);
  });

  it('reduces documentation to escaped text', () => {
    expect(plainHtml('<p>a &lt;b&gt; <b onclick=x>c</b></p><script>bad()</script><p>d</p>')).toBe(
      'a &lt;b&gt; c<br>d',
    );
    expect(plainHtml('&lt;img src=x onerror=alert(1)&gt;')).toBe('&lt;img src=x onerror=alert(1)&gt;');
    expect(plainHtml('<svg/onload=alert(1)><iframe srcdoc="<script>1</script>">')).not.toMatch(/<(?!br>)/u);
  });

  it('jumps to a definition in another file by opening it', async () => {
    const w = await start();
    const view = mainView(w);
    view.dispatch({ selection: { anchor: view.state.doc.toString().indexOf('helper') + 1 } });
    expect(jumpToDefinition(view)).toBe(true);
    await until('the target', () => w.opened.length === 1);
    const uri = w.opened[0] ?? '';
    expect(uriPath(uri)?.toLowerCase()).toBe(join(dir, 'src', 'lib.rs').toLowerCase());
    const target = w.buffers.get(uriKey(uri))?.view as EditorView;
    await until('the cursor', () => target.state.selection.main.head > 0);
    expect(target.state.doc.lineAt(target.state.selection.main.head).number).toBe(1);
    expect(target.state.doc.lineAt(target.state.selection.main.head).text).toContain('pub fn helper');
  });

  it('lists the references of the word at the caret, in open and closed files', async () => {
    const w = await start();
    const view = mainView(w);
    view.dispatch({ selection: { anchor: view.state.doc.toString().indexOf('helper') + 1 } });
    const commands = view.state.facet(editorCommands)[0];
    expect(commands?.references()).toBe(true);
    expect(commands?.run.references(view)).toBe(true);
    await until('the places', () => w.references.some((r) => r.places !== null));
    expect(w.references[0]).toEqual({ symbol: 'helper', places: null });
    const places = w.references.find((r) => r.places !== null)?.places ?? [];
    expect(places.map((p) => [p.target.path, p.line])).toEqual(
      expect.arrayContaining([
        ['src/main.rs', expect.any(Number)],
        ['src/lib.rs', 1],
      ]),
    );
    const own = places.find((p) => p.target.path === 'src/lib.rs');
    expect((own?.columns[1] ?? 0) - (own?.columns[0] ?? 0)).toBe('helper'.length);
    expect(w.notes).toEqual([]);
  });

  it('renames across open and closed files after the preview, version-checked', async () => {
    const w = await start();
    const view = mainView(w);
    const at = view.state.doc.toString().indexOf('helper');
    await requestRename(w.features(), view, at, 'assist');
    expect(w.pending.map((p) => p.label)).toEqual(['Rename to assist']);
    expect(view.state.doc.toString()).toContain('let bad = assist();');
    expect(readFileSync(join(dir, 'src', 'lib.rs'), 'utf8')).toBe(LIB.replace('helper', 'assist'));
    expect(w.writes).toHaveLength(1);
    expect(w.writes[0]?.expected.tag).toBe(`${LIB.length}`);
  });

  it('writes nothing when the user cancels, and nothing when a file changed since the preview', async () => {
    const w = await start();
    w.approve = false;
    const view = mainView(w);
    await requestRename(w.features(), view, view.state.doc.toString().indexOf('helper'), 'assist');
    expect(view.state.doc.toString()).toBe(MAIN);
    expect(readFileSync(join(dir, 'src', 'lib.rs'), 'utf8')).toBe(LIB);

    // The closed file changed after the plan was made: the whole apply is refused.
    w.approve = true;
    const edit = await w.server.client.request<unknown, WorkspaceEdit>('textDocument/rename', {
      textDocument: { uri: fileUri(join(dir, 'src', 'main.rs')) },
      position: { line: 1, character: 14 },
      newName: 'assist',
    });
    const planned = await planEdit(edit, 'Rename', w.host);
    expect(planned.ok).toBe(true);
    if (!planned.ok) return;
    writeFileSync(join(dir, 'src', 'lib.rs'), `${LIB}// someone else\n`);
    const r = await applyPlan(planned.plan, w.host, 'lsp.edit');
    expect(r).toEqual({ applied: 0, refused: 'changed', failed: [] });
    expect(view.state.doc.toString()).toBe(MAIN);
    expect(w.writes).toEqual([]);
  });

  it('refuses a rename that touches a file outside the roots', async () => {
    const w = await start();
    const view = mainView(w);
    await requestRename(w.features(), view, view.state.doc.toString().indexOf('helper'), 'outside_the_roots');
    expect(w.pending).toHaveLength(1);
    expect(view.state.doc.toString()).toBe(MAIN);
    expect(readFileSync(join(dir, 'src', 'lib.rs'), 'utf8')).toBe(LIB);
    expect(w.writes).toEqual([]);
  });

  it('formats the document in place', async () => {
    const w = await start();
    const view = mainView(w);
    expect(formatDocument(view)).toBe(true);
    await until('the formatting', () => !view.state.doc.toString().includes('{   \n'));
    expect(view.state.doc.toString().startsWith('fn main() {\n')).toBe(true);
    expect(view.state.doc.toString().endsWith('}\n')).toBe(true);
  });

  it('offers quick fixes as a preview, and runs a command with its edit solicited', async () => {
    const w = await start();
    const view = mainView(w);
    await until('the diagnostics', () => w.problems.counts('p1').errors === 1);
    const bad = view.state.doc.toString().indexOf('bad');
    view.dispatch({ selection: { anchor: bad + 1 } });
    const seen: CodeAction[][] = [];
    const pickFix = {
      ...w.features(),
      pickAction: async (_v: EditorView, list: CodeAction[]) => (seen.push(list), list[0] ?? null),
    };
    expect(codeActionCommand(pickFix)(view)).toBe(true);
    await until('the fix', () => view.state.doc.toString().includes('let good = helper'));
    expect(seen[0]?.map((a) => a.title)).toEqual(['Replace `bad` with `good`', 'Insert a header comment']);
    expect(w.pending[0]?.label).toBe('Replace `bad` with `good`');

    // The second action is a command: the server asks for its edit while it runs.
    const command = seen[0]?.[1];
    if (!command) throw new Error('no command action');
    await runAction(w.features(), command);
    expect(view.state.doc.toString().startsWith('// header\n')).toBe(true);
    const state = await serverState(w);
    expect(state.answers.at(-1)).toMatchObject({ method: 'workspace/applyEdit', result: { applied: true } });
  });

  it('changes nothing for an unsolicited applyEdit', async () => {
    const w = await start(['--apply-edit-on-open']);
    const view = mainView(w);
    await until('the answer', () => port.sent.some((m) => m.includes('"applied":false')));
    expect(view.state.doc.toString()).toBe(MAIN);
    expect(w.pending).toEqual([]);
    const state = await serverState(w);
    expect(state.answers).toEqual([
      { method: 'workspace/applyEdit', result: expect.objectContaining({ applied: false }), error: null },
    ]);
  });

  it('sends an external showDocument to the link dialog and opens nothing by itself', async () => {
    const w = await start(['--show-document', 'https://example.com/docs']);
    await until('the link', () => w.external.length === 1);
    expect(w.external).toEqual(['https://example.com/docs']);
    expect(w.opened).toEqual([]);
  });

  it('keeps what the server asks to show for its Output, and puts nothing over the editor', async () => {
    const w = await start();
    const view = mainView(w);
    w.server.client.notification('fake/say', { type: 1, message: 'Failed to discover workspace' });
    await until('the message', () => w.server.messages.length === 1);
    expect(w.server.messages).toEqual([{ type: 1, text: 'Failed to discover workspace' }]);
    expect(view.dom.querySelector('.cm-panel, .cm-lsp-message')).toBeNull();
    expect(w.notes).toEqual([]);
  });

  it('restarts once by itself after a crash, then waits for Restart', async () => {
    const w = await start(['--crash-on-open'], []);
    const path = join(dir, 'src', 'main.rs');
    const buf = new Buf(MAIN);
    w.buffers.set(uriKey(fileUri(path)), buf);
    w.server.add(fileUri(path), 'rust', buf);
    await until('the crash', () => w.server.status === 'crashed');
    expect(port.starts).toBe(2);
    expect(w.server.error).toContain('exited with code 3');
    // The user's Restart starts it again (and its one automatic restart is available again).
    void w.server.restart();
    await until('the second crash', () => port.starts === 4 && w.server.status === 'crashed');
  });

  it('replaces a server that another session left running, without counting it as a crash', async () => {
    port = new FakeLspPort({ exe: exe ?? '', folder: dir, attachFirst: true });
    const statuses: string[] = [];
    const server = new LspServer('k', 'rust', { projectId: 'p1', worktreeId: null }, port.launchPreview(), {
      port: () => port,
      problems: new ProblemsStore(),
      resolve: async () => null,
      displayFile: async () => null,
      extensions: () => [],
      requests: { openFile: async () => false, openExternal: () => undefined },
      previewEdit: async () => ({ applied: false }),
      changed: (s) => statuses.push(s.status),
    });
    expect(await server.start()).toBe(true);
    expect(port.starts).toBe(2);
    expect(server.status).toBe('running');
    // The old server's exit was not this one's: no restart, no error.
    expect(statuses).toEqual(['starting', 'running']);
    expect(await server.client.request('fake/echo', { ok: 1 })).toEqual({ ok: 1 });
    await server.stop();
  });

  it('keeps the messages in order when the sends are slow', async () => {
    port = new FakeLspPort({
      exe: exe ?? '',
      folder: dir,
      sendDelay: (m) => (m.includes('didOpen') ? 120 : 1),
    });
    const order: string[] = [];
    const server = new LspServer('k', 'rust', { projectId: 'p1', worktreeId: null }, port.launchPreview(), {
      port: () => port,
      problems: new ProblemsStore(),
      resolve: async () => null,
      displayFile: async () => null,
      extensions: () => [],
      requests: { openFile: async () => false, openExternal: () => undefined },
      previewEdit: async () => ({ applied: false }),
      changed: () => undefined,
    });
    expect(await server.start()).toBe(true);
    const buf = new Buf('x'.repeat(1000));
    server.add(fileUri(join(dir, 'src', 'main.rs')), 'rust', buf);
    await server.client.request('fake/echo', { n: 1 });
    for (const m of port.sent) {
      const v = JSON.parse(m) as { method?: string };
      if (v.method) order.push(v.method);
    }
    expect(order).toEqual(['initialize', 'initialized', 'textDocument/didOpen', 'fake/echo']);
    await server.stop();
  });

  it('sends the whole text when a hidden tab comes back changed, and keeps its file open', async () => {
    const w = await start();
    const buf = w.buffers.get(uriKey(fileUri(join(dir, 'src', 'main.rs'))));
    if (!buf?.view) throw new Error('no buffer');
    await until('the diagnostics', () => w.problems.counts('p1').errors === 1);
    // The tab hides: the view goes, the file stays open on the server.
    const view = buf.view;
    buf.view = null;
    view.destroy();
    expect((await serverState(w)).open).toHaveLength(1);
    // The text changes without a view (a reload from disk), then the tab shows again.
    buf.apply({ changes: { from: 0, to: buf.state.doc.length, insert: 'fn clean() {}\n' } });
    buf.show();
    await until('the new diagnostics', () => w.problems.counts('p1').errors === 0);
    expect((await serverState(w)).open).toHaveLength(1);
  });

  it('ends cleanly on stop', async () => {
    const w = await start();
    await w.server.stop();
    expect(w.server.status).toBe('stopped');
    expect(port.sent.some((m) => m.includes('"method":"shutdown"'))).toBe(true);
    expect(port.sent.some((m) => m.includes('"method":"exit"'))).toBe(true);
  });
});
