import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FsEntry, RootInfo, WsScope } from '$lib/ipc/bindings';
import { notConnected, useRuntime, runtime } from '$lib/runtime';
import type { Runtime } from '$lib/runtime/ports';
import { useWorkspace, workspaceBindings, type WorkspaceApi } from '$lib/workspace';
import { draftKind, draftProblem, kindOf, MAX_DOCUMENT_BYTES, NotText, readDraft } from './drafts';
import { appendMention, atQuery, mention, mentionPath, pickMention } from './mentions';
import {
  chatMentions,
  folderMatches,
  inside,
  listFolder,
  projectMentions,
  splitQuery,
  worktreeMentions,
} from './mentionSource';

describe('the @ picker (W3-06b)', () => {
  it('finds the query at the caret', () => {
    expect(atQuery('look at @src/ma', 15)).toEqual({ start: 8, query: 'src/ma' });
    expect(atQuery('@', 1)).toEqual({ start: 0, query: '' });
    expect(atQuery('mail me@example.com', 19)).toBeNull();
    expect(atQuery('see @a b', 8)).toBeNull();
    expect(atQuery('(@"My', 5)).toEqual({ start: 1, query: 'My' });
  });

  it('inserts @path, quoted when it holds a space, and replaces the query only', () => {
    expect(pickMention('read @src/ma please', 12, 5, 'src/main.rs')).toEqual({
      text: 'read @src/main.rs please',
      caret: 18,
    });
    expect(mention('C:\\My Docs\\a.md')).toBe('@"C:\\My Docs\\a.md"');
    expect(mentionPath('C:\\src\\app\\crates\\a.rs', 'C:\\src\\app')).toBe('crates/a.rs');
    expect(mentionPath('D:\\x\\a.rs', 'C:\\src\\app')).toBe('D:\\x\\a.rs');
    expect(appendMention('', 'a.rs')).toBe('@a.rs ');
    expect(appendMention('fix this', 'a.rs')).toBe('fix this @a.rs ');
  });

  const root = { id: 'r1', kind: 'project', name: 'app', path: 'C:\\app' } as RootInfo;
  const entry = (name: string, isDir = false): FsEntry =>
    ({
      name,
      isDir,
      size: 0,
      mtimeMs: 0,
      kind: 'code',
      link: null,
      ignored: name === 'target',
      hidden: false,
    }) as FsEntry;
  const listed: string[] = [];
  const queried: [string, boolean][] = [];
  const fake = {
    ...workspaceBindings,
    wsRoots: async () => ({ status: 'ok', data: [root] }),
    fsList: async (_root: string, path: string) => {
      listed.push(path);
      const entries =
        path === 'src'
          ? [entry('main.rs'), entry('lib.rs')]
          : [entry('src', true), entry('target', true), entry('README.md')];
      return { status: 'ok', data: { entries, truncated: false } };
    },
    wsQuickOpen: async (_root: string, query: string, _limit: number, dirs: boolean) => {
      queried.push([query, dirs]);
      return {
        status: 'ok',
        data: {
          items: [
            { path: 'src/main.rs', isDir: false, positions: [] },
            { path: 'src', isDir: true, positions: [] },
          ],
          indexed: 2,
          complete: true,
          truncated: false,
        },
      };
    },
  } as unknown as WorkspaceApi;

  afterEach(() => {
    useWorkspace(workspaceBindings);
    useRuntime(notConnected);
    listed.length = 0;
    queried.length = 0;
  });

  it('asks the index, and lists folders', async () => {
    useWorkspace(fake);
    expect(splitQuery('src/ma')).toEqual({ folder: 'src', prefix: 'ma' });
    expect(splitQuery('../x')).toEqual({ folder: '', prefix: 'x' });
    expect((await listFolder({ kind: 'chat', id: 'c1' }, '')).map((m) => m.path)).toEqual([
      'src/',
      'README.md',
    ]);
    expect((await listFolder({ kind: 'chat', id: 'c1' }, 'src/m')).map((m) => m.path)).toEqual([
      'src/main.rs',
    ]);
    listed.length = 0;
    // The index, fuzzy over files and folders (W4-05).
    expect((await chatMentions('c1').suggest('mai')).map((m) => [m.path, m.from])).toEqual([
      ['src/main.rs', 'index'],
      ['src/', 'index'],
    ]);
    expect(await projectMentions('p1').suggest('./src')).toHaveLength(2);
    expect(queried).toEqual([
      ['mai', true],
      ['src', true],
    ]);
    // The top level, and a picked folder's contents, come from a listing.
    const scope = { kind: 'chat', id: 'c1' } as const;
    expect((await folderMatches(scope, '')).map((m) => m.path)).toEqual(['src/', 'README.md']);
    expect((await folderMatches(scope, 'src/')).map((m) => [m.path, m.from])).toEqual([
      ['src/main.rs', 'folder'],
      ['src/lib.rs', 'folder'],
    ]);
    expect(listed).toEqual(['', 'src']);
    expect(queried).toHaveLength(2);
  });

  it('lists the folder when the index cannot answer', async () => {
    useWorkspace({
      ...fake,
      wsQuickOpen: async () => ({ status: 'error', error: { kind: 'refused', code: 'denied', message: '' } }),
    } as unknown as WorkspaceApi);
    expect((await projectMentions('p1').suggest('READ')).map((m) => [m.path, m.from])).toEqual([
      ['README.md', 'folder'],
    ]);
  });

  it('lists the picked worktree’s folder in New chat: the place its chat runs in', async () => {
    const scopes: WsScope[] = [];
    const tree = { ...root, id: 'w1', kind: 'worktree', path: 'C:\\trees\\aspen' } as RootInfo;
    const cwd = { ...root, id: 'w1-app', kind: 'chatCwd', path: 'C:\\trees\\aspen\\app' } as RootInfo;
    const roots: string[] = [];
    useWorkspace({
      ...fake,
      wsRoots: async (scope: WsScope) => {
        scopes.push(scope);
        return { status: 'ok', data: [tree, cwd] };
      },
      fsList: async (id: string, path: string) => {
        roots.push(id);
        return fake.fsList(id, path);
      },
    } as unknown as WorkspaceApi);
    expect((await worktreeMentions('wt1').suggest('')).map((m) => m.path)).toEqual(['src/', 'README.md']);
    expect(scopes).toEqual([{ kind: 'worktree', id: 'wt1' }]);
    // A project below the repository's top: its folder inside the worktree, not the worktree's top.
    expect(roots).toEqual(['w1-app']);
  });

  it('asks the index only, never the chat’s CLI (F7), also for a running chat', async () => {
    useWorkspace(fake);
    useRuntime({ ...runtime(), available: true } as Runtime);
    expect('fileSuggestions' in notConnected.sessions).toBe(false);
    expect((await chatMentions('c1').suggest('ma')).map((m) => [m.path, m.from])).toEqual([
      ['src/main.rs', 'index'],
      ['src/', 'index'],
    ]);
    expect(queried).toEqual([['ma', true]]);
  });

  it('lists nothing outside the folder: no path with account or organization ids (F7)', async () => {
    // What V1's `file_suggestions` answered beside the project's files.
    const synced = 'C:\\p\\claude\\skills\\synced\\org-11111111\\acct-22222222\\pptx\\SKILL.md';
    const item = (path: string) => ({ path, isDir: false, positions: [] });
    useWorkspace({
      ...fake,
      wsQuickOpen: async () => ({
        status: 'ok',
        data: {
          items: [
            item(synced),
            item('/etc/x'),
            item('..\\other\\a.rs'),
            item('\\\\srv\\s\\a'),
            item('src/a.rs'),
          ],
          indexed: 5,
          complete: true,
          truncated: false,
        },
      }),
    } as unknown as WorkspaceApi);
    const got = await chatMentions('c1').suggest('skill');
    expect(got.map((m) => m.path)).toEqual(['src/a.rs']);
    expect(JSON.stringify(got)).not.toMatch(/11111111|22222222/u);
    expect([inside('src\\a.rs'), inside('C:a'), inside(''), inside('a/../b')]).toEqual([
      true,
      false,
      false,
      false,
    ]);
  });

  it('lists the folder while the index has nothing yet', async () => {
    let asked = 0;
    useWorkspace({
      ...fake,
      wsQuickOpen: async () => {
        asked += 1;
        return { status: 'ok', data: { items: [], indexed: 0, complete: false, truncated: false } };
      },
    } as unknown as WorkspaceApi);
    vi.useFakeTimers();
    const got = chatMentions('c1').suggest('read');
    await vi.runAllTimersAsync();
    vi.useRealTimers();
    expect(asked).toBeGreaterThan(1);
    expect((await got).map((m) => [m.path, m.from])).toEqual([['README.md', 'folder']]);
  });
});

describe('document attachments (W3-06b)', () => {
  it('PDFs and text files attach beside images; others do not', () => {
    expect(draftKind({ name: 'a.png', type: 'image/png' })).toEqual({
      kind: 'image',
      mediaType: 'image/png',
    });
    expect(draftKind({ name: 'r.pdf', type: 'application/pdf' })).toEqual({
      kind: 'pdf',
      mediaType: 'application/pdf',
    });
    expect(draftKind({ name: 'r.pdf', type: '' })).toEqual({ kind: 'pdf', mediaType: 'application/pdf' });
    expect(draftKind({ name: 'd.json', type: 'application/json' })).toEqual({
      kind: 'text',
      mediaType: 'application/json',
    });
    expect(draftKind({ name: 'main.rs', type: '' })).toEqual({ kind: 'text', mediaType: 'text/plain' });
    expect(draftKind({ name: 'n.md', type: 'text/markdown' })).toEqual({
      kind: 'text',
      mediaType: 'text/markdown',
    });
    expect(draftKind({ name: 'x.exe', type: 'application/x-msdownload' })).toBeNull();
    expect(draftKind({ name: 'x.zip', type: '' })).toBeNull();
    expect(kindOf({ mediaType: 'application/pdf' })).toBe('pdf');
  });

  it('checks sizes, counts and the total', () => {
    expect(draftProblem({ name: 'r.pdf', type: 'application/pdf', size: 1000 }, 0, 0)).toBeNull();
    expect(draftProblem({ name: 'r.pdf', type: 'application/pdf', size: MAX_DOCUMENT_BYTES + 1 }, 0, 0)).toBe(
      'size',
    );
    expect(draftProblem({ name: 'a.png', type: 'image/png', size: 6 * 1024 * 1024 }, 0, 0)).toBe('size');
    expect(draftProblem({ name: 'r.pdf', type: 'application/pdf', size: 10 }, 10, 0)).toBe('count');
    expect(
      draftProblem({ name: 'r.pdf', type: 'application/pdf', size: 9 * 1024 * 1024 }, 3, 25 * 1024 * 1024),
    ).toBe('total');
    expect(draftProblem({ name: 'x.bin', type: '', size: 1 }, 0, 0)).toBe('type');
  });

  it('a PDF is read as application/pdf data without a preview; text must be UTF-8', async () => {
    const file = (name: string, type: string, bytes: number[]) => ({
      name,
      type,
      size: bytes.length,
      arrayBuffer: async () => new Uint8Array(bytes).buffer,
    });
    const pdf = await readDraft(file('r.pdf', 'application/pdf', [0x25, 0x50, 0x44, 0x46]));
    expect(pdf).toMatchObject({
      name: 'r.pdf',
      mediaType: 'application/pdf',
      dataBase64: 'JVBERg==',
      url: '',
    });
    const json = await readDraft(file('d.json', '', [0x7b, 0x7d]));
    expect(json).toMatchObject({ mediaType: 'application/json', dataBase64: 'e30=' });
    await expect(readDraft(file('l.txt', 'text/plain', [0xe9, 0x74]))).rejects.toBeInstanceOf(NotText);
  });
});
