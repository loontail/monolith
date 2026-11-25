// The Files panel by keys alone (files-editor.md 2.1, 2.2): the tree and the results are windowed,
// and the row that has the focus is always there, however far the keys walk.

import { afterEach, describe, expect, it } from 'vitest';
import { all, cleanup, click, press, settle, show } from '$lib/components/ui/dom';
import type { FsEntry, RootInfo, SearchLine, WsScope } from '$lib/ipc/bindings';
import type { FoundFile } from '$lib/workspace/find/merge';
import { FindSession } from '$lib/workspace/find/session.svelte';
import { NO_MARKS } from '$lib/workspace/treeMarks';
import { TreeState } from '$lib/workspace/treeState.svelte';
import FileTree from './FileTree.svelte';
import FindResults from './FindResults.svelte';

const ROOT = {
  id: 'r1',
  kind: 'project',
  name: 'p',
  path: 'C:\\src\\p',
  readOnly: false,
  isFile: false,
} as RootInfo;
const SCOPE: WsScope = { kind: 'project', id: 'p1' };

const entry = (name: string, isDir = false): FsEntry =>
  ({ name, isDir, size: 1, mtimeMs: 0, kind: 'code', link: null, ignored: false, hidden: false }) as FsEntry;

const at = () => (document.activeElement as HTMLElement | null)?.dataset ?? {};

afterEach(async () => {
  await cleanup();
});

describe('the tree by keys', () => {
  it('walks 200 rows of 300 with only the window and the focused row drawn', async () => {
    const files = Array.from({ length: 300 }, (_, i) => entry(`f${String(i).padStart(3, '0')}.rs`));
    const tree = new TreeState(
      ROOT.path,
      { fsList: async () => ({ status: 'ok', data: { entries: files, truncated: false } }) } as never,
      null,
    );
    tree.show(ROOT);
    show(FileTree as never, { tree, root: ROOT, scope: SCOPE, marks: NO_MARKS, onfind: () => {} });
    await settle();
    await click('[data-file-row="f000.rs"]');
    expect(at().fileRow).toBe('f000.rs');
    for (let i = 0; i < 200; i++) await press('ArrowDown');
    expect(at().fileRow).toBe('f200.rs');
    expect(all('[data-file-row]').length).toBeLessThan(60);
    await press('End');
    expect(at().fileRow).toBe('f299.rs');
    await press('Home');
    expect(at().fileRow).toBe('f000.rs');
    await press('ArrowDown', { shiftKey: true });
    expect([...tree.selected]).toEqual(['f000.rs', 'f001.rs']);
    await press('f');
    await press('2');
    expect(at().fileRow).toBe('f200.rs');
  }, 60_000);

  it('opens and closes folders with Right and Left, and keeps them across a new view', async () => {
    const tree = new TreeState(
      ROOT.path,
      {
        fsList: async (_root: string, path: string) => ({
          status: 'ok',
          data: {
            entries: path === '' ? [entry('src', true), entry('a.rs')] : [entry('main.rs')],
            truncated: false,
          },
        }),
      } as never,
      null,
    );
    tree.show(ROOT);
    show(FileTree as never, { tree, root: ROOT, scope: SCOPE, marks: NO_MARKS, onfind: () => {} });
    await settle();
    await click('[data-file-row="src"]');
    expect(all('[data-file-row]').map((el) => el.dataset.fileRow)).toEqual(['src', 'src/main.rs', 'a.rs']);
    await press('ArrowLeft');
    expect(all('[data-file-row]').map((el) => el.dataset.fileRow)).toEqual(['src', 'a.rs']);
    await press('ArrowRight');
    await press('ArrowRight');
    expect(at().fileRow).toBe('src/main.rs');
    await cleanup();
    show(FileTree as never, { tree, root: ROOT, scope: SCOPE, marks: NO_MARKS, onfind: () => {} });
    await settle();
    expect(all('[data-file-row]').map((el) => el.dataset.fileRow)).toEqual(['src', 'src/main.rs', 'a.rs']);
  });
});

describe('the results by keys', () => {
  function session(): FindSession {
    const s = new FindSession(ROOT.path, {
      api: {} as never,
      overlays: () => [],
      openPaths: () => [],
      editor: () => null,
      blocked: () => null,
      replaced: () => {},
      undone: () => {},
      remember: () => {},
    });
    s.setRoot(ROOT, SCOPE);
    const line = (n: number): SearchLine => ({
      line: n,
      preview: `let size = ${n};`,
      previewStart: 0,
      cutBefore: false,
      matches: [{ start: 4, end: 8 }],
    });
    const files: FoundFile[] = Array.from({ length: 40 }, (_, i) => ({
      path: `src/m${String(i).padStart(2, '0')}.rs`,
      version: { size: 1, mtimeMs: 0, tag: 't', sha256: 's' },
      lines: Array.from({ length: 10 }, (_, j) => line(j + 1)),
      context: [],
      overlay: false,
      guarded: false,
      lossy: false,
    }));
    s.query = 'size';
    s.files = files;
    s.status = 'done';
    s.ran = { root: ROOT, options: s.options() };
    return s;
  }

  it('walks 200 rows of 440, folds, dismisses and goes back to the field', async () => {
    const s = session();
    let back: string | undefined | null = null;
    show(FindResults as never, {
      session: s,
      root: ROOT,
      marks: NO_MARKS,
      onquery: (letter?: string) => (back = letter),
      onreplaceall: () => {},
    });
    await settle();
    (document.querySelector('[data-find-results] [role="tree"]') as HTMLElement).focus();
    await settle();
    expect(at().rowKey).toBe('f:src/m00.rs');
    for (let i = 0; i < 200; i++) await press('ArrowDown');
    // 200 rows on: the 19th file's row (11 rows a file).
    expect(at().rowKey).toBe('l:src/m18.rs\n2');
    expect(all('[data-row-key]').length).toBeLessThan(60);
    await press('ArrowLeft');
    expect(at().rowKey).toBe('f:src/m18.rs');
    await press('ArrowLeft');
    expect(s.collapsed.has('src/m18.rs')).toBe(true);
    await press('ArrowRight');
    expect(s.collapsed.has('src/m18.rs')).toBe(false);
    await press('ArrowDown');
    await press('Delete');
    expect(s.dismissed.has('src/m18.rs\n1')).toBe(true);
    expect(at().rowKey).toBe('l:src/m18.rs\n2');
    await press('Escape');
    expect(back).toBeUndefined();
    await press('x');
    expect(back).toBe('x');
  }, 60_000);
});
