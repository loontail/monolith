import { EditorState, Text } from '@codemirror/state';
import { afterEach, describe, expect, it } from 'vitest';
import type { FileVersion, TextMeta } from '$lib/ipc/bindings';
import type { TabTarget } from '$lib/layout/strip';
import { useOs } from '$lib/platform';
import { applyPlan, bufferChanges, type EditHost, type Resolved, planEdit } from './edits';
import { clientPhrases, placesOf } from './features';
import { servedLanguage } from './languages';
import { displayOf, itemOf, ProblemsStore } from './problems.svelte';
import { applyTextEdits, lineStarts, offsetAt, ResponseError } from './protocol';
import { serverRequests, UNSOLICITED } from './requests';
import { fileUri, joinPath, uriKey, uriPath, within } from './uri';

describe('file URIs', () => {
  it('writes and reads Windows paths', () => {
    expect(fileUri('C:\\work\\a b#1.rs')).toBe('file:///C:/work/a%20b%231.rs');
    expect(uriPath('file:///C:/work/a%20b%231.rs')).toBe('C:\\work\\a b#1.rs');
    expect(uriPath('file:///c%3A/work/a%20b%231.rs')).toBe('C:\\work\\a b#1.rs');
    expect(fileUri('\\\\srv\\share\\x.rs')).toBe('file://srv/share/x.rs');
    expect(uriPath('file://srv/share/x.rs')).toBe('\\\\srv\\share\\x.rs');
    expect(uriPath('https://example.com/x')).toBeNull();
  });

  it('compares every spelling of one file as the same', () => {
    const keys = ['file:///C:/Work/Main.rs', 'file:///c%3A/work/main.rs', 'file:///c:/WORK/main.rs'].map(
      uriKey,
    );
    expect(new Set(keys).size).toBe(1);
    expect(uriKey('untitled:x')).toBe('untitled:x');
    expect(joinPath('C:\\proj', 'src/main.rs')).toBe('C:\\proj\\src\\main.rs');
    expect(within('C:\\proj', 'c:\\PROJ\\x')).toBe(true);
    expect(within('C:\\proj', 'C:\\project2\\x')).toBe(false);
  });
});

describe('languages', () => {
  it('maps files to the catalog language and the LSP id', () => {
    expect(servedLanguage('main.rs')).toEqual({ language: 'rust', languageId: 'rust' });
    expect(servedLanguage('App.tsx')).toEqual({ language: 'typescript', languageId: 'typescriptreact' });
    expect(servedLanguage('tool.sh')).toEqual({ language: 'shell', languageId: 'shellscript' });
    expect(servedLanguage('tsconfig.json')).toEqual({ language: 'jsonc', languageId: 'jsonc' });
    expect(servedLanguage('README')).toBeNull();
    expect(servedLanguage('photo.png')).toBeNull();
  });
});

describe('LSP positions', () => {
  it('count UTF-16 units and end lines at CRLF, LF and CR', () => {
    const text = 'a😀b\r\nsecond\rthird';
    const starts = lineStarts(text);
    expect(starts).toEqual([0, 6, 13]);
    expect(offsetAt(text, starts, { line: 0, character: 3 })).toBe(3);
    // Past the end of a line stays on the line, before its break.
    expect(offsetAt(text, starts, { line: 0, character: 99 })).toBe(4);
    expect(text.slice(offsetAt(text, starts, { line: 2, character: 2 }))).toBe('ird');
    expect(offsetAt(text, starts, { line: 9, character: 0 })).toBe(text.length);
  });

  it('apply to raw text with CRLF and refuse overlaps', () => {
    const text = 'let a = 1;\r\nlet b = a;\r\n';
    const out = applyTextEdits(text, [
      { range: { start: { line: 1, character: 8 }, end: { line: 1, character: 9 } }, newText: 'z' },
      { range: { start: { line: 0, character: 4 }, end: { line: 0, character: 5 } }, newText: 'z' },
    ]);
    expect(out).toBe('let z = 1;\r\nlet b = z;\r\n');
    expect(() =>
      applyTextEdits(text, [
        { range: { start: { line: 0, character: 0 }, end: { line: 0, character: 6 } }, newText: '' },
        { range: { start: { line: 0, character: 4 }, end: { line: 0, character: 5 } }, newText: 'z' },
      ]),
    ).toThrow();
  });

  it('map onto the editor’s document (one break per line)', () => {
    const doc = Text.of(['let a = 1;', 'let b = a;', '']);
    const changes = bufferChanges(doc, [
      { range: { start: { line: 0, character: 4 }, end: { line: 0, character: 5 } }, newText: 'z\r\ny' },
    ]);
    expect(changes).toEqual([{ from: 4, to: 5, insert: 'z\ny' }]);
    expect(
      bufferChanges(doc, [
        { range: { start: { line: 1, character: 0 }, end: { line: 0, character: 0 } }, newText: '' },
      ]),
    ).toBeNull();
  });

  it('that are not edits change nothing, whatever a server sent in their place', () => {
    const doc = Text.of(['let a = 1;', '']);
    const at = { line: 0, character: 0 };
    const good = { range: { start: at, end: at }, newText: 'x' };
    expect(bufferChanges(doc, [good])).toEqual([{ from: 0, to: 0, insert: 'x' }]);
    const bad: unknown[] = [
      [{ newText: 'x' }],
      [null],
      [good, undefined],
      ['x'],
      [{ range: {}, newText: 'x' }],
      [{ range: { start: at }, newText: 'x' }],
      [{ range: { start: at, end: { line: -1, character: 0 } }, newText: 'x' }],
      [{ range: { start: { line: 0.5, character: 0 }, end: at }, newText: 'x' }],
      [{ range: { start: { line: '0', character: 0 }, end: at }, newText: 'x' }],
      [{ range: { start: at, end: at } }],
      [{ range: { start: at, end: at }, newText: 7 }],
      { length: 1 },
      'edits',
    ];
    for (const edits of bad) expect(bufferChanges(doc, edits as never), JSON.stringify(edits)).toBeNull();
  });
});

// ---- The edit plan ----

function host(
  files: Record<string, { text: string; lossy?: boolean; readOnly?: boolean; outside?: boolean }>,
) {
  const disk = new Map(Object.entries(files));
  const writes: { path: string; text: string }[] = [];
  const meta = (lossy = false) => ({ encoding: 'utf-8', bom: false, lossy }) as unknown as TextMeta;
  const tag = (path: string) => (disk.has(path) ? `t${disk.get(path)?.text.length}` : null);
  const h: EditHost & { writes: typeof writes; disk: typeof disk } = {
    writes,
    disk,
    resolve: async (uri): Promise<Resolved | null> => {
      const path = uriPath(uri)?.replace('C:\\proj\\', '').replaceAll('\\', '/') ?? '';
      if (path.startsWith('..') || uri.includes('outside')) return null;
      return {
        target: { scope: { kind: 'project', id: 'p' }, base: 'C:\\proj', path } as TabTarget,
        rootId: 'r',
        display: path,
      };
    },
    buffer: () => null,
    syncedVersion: () => null,
    read: async (_root, path) => {
      const f = disk.get(path);
      if (!f) return null;
      const version: FileVersion = { size: f.text.length, mtimeMs: 0, tag: tag(path) ?? '', sha256: null };
      return { text: f.text, version, meta: meta(f.lossy), writable: !f.readOnly };
    },
    tags: async (_root, paths) => paths.map(tag),
    write: async (_root, path, text, _m, expected) => {
      if (tag(path) !== expected.tag) return 'conflict';
      writes.push({ path, text });
      disk.set(path, { text });
      return null;
    },
  };
  return h;
}

const at = (line: number, from: number, to: number, newText: string) => ({
  range: { start: { line, character: from }, end: { line, character: to } },
  newText,
});

describe('edits from a server', () => {
  it('become a plan whose files show before and after', async () => {
    const h = host({ 'a.rs': { text: 'one\r\ntwo\r\n' } });
    const r = await planEdit(
      { changes: { 'file:///C:/proj/a.rs': [at(1, 0, 3, 'TWO'), at(0, 0, 3, 'ONE')] } },
      'Rename',
      h,
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.plan.count).toBe(2);
    expect(r.plan.files[0]?.preview).toEqual([
      { line: 1, before: 'one', after: 'ONE' },
      { line: 2, before: 'two', after: 'TWO' },
    ]);
    expect(h.writes).toEqual([]);
    const applied = await applyPlan(r.plan, h, 'lsp.edit');
    expect(applied).toEqual({ applied: 1, refused: null, failed: [] });
    expect(h.writes).toEqual([{ path: 'a.rs', text: 'ONE\r\nTWO\r\n' }]);
  });

  it('are refused whole when one file is outside the roots', async () => {
    const h = host({ 'a.rs': { text: 'x' } });
    const r = await planEdit(
      {
        changes: { 'file:///C:/proj/a.rs': [at(0, 0, 1, 'y')], 'file:///C:/outside.txt': [at(0, 0, 0, 'x')] },
      },
      'Rename',
      h,
    );
    expect(r).toEqual({ ok: false, reason: 'outsideRoots', uri: 'file:///C:/outside.txt' });
    expect(h.writes).toEqual([]);
  });

  it('are refused for file operations, read-only and lossy files, and malformed edits', async () => {
    const h = host({
      'a.rs': { text: 'x' },
      'ro.rs': { text: 'x', readOnly: true },
      'bin.rs': { text: 'x', lossy: true },
    });
    const reason = async (edit: Parameters<typeof planEdit>[0]) => {
      const r = await planEdit(edit, 'x', h);
      return r.ok ? null : r.reason;
    };
    expect(
      await reason({
        documentChanges: [{ kind: 'rename', oldUri: 'file:///C:/proj/a.rs', newUri: 'file:///C:/proj/b.rs' }],
      }),
    ).toBe('fileOperations');
    expect(await reason({ changes: { 'file:///C:/proj/ro.rs': [at(0, 0, 1, 'y')] } })).toBe('readOnly');
    expect(await reason({ changes: { 'file:///C:/proj/bin.rs': [at(0, 0, 1, 'y')] } })).toBe('readOnly');
    expect(await reason({ changes: { 'file:///C:/proj/gone.rs': [at(0, 0, 1, 'y')] } })).toBe('unreadable');
    expect(await reason({ changes: { 'file:///C:/proj/a.rs': [at(0, 1, 0, 'y')] } })).toBe('badEdits');
    expect(await reason({ changes: {} })).toBe('empty');
    expect(await reason({ changes: { 'https://example.com': [at(0, 0, 0, 'x')] } })).toBe('outsideRoots');
    expect(h.writes).toEqual([]);
  });

  it('apply nothing when a file changed since the preview', async () => {
    const h = host({ 'a.rs': { text: 'one' }, 'b.rs': { text: 'two' } });
    const r = await planEdit(
      {
        changes: {
          'file:///C:/proj/a.rs': [at(0, 0, 3, 'ONE')],
          'file:///C:/proj/b.rs': [at(0, 0, 3, 'TWO')],
        },
      },
      'Rename',
      h,
    );
    if (!r.ok) throw new Error('planned');
    h.disk.set('b.rs', { text: 'changed meanwhile' });
    expect(await applyPlan(r.plan, h, 'lsp.edit')).toEqual({ applied: 0, refused: 'changed', failed: [] });
    expect(h.writes).toEqual([]);
  });
});

// ---- Server requests ----

describe('requests from the server', () => {
  const previews: string[] = [];
  const opened: string[] = [];
  const links: string[] = [];
  const messages: string[] = [];
  const make = (solicited: string | null) =>
    serverRequests({
      rootUri: 'file:///C:/proj',
      folderName: 'proj',
      solicited: () => solicited,
      preview: async (_edit, label) => {
        previews.push(label);
        return { applied: true };
      },
      openFile: async (uri) => {
        opened.push(uri);
        return !uri.includes('outside');
      },
      openExternal: (uri) => void links.push(uri),
      showMessage: (_t, m) => void messages.push(m),
    });

  it('answer an unsolicited applyEdit with applied: false', async () => {
    const edit = { edit: { changes: { 'file:///C:/proj/a.rs': [] } } };
    expect(await make(null)('workspace/applyEdit', edit)).toEqual({
      applied: false,
      failureReason: UNSOLICITED,
    });
    expect(previews).toEqual([]);
    expect(await make('Extract function')('workspace/applyEdit', { ...edit, label: undefined })).toEqual({
      applied: true,
    });
    expect(previews).toEqual(['Extract function']);
  });

  it('never pick an action, never open an address by themselves', async () => {
    const h = make(null);
    expect(
      await h('window/showMessageRequest', { type: 2, message: 'Reload?', actions: [{ title: 'Yes' }] }),
    ).toBeNull();
    expect(messages).toEqual(['Reload?']);
    expect(await h('window/showDocument', { uri: 'https://example.com', external: true })).toEqual({
      success: false,
    });
    expect(links).toEqual(['https://example.com']);
    expect(await h('window/showDocument', { uri: 'file:///C:/proj/a.rs' })).toEqual({ success: true });
    expect(await h('window/showDocument', { uri: 'file:///C:/outside.txt' })).toEqual({ success: false });
    expect(await h('window/showDocument', { uri: 'javascript:alert(1)' })).toEqual({ success: false });
    expect(opened).toEqual(['file:///C:/proj/a.rs', 'file:///C:/outside.txt']);
  });

  it('answer configuration neutrally and refuse the rest', async () => {
    const h = make(null);
    expect(await h('workspace/configuration', { items: [{ section: 'a' }, { section: 'b' }] })).toEqual([
      null,
      null,
    ]);
    expect(await h('workspace/workspaceFolders', null)).toEqual([{ uri: 'file:///C:/proj', name: 'proj' }]);
    expect(await h('client/registerCapability', {})).toBeNull();
    await expect(h('some/unknown', {})).rejects.toBeInstanceOf(ResponseError);
  });
});

// ---- Problems ----

describe('problems', () => {
  const source = (key: string, projectId = 'p') => ({
    key,
    name: 'rust-analyzer',
    projectId,
    folder: 'C:\\proj',
    resolve: async () => null,
  });

  it('list a project’s files, errors first, and clear with their server', () => {
    const store = new ProblemsStore();
    const diag = (line: number, severity: number) => ({
      range: { start: { line, character: 2 }, end: { line, character: 5 } },
      severity,
      message: 'm',
      code: 'E1',
      source: 'rustc',
    });
    store.publish(source('a'), 'file:///C:/proj/src/z.rs', [diag(1, 2)]);
    store.publish(source('a'), 'file:///c%3A/proj/src/a.rs', [diag(3, 2), diag(0, 1)]);
    store.publish(source('b', 'other'), 'file:///C:/other/x.rs', [diag(0, 1)]);
    expect(store.forProject('p').map((f) => f.display)).toEqual(['src\\a.rs', 'src\\z.rs']);
    expect(store.forProject('p')[0]?.items.map((i) => [i.line, i.col, i.severity])).toEqual([
      [1, 3, 1],
      [4, 3, 2],
    ]);
    expect(store.counts('p')).toEqual({ errors: 1, warnings: 2, others: 0 });
    expect(store.raw('file:///C:/proj/src/a.rs')).toHaveLength(2);
    store.publish(source('a'), 'file:///C:/proj/src/a.rs', []);
    expect(store.forProject('p').map((f) => f.name)).toEqual(['z.rs']);
    store.clear('a');
    expect(store.forProject('p')).toEqual([]);
    expect(store.counts('other').errors).toBe(1);
  });

  it('keep the server’s text short and paths relative to its folder', () => {
    expect(
      itemOf({
        range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } },
        message: 'x'.repeat(3000),
      }).message,
    ).toHaveLength(2001);
    expect(displayOf('file:///C:/proj/src/a.rs', 'C:\\proj')).toBe('src\\a.rs');
    expect(displayOf('file:///C:/elsewhere/a.rs', 'C:\\proj')).toBe('C:\\elsewhere\\a.rs');
  });
});

// ---- References ----

describe('references', () => {
  const at = (line: number, from: number, toLine: number, to: number) => ({
    start: { line, character: from },
    end: { line: toLine, character: to },
  });

  it('are the places in the folder’s roots, in the server’s order, each file resolved once', async () => {
    const asked: string[] = [];
    const resolve = async (uri: string): Promise<TabTarget | null> => {
      asked.push(uri);
      const path = uriPath(uri);
      if (!path || !within('C:\\proj', path)) return null;
      return {
        scope: { kind: 'project', id: 'p' },
        base: 'C:\\proj',
        path: path.slice('C:\\proj\\'.length).replaceAll('\\', '/'),
      };
    };
    const places = await placesOf(
      [
        { uri: 'file:///C:/proj/src/lib.rs', range: at(1, 3, 1, 9) },
        // Outside the folder's roots: the guard does not resolve it.
        { uri: 'file:///C:/elsewhere/x.rs', range: at(0, 0, 0, 1) },
        { uri: 'file:///C:/proj/main.rs', range: at(0, 12, 0, 18) },
        { uri: 'file:///C:/proj/src/lib.rs', range: at(0, 7, 0, 13) },
        // Over two lines: only its start column is kept.
        { uri: 'file:///C:/proj/main.rs', range: at(4, 2, 5, 1) },
      ],
      resolve,
    );
    expect(places.map((p) => [p.target.path, p.line, p.columns])).toEqual([
      ['src/lib.rs', 2, [3, 9]],
      ['main.rs', 1, [12, 18]],
      ['src/lib.rs', 1, [7, 13]],
      ['main.rs', 5, [2, 2]],
    ]);
    expect(asked).toEqual([
      'file:///C:/proj/src/lib.rs',
      'file:///C:/elsewhere/x.rs',
      'file:///C:/proj/main.rs',
    ]);
  });

  it('are listed up to 2000', async () => {
    const many = Array.from({ length: 2500 }, (_, i) => ({
      uri: 'file:///C:/proj/a.rs',
      range: at(i, 0, i, 1),
    }));
    const target: TabTarget = { scope: { kind: 'project', id: 'p' }, base: 'C:\\proj', path: 'a.rs' };
    expect(await placesOf(many, async () => target)).toHaveLength(2000);
  });
});

// ---- lsp-client's own words ----

describe('what lsp-client says itself', () => {
  it('is said in the app’s words', () => {
    const state = EditorState.create({ extensions: clientPhrases() });
    expect(state.phrase('Find definition failed')).toBe('Go to definition failed');
    expect(state.phrase('Formatting request failed')).toBe('Format failed');
    expect(state.phrase('Signature request failed')).toBe('Signature help failed');
    expect(state.phrase('close')).toBe('Close');
  });
});

describe('file URIs on macOS and Linux', () => {
  afterEach(() => useOs(null));

  it('are the absolute path, encoded, and come back as it', () => {
    useOs('macos');
    expect(fileUri('/Users/u/my proj/src/main.rs')).toBe('file:///Users/u/my%20proj/src/main.rs');
    expect(uriPath('file:///Users/u/my%20proj/src/main.rs')).toBe('/Users/u/my proj/src/main.rs');
    // A backslash is a character of a name there.
    expect(uriPath(fileUri('/tmp/a\\b.rs'))).toBe('/tmp/a\\b.rs');
    expect(uriPath('file://server/share/x')).toBeNull();
    expect(uriPath('file://localhost/tmp/x')).toBe('/tmp/x');
  });

  it('compare without case on macOS and with it on Linux', () => {
    useOs('macos');
    expect(uriKey('file:///Users/U/Proj/')).toBe(uriKey('file:///users/u/proj'));
    expect(within('/Users/u/proj', '/users/U/PROJ/src/x.rs')).toBe(true);
    expect(within('/Users/u/proj', '/Users/u/project2/x')).toBe(false);
    expect(joinPath('/Users/u/proj/', 'src/main.rs')).toBe('/Users/u/proj/src/main.rs');
    useOs('linux');
    expect(uriKey('file:///home/U/x')).not.toBe(uriKey('file:///home/u/x'));
    expect(within('/home/u/proj', '/home/u/PROJ/x')).toBe(false);
    expect(within('/', '/etc/x')).toBe(true);
  });
});
