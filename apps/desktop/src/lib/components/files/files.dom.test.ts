// The Files panel by keys alone: the tree and the results are windowed,
// and the row that has the focus is always there, however far the keys walk.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { $, all, cleanup, click, press, settle, show, trusted } from '@monolith/design-system/dom';
import type { FsEntry, RootInfo, SearchLine, WsScope } from '$lib/ipc/bindings';
import { targetId } from '$lib/layout/strip';
import { layout } from '$lib/stores';
import { useWorkspace, workspaceBindings, type WorkspaceApi } from '$lib/workspace';
import { filesPanel } from '$lib/workspace/filesPanel.svelte';
import { remember } from '$lib/workspace/find/history';
import type { FoundFile } from '$lib/workspace/find/merge';
import { FindSession } from '$lib/workspace/find/session.svelte';
import { NO_MARKS } from '$lib/workspace/treeMarks';
import { TreeState } from '$lib/workspace/treeState.svelte';
import FileTree from './FileTree.svelte';
import FindField from './FindField.svelte';
import FindResults from './FindResults.svelte';
import ResultList from './ResultList.svelte';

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

  it('opens a folder a file’s header asked for, with the folders above it, and goes to it', async () => {
    const listing: Record<string, FsEntry[]> = {
      '': [entry('apps', true), entry('a.rs')],
      apps: [entry('desktop', true)],
      'apps/desktop': [entry('src', true), entry('main.ts')],
      'apps/desktop/src': [entry('lib.ts')],
    };
    const tree = new TreeState(
      ROOT.path,
      {
        fsList: async (_root: string, path: string) => ({
          status: 'ok',
          data: { entries: listing[path] ?? [], truncated: false },
        }),
      } as never,
      null,
    );
    tree.show(ROOT);
    // Asked before the tree shows: the panel opens on it (New chat's, here).
    layout.closePanel();
    filesPanel.showFolder(ROOT.path, 'apps/desktop');
    show(FileTree as never, { tree, root: ROOT, scope: SCOPE, marks: NO_MARKS, onfind: () => {} });
    await settle();
    await settle();
    expect(all('[data-file-row]').map((el) => el.dataset.fileRow)).toEqual([
      'apps',
      'apps/desktop',
      'apps/desktop/src',
      'apps/desktop/main.ts',
      'a.rs',
    ]);
    expect([...tree.selected]).toEqual(['apps/desktop']);
    expect(at().fileRow).toBe('apps/desktop');
    expect(filesPanel.revealing).toBeNull();
    expect(layout.column).toEqual({ id: 'files', open: true });
    // Another root's folder waits for its own tree.
    filesPanel.showFolder('D:\\other', 'x');
    await settle();
    expect(filesPanel.revealing).not.toBeNull();
    filesPanel.revealing = null;
  });
});

describe('the tree by the mouse', () => {
  it('selects a row as the button goes down and opens it on the click; one of several stays with them till then', async () => {
    const tree = new TreeState(
      ROOT.path,
      {
        fsList: async () => ({
          status: 'ok',
          data: { entries: [entry('a.rs'), entry('b.rs'), entry('c.rs')], truncated: false },
        }),
      } as never,
      null,
    );
    tree.show(ROOT);
    show(FileTree as never, { tree, root: ROOT, scope: SCOPE, marks: NO_MARKS, onfind: () => {} });
    await settle();
    const row = (name: string) => $(`[data-file-row="${name}"]`);
    const opened = (name: string) =>
      layout.allTabs.some((tab) => tab.kind === 'file' && tab.target?.path === name);
    const down = () =>
      new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, pointerType: 'mouse' });
    try {
      row('b.rs').dispatchEvent(down());
      await settle();
      expect([[...tree.selected], tree.focused, opened('b.rs')]).toEqual([['b.rs'], 'b.rs', false]);
      row('b.rs').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
      await settle();
      expect(opened('b.rs')).toBe(true);
      // With Ctrl several; a press on one of them keeps them all, for a drag, till its click.
      await click(row('c.rs'), { ctrlKey: true });
      expect([...tree.selected].sort()).toEqual(['b.rs', 'c.rs']);
      row('b.rs').dispatchEvent(down());
      await settle();
      expect([...tree.selected].sort()).toEqual(['b.rs', 'c.rs']);
      row('b.rs').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
      await settle();
      expect([...tree.selected]).toEqual(['b.rs']);
    } finally {
      layout.forceClose(layout.allTabs.filter((tab) => tab.kind === 'file').map((tab) => tab.id));
    }
  });
});

describe('the first showing', () => {
  it('waits unseen for its listing and the active file’s folders, then is scrolled once', async () => {
    let answer: () => void = () => {};
    const deep = new Promise<void>((done) => (answer = done));
    const listing: Record<string, FsEntry[]> = {
      '': [entry('src', true), ...Array.from({ length: 40 }, (_, i) => entry(`f${i}.rs`))],
      src: [entry('deep', true)],
      'src/deep': [entry('x.rs')],
    };
    const tree = new TreeState(
      ROOT.path,
      {
        fsList: async (_root: string, path: string) => {
          if (path === 'src/deep') await deep;
          return { status: 'ok', data: { entries: listing[path] ?? [], truncated: false } };
        },
      } as never,
      null,
    );
    // Where it was left, and the file on screen two folders down.
    tree.scrollTop = 140;
    const target = { scope: SCOPE, base: ROOT.path, path: 'src/deep/x.rs' };
    layout.open({ id: targetId('file', target), kind: 'file', title: 'x.rs', target });
    tree.show(ROOT);
    show(FileTree as never, { tree, root: ROOT, scope: SCOPE, marks: NO_MARKS, onfind: () => {} });
    await settle();
    const scroller = $('[data-tree-top]');
    expect([scroller.getAttribute('aria-busy'), scroller.classList.contains('opacity-0')]).toEqual([
      'true',
      true,
    ]);
    expect(scroller.scrollTop).toBe(0);
    answer();
    await settle();
    await settle();
    expect([scroller.hasAttribute('aria-busy'), scroller.dataset.treeSettled]).toEqual([false, 'true']);
    expect([...tree.selected]).toEqual(['src/deep/x.rs']);
    // Once: where it was left, then up to the file's row, which was above that view.
    expect(scroller.scrollTop).toBe(2 * 28);
    layout.forceClose([targetId('file', target)]);
  });
});

describe('a file the panel is asked to show', () => {
  function nested() {
    const tree = new TreeState(
      ROOT.path,
      {
        fsList: async (_root: string, path: string) => ({
          status: 'ok',
          data: {
            entries:
              path === ''
                ? [entry('docs', true), entry('a.rs')]
                : path === 'docs'
                  ? [entry('img', true)]
                  : [entry('chart.png')],
            truncated: false,
          },
        }),
      } as never,
      null,
    );
    tree.show(ROOT);
    show(FileTree as never, { tree, root: ROOT, scope: SCOPE, marks: NO_MARKS, onfind: () => {} });
    return tree;
  }

  it('opens its folders, is selected and takes the focus', async () => {
    const tree = nested();
    await settle();
    filesPanel.reveal({ scope: SCOPE, base: 'c:\\SRC\\p', path: 'docs/img/chart.png' });
    await settle();
    expect(all('[data-file-row]').map((el) => el.dataset.fileRow)).toEqual([
      'docs',
      'docs/img',
      'docs/img/chart.png',
      'a.rs',
    ]);
    expect([...tree.selected]).toEqual(['docs/img/chart.png']);
    expect(at().fileRow).toBe('docs/img/chart.png');
    expect(filesPanel.revealing).toBeNull();
  });

  it('in another folder is not this tree’s', async () => {
    const tree = nested();
    await settle();
    filesPanel.reveal({ scope: SCOPE, base: 'C:\\src\\other', path: 'docs/img/chart.png' });
    await settle();
    expect(all('[data-file-row]').map((el) => el.dataset.fileRow)).toEqual(['docs', 'a.rs']);
    expect(tree.selected.has('docs/img/chart.png')).toBe(false);
    expect(filesPanel.revealing).not.toBeNull();
    filesPanel.revealing = null;
  });

  it('of more than a moment ago is dropped, so no tree shown later jumps to it', async () => {
    const tree = nested();
    await settle();
    filesPanel.revealing = {
      base: 'c:\\SRC\\p',
      path: 'docs/img/chart.png',
      folder: false,
      at: Date.now() - 60_000,
    };
    await settle();
    expect(all('[data-file-row]').map((el) => el.dataset.fileRow)).toEqual(['docs', 'a.rs']);
    expect(tree.selected.has('docs/img/chart.png')).toBe(false);
    expect(filesPanel.revealing).toBeNull();
  });
});

describe('git’s marks in the tree', () => {
  it('colour the rows the disk lists and add none, and a row git calls deleted is read again', async () => {
    let there = ['a.rs', 'b.rs', 'stale.rs'];
    let lists = 0;
    const tree = new TreeState(
      ROOT.path,
      {
        fsList: async () => {
          lists++;
          return { status: 'ok', data: { entries: there.map((n) => entry(n)), truncated: false } };
        },
      } as never,
      null,
    );
    tree.show(ROOT);
    await settle();
    // Gone from the disk without a word from the watcher; git says so of it and of a file never listed.
    there = ['a.rs', 'b.rs'];
    const marks = {
      ...NO_MARKS,
      empty: false,
      letter: (p: string) =>
        p.endsWith('a.rs') ? ('M' as const) : /(gone|stale)\.rs$/u.test(p) ? ('D' as const) : null,
    };
    const before = lists;
    show(FileTree as never, { tree, root: ROOT, scope: SCOPE, marks, onfind: () => {} });
    await settle();
    expect(lists).toBe(before + 1);
    expect(all('[data-file-row]').map((el) => el.dataset.fileRow)).toEqual(['a.rs', 'b.rs']);
    expect(all('[data-file-row] [data-status]').map((el) => el.dataset.status)).toEqual(['M']);
  });
});

describe('the tree’s Delete', () => {
  /** A folder of these files, and the core's Recycle Bin. */
  function folderOf(names: string[]) {
    const there = [...names];
    const trashed: string[][] = [];
    useWorkspace({
      ...workspaceBindings,
      fsTrash: async (_root: string, paths: string[]) => {
        trashed.push(paths);
        for (const p of paths) there.splice(there.indexOf(p), 1);
        return { status: 'ok', data: null };
      },
    } as unknown as WorkspaceApi);
    const tree = new TreeState(
      ROOT.path,
      {
        fsList: async () => ({
          status: 'ok',
          data: { entries: there.map((n) => entry(n)), truncated: false },
        }),
      } as never,
      null,
    );
    tree.show(ROOT);
    show(FileTree as never, { tree, root: ROOT, scope: SCOPE, marks: NO_MARKS, onfind: () => {} });
    return { trashed, there, tree };
  }

  const confirm = async () => {
    const button = all('[role="alertdialog"] button').find(
      (b) => b.textContent?.trim() === 'Move to the Recycle Bin',
    );
    if (!button) throw new Error('no question');
    button.focus();
    await trusted(button);
    await settle();
  };

  afterEach(() => {
    useWorkspace(workspaceBindings);
    layout.forceClose(layout.tabs.map((t) => t.id));
  });

  it('gives the focus on when another program deletes the focused file', async () => {
    const { there, tree } = folderOf(['a.rs', 'b.rs', 'c.rs']);
    await settle();
    await click('[data-file-row="b.rs"]');
    there.splice(there.indexOf('b.rs'), 1);
    await tree.list('', true);
    await settle();
    expect(at().fileRow).toBe('c.rs');
    // Elsewhere, the focus stays where the user put it.
    const outside = document.createElement('button');
    document.body.append(outside);
    outside.focus();
    there.splice(there.indexOf('c.rs'), 1);
    await tree.list('', true);
    await settle();
    expect(document.activeElement).toBe(outside);
    outside.remove();
  });

  it('gives the focus to the row that takes the place of the one that went, else the one before', async () => {
    const { trashed } = folderOf(['a.rs', 'b.rs', 'c.rs']);
    await settle();
    await click('[data-file-row="b.rs"]');
    await press('Delete');
    await confirm();
    expect(trashed).toEqual([['b.rs']]);
    expect(at().fileRow).toBe('c.rs');
    await press('Delete');
    await confirm();
    expect(at().fileRow).toBe('a.rs');
    await press('ArrowDown');
    expect(at().fileRow).toBe('a.rs');
  });

  it('keeps the panel on screen when the file on screen goes', async () => {
    folderOf(['a.rs', 'b.rs']);
    await settle();
    const target = (path: string) => ({ scope: SCOPE, base: ROOT.path, path });
    layout.open({
      id: targetId('file', target('a.rs')),
      kind: 'file',
      title: 'a.rs',
      target: target('a.rs'),
    });
    layout.open({ id: 'git:p1', kind: 'git', title: '', projectId: 'p1' });
    const b = targetId('file', target('b.rs'));
    layout.open({ id: b, kind: 'file', title: 'b.rs', target: target('b.rs') });
    expect(layout.active.id).toBe(b);
    await click('[data-file-row="b.rs"]');
    await press('Delete');
    await confirm();
    expect(layout.tabs.some((t) => t.id === b)).toBe(false);
    expect(layout.active.id).toBe(targetId('file', target('a.rs')));
  });

  it('leaves out what agents read as they start, and offers no Rename or Delete for it', async () => {
    const { trashed } = folderOf(['.mcp.json', 'a.rs']);
    await settle();
    await click('[data-file-row=".mcp.json"]');
    await press('Delete');
    expect(all('[role="alertdialog"]')).toHaveLength(0);
    await press('F2');
    expect(all('[data-tree-edit]')).toHaveLength(0);
    expect(trashed).toEqual([]);
  });
});

describe('the tree’s rename', () => {
  afterEach(() => useWorkspace(workspaceBindings));

  it('keeps the name being typed on a press in its row beside it, and the row its ground', async () => {
    const renamed: string[][] = [];
    useWorkspace({
      ...workspaceBindings,
      fsRename: async (_root: string, from: string, to: string) => {
        renamed.push([from, to]);
        return { status: 'ok', data: null };
      },
    } as unknown as WorkspaceApi);
    const tree = new TreeState(
      ROOT.path,
      {
        fsList: async () => ({ status: 'ok', data: { entries: [entry('a.rs')], truncated: false } }),
      } as never,
      null,
    );
    tree.show(ROOT);
    show(FileTree as never, { tree, root: ROOT, scope: SCOPE, marks: NO_MARKS, onfind: () => {} });
    await settle();
    await click('[data-file-row="a.rs"]');
    await press('F2');
    const row = $('[data-tree-edit]');
    const field = $('[data-tree-edit] [data-inline-input]') as HTMLInputElement;
    expect(document.activeElement).toBe(field);
    expect(row.getAttribute('aria-selected')).toBe('true');
    field.value = 'b';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    // Past the moment in which the field takes back a focus that a closing menu gave away.
    await new Promise((done) => setTimeout(done, 350));
    // A press the page does not take moves the focus to the row it is in, as the browser does.
    const box = $('[data-tree-edit] [data-name-box]');
    const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 });
    box.dispatchEvent(down);
    if (!down.defaultPrevented) row.focus();
    box.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
    await settle();
    expect(renamed).toEqual([]);
    expect(document.activeElement).toBe(field);
    expect(field.value).toBe('b');
    expect($('[data-tree-edit]').getAttribute('aria-selected')).toBe('true');
  });
});

describe('the tree’s questions', () => {
  const NAME = 'invoice\u202etxt.exe';
  const SHOWN = 'invoice⟨U+202E⟩txt.exe';

  function tree(): TreeState {
    const tree = new TreeState(
      ROOT.path,
      {
        fsList: async (_root: string, path: string) => ({
          status: 'ok',
          data: {
            entries: path === '' ? [entry('pay\u200bments', true), entry(NAME)] : [],
            truncated: false,
          },
        }),
      } as never,
      null,
    );
    tree.show(ROOT);
    show(FileTree as never, { tree, root: ROOT, scope: SCOPE, marks: NO_MARKS, onfind: () => {} });
    return tree;
  }

  /** What the question says under its title. */
  const question = () =>
    document.querySelector('[role="alertdialog"] [data-dialog-description]')?.textContent ?? null;

  it('names in Delete what the row shows, its hidden characters as tokens', async () => {
    tree();
    await settle();
    await click(`[data-file-row="${NAME}"]`);
    await press('Delete');
    expect(question()).toBe(SHOWN);
  });

  it('names in Move the file and the folder as their rows show them', async () => {
    tree();
    await settle();
    const row = $(`[data-file-row="${NAME}"]`);
    const folder = $('[data-file-row="pay\u200bments"]');
    HTMLElement.prototype.setPointerCapture = () => undefined;
    const from = document.elementsFromPoint;
    document.elementsFromPoint = () => [folder];
    try {
      const pointer = (type: string, x: number) =>
        row.dispatchEvent(
          new PointerEvent(type, { bubbles: true, button: 0, clientX: x, clientY: x, pointerId: 1 }),
        );
      pointer('pointerdown', 0);
      pointer('pointermove', 20);
      pointer('pointerup', 20);
      await settle();
    } finally {
      document.elementsFromPoint = from;
    }
    expect(question()).toBe(`${SHOWN} moves into pay⟨U+200B⟩ments.`);
  });
});

describe('the tree’s drag', () => {
  /** A disk of these folders (a name ending in `/` is a folder), and the core's moves on it. */
  function treeOf(disk: Record<string, string[]>, open: string[] = []) {
    const renamed: string[][] = [];
    const trashed: string[][] = [];
    const emptied: { moved: string[]; folders: string[] }[] = [];
    const take = (path: string) => {
      const parent = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
      const name = path.slice(parent.length ? parent.length + 1 : 0);
      const list = disk[parent] ?? [];
      const at = list.findIndex((n) => n.replace(/\/$/u, '') === name);
      const [was] = at >= 0 ? list.splice(at, 1) : [];
      return { parent, name, dir: was?.endsWith('/') ?? false };
    };
    useWorkspace({
      ...workspaceBindings,
      fsRename: async (_root: string, from: string, to: string) => {
        renamed.push([from, to]);
        const { dir } = take(from);
        const parent = to.includes('/') ? to.slice(0, to.lastIndexOf('/')) : '';
        (disk[parent] ??= []).push(`${to.slice(parent.length ? parent.length + 1 : 0)}${dir ? '/' : ''}`);
        return { status: 'ok', data: null };
      },
      fsTrash: async (_root: string, paths: string[]) => {
        trashed.push(paths);
        for (const p of paths) take(p);
        return { status: 'ok', data: null };
      },
      fsRemoveEmptied: async (_root: string, moved: string[], folders: string[]) => {
        emptied.push({ moved, folders });
        let gone = 0;
        for (const f of [...folders].sort((a, b) => b.length - a.length))
          if ((disk[f] ?? []).length === 0) {
            take(f);
            gone += 1;
          }
        return { status: 'ok', data: gone };
      },
    } as unknown as WorkspaceApi);
    const tree = new TreeState(
      ROOT.path,
      {
        fsList: async (_root: string, path: string) => ({
          status: 'ok',
          data: {
            entries: (disk[path] ?? []).map((n) => entry(n.replace(/\/$/u, ''), n.endsWith('/'))),
            truncated: false,
          },
        }),
      } as never,
      null,
    );
    for (const p of open) tree.open.add(p);
    tree.show(ROOT);
    show(FileTree as never, { tree, root: ROOT, scope: SCOPE, marks: NO_MARKS, onfind: () => {} });
    return { tree, renamed, trashed, emptied };
  }

  const realPoint = document.elementsFromPoint;
  const realCapture = HTMLElement.prototype.setPointerCapture;
  /** What the pointer is over: a row by its path, '' the tree's empty part, null outside it. */
  let under: string | null = null;

  beforeEach(() => {
    HTMLElement.prototype.setPointerCapture = () => undefined;
    document.elementsFromPoint = () => {
      if (under === null) return [document.body];
      if (under === '') return [$('[data-tree-top]')];
      return [$(`[data-file-row="${under}"]`)];
    };
  });

  afterEach(() => {
    document.elementsFromPoint = realPoint;
    HTMLElement.prototype.setPointerCapture = realCapture;
    under = null;
    useWorkspace(workspaceBindings);
    layout.forceClose(layout.tabs.map((t) => t.id));
  });

  const pointer = (el: EventTarget, type: string, x: number) =>
    el.dispatchEvent(
      new PointerEvent(type, { bubbles: true, button: 0, clientX: x, clientY: x, pointerId: 1 }),
    );

  /** Presses a row and drags it over `over`; `drop` lets it go there. */
  async function drag(path: string, over: string | null, drop = true): Promise<void> {
    const row = $(`[data-file-row="${path}"]`);
    pointer(row, 'pointerdown', 0);
    under = over;
    pointer(document, 'pointermove', 30);
    await settle();
    if (drop) {
      pointer(document, 'pointerup', 30);
      await settle();
    }
  }

  const dialog = () => document.querySelector<HTMLElement>('[data-move-dialog]');
  const clash = () => document.querySelector<HTMLElement>('[data-clash-dialog]');
  const answer = async (label: string) => {
    // Its name: its words without the keys it shows.
    const button = all('[data-move-dialog] button, [data-clash-dialog] button').find(
      (b) => b.textContent?.trim().replace(/\s*Enter$/u, '') === label,
    );
    if (!button) throw new Error(`no ${label}`);
    await trusted(button);
    await settle();
  };

  it('marks the folder a drop goes into and what is in it, and Esc ends it with nothing moved', async () => {
    const { renamed } = treeOf({ '': ['docs/', 'a.rs'], docs: ['n.md'] }, ['docs']);
    await settle();
    await drag('a.rs', 'docs/n.md', false);
    expect(all('[data-drop]').map((el) => `${el.dataset.fileRow}:${el.dataset.drop}`)).toEqual([
      'docs:target',
      'docs/n.md:inside',
      'a.rs:moving',
    ]);
    expect($('[data-drag-label]').textContent?.trim()).toBe('a.rs');
    document.body.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
    );
    await settle();
    expect(all('[data-drop]')).toEqual([]);
    expect(all('[data-drag-label]')).toEqual([]);
    pointer(document, 'pointerup', 30);
    await settle();
    expect(dialog()).toBeNull();
    expect(renamed).toEqual([]);
    // The release was no click; the next one is.
    await new Promise((r) => setTimeout(r, 0));
    await click('[data-file-row="a.rs"]');
    expect([...new Set(all('[aria-selected="true"]').map((el) => el.dataset.fileRow))]).toEqual(['a.rs']);
  });

  it('does not drop a folder into itself, below itself or where it is', async () => {
    const { renamed } = treeOf({ '': ['src/', 'a.rs'], src: ['in/', 'x.rs'], 'src/in': [] }, ['src']);
    await settle();
    for (const over of ['src', 'src/in', 'src/x.rs']) {
      await drag('src', over);
      expect(all('[data-drop="target"]')).toEqual([]);
      expect(dialog()).toBeNull();
    }
    // A file onto a file of its own folder: where it is.
    await drag('a.rs', '');
    expect(dialog()).toBeNull();
    expect(renamed).toEqual([]);
  });

  it('drops onto the top folder, and the open tab goes with the file', async () => {
    const { renamed, tree } = treeOf({ '': ['docs/', 'a.rs'], docs: ['n.md'] }, ['docs']);
    await settle();
    const target = (path: string) => ({ scope: SCOPE, base: ROOT.path, path });
    layout.open({
      id: targetId('file', target('docs/n.md')),
      kind: 'file',
      title: 'n.md',
      target: target('docs/n.md'),
    });
    await drag('docs/n.md', '', false);
    expect(all('[data-drop-top]')).toHaveLength(1);
    pointer(document, 'pointerup', 30);
    await settle();
    expect(dialog()?.querySelector('[data-dialog-description]')?.textContent).toBe(
      'n.md moves into the top folder.',
    );
    await answer('Move');
    expect(renamed).toEqual([['docs/n.md', 'n.md']]);
    expect(layout.tabs.find((t) => t.kind === 'file')?.target?.path).toBe('n.md');
    expect(tree.selected.has('n.md')).toBe(true);
  });

  it('opens a closed folder it rests on', async () => {
    const { tree } = treeOf({ '': ['docs/', 'a.rs'], docs: ['n.md'] });
    await settle();
    await drag('a.rs', 'docs', false);
    expect(tree.open.has('docs')).toBe(false);
    await new Promise((r) => setTimeout(r, 750));
    await settle();
    expect(tree.open.has('docs')).toBe(true);
    pointer(document, 'pointerup', 30);
    await settle();
  });

  it('asks to replace the files of the same name there, and Replace replaces them', async () => {
    const { renamed, trashed, tree } = treeOf({ '': ['docs/', 'a.rs', 'b.rs'], docs: ['A.rs'] });
    await settle();
    await click('[data-file-row="a.rs"]');
    await click('[data-file-row="b.rs"]', { ctrlKey: true });
    expect([...tree.selected]).toEqual(['a.rs', 'b.rs']);
    await drag('a.rs', 'docs');
    expect(dialog()).toBeNull();
    expect(clash()?.textContent).toContain('Replace 1 file?');
    expect(all('[data-clash-names] li').map((li) => li.textContent?.trim())).toEqual(['A.rs']);
    // Replace is the answer Enter gives: it has the focus, and says so.
    expect(document.activeElement?.textContent?.replace(/\s+/gu, ' ').trim()).toBe('Replace Enter');
    await answer('Replace');
    expect(trashed).toEqual([['docs/A.rs']]);
    expect(renamed).toEqual([
      ['a.rs', 'docs/A.rs'],
      ['b.rs', 'docs/b.rs'],
    ]);
    expect([...tree.selected]).toEqual(['docs/A.rs', 'docs/b.rs']);
  });

  it('moves nothing when the question is cancelled', async () => {
    const { renamed, trashed } = treeOf({ '': ['docs/', 'a.rs'], docs: ['a.rs'] });
    await settle();
    await drag('a.rs', 'docs');
    await answer('Cancel');
    expect(clash()).toBeNull();
    expect([renamed, trashed]).toEqual([[], []]);
  });

  it('merges a folder into the one of its name, and the emptied one goes', async () => {
    const { renamed, trashed, emptied, tree } = treeOf(
      {
        '': ['in/', 'out/'],
        in: ['lib/'],
        'in/lib': ['x.rs', 'new.rs'],
        out: ['lib/'],
        'out/lib': ['x.rs', 'own.rs'],
      },
      ['in', 'out'],
    );
    await settle();
    await drag('in/lib', 'out');
    expect(all('[data-clash-names] li').map((li) => li.textContent?.trim())).toEqual(['lib/x.rs']);
    await answer('Replace');
    expect(renamed).toEqual([
      ['in/lib/new.rs', 'out/lib/new.rs'],
      ['in/lib/x.rs', 'out/lib/x.rs'],
    ]);
    // The old file to the Recycle Bin; the folder whose contents all went is removed by the core
    // while it is empty (never the folder that was there, never to the bin).
    expect(trashed).toEqual([['out/lib/x.rs']]);
    expect(emptied).toEqual([{ moved: ['in/lib'], folders: ['in/lib'] }]);
    expect(tree.folders.get('in')?.entries.map((e) => e.name)).toEqual([]);
  });

  it('keeps where it is what cannot replace what is there', async () => {
    const { renamed } = treeOf({ '': ['a/'], a: ['a/'], 'a/a': [] }, ['a']);
    await settle();
    await drag('a/a', '');
    expect(clash()).toBeNull();
    expect(dialog()?.querySelector('[data-clash-kept]')?.textContent).toContain('a stays where it is');
    const move = all('[data-move-dialog] button').find((b) => b.textContent?.trim() === 'Move');
    expect((move as HTMLButtonElement | undefined)?.disabled).toBe(true);
    expect(renamed).toEqual([]);
  });
});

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
  s.query = 'size';
  s.files = Array.from({ length: 40 }, (_, i) => found(`src/m${String(i).padStart(2, '0')}.rs`));
  s.status = 'done';
  s.ran = { root: ROOT, options: s.options() };
  return s;
}

const line = (n: number): SearchLine => ({
  line: n,
  preview: `let size = ${n};`,
  previewStart: 0,
  cutBefore: false,
  matches: [{ start: 4, end: 8 }],
});

const found = (path: string, lines = 10): FoundFile => ({
  path,
  version: { size: 1, mtimeMs: 0, tag: 't', sha256: 's' },
  lines: Array.from({ length: lines }, (_, j) => line(j + 1)),
  context: [],
  overlay: false,
  guarded: false,
  lossy: false,
});

const results = (s: FindSession, onreplaceall = () => {}) =>
  show(FindResults as never, { session: s, root: ROOT, marks: NO_MARKS, onquery: () => {}, onreplaceall });

describe('the results by keys', () => {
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

  it('goes back to the query when the last result is dismissed', async () => {
    const s = session();
    s.files = [found('a.rs', 1)];
    let back = 0;
    show(FindResults as never, {
      session: s,
      root: ROOT,
      marks: NO_MARKS,
      onquery: () => back++,
      onreplaceall: () => {},
    });
    await settle();
    (document.querySelector('[data-find-results] [role="tree"]') as HTMLElement).focus();
    await settle();
    await press('ArrowDown');
    expect(at().rowKey).toBe('l:a.rs\n1');
    await press('Delete');
    expect(at().rowKey).toBeUndefined();
    expect(back).toBe(1);
  });

  it('gives the focus on when a change on disk drops the focused file', async () => {
    const s = session();
    s.files = [found('a.rs', 2), found('b.rs', 2)];
    results(s);
    await settle();
    (document.querySelector('[data-find-results] [role="tree"]') as HTMLElement).focus();
    await settle();
    await press('ArrowDown');
    expect(at().rowKey).toBe('l:a.rs\n1');
    // The file matches no more: it leaves the list.
    s.files = [found('b.rs', 2)];
    await settle();
    expect(at().rowKey).toBe('f:b.rs');
  });

  it('replaces one focused row after another with Ctrl Shift 1', async () => {
    const s = session();
    s.files = [found('a.rs', 3)];
    s.showReplace = true;
    s.replacement = 'n';
    s.ran = { root: ROOT, options: s.options() };
    s.replace = async (plan) => {
      const gone = plan.disk.flatMap((f) => f.lines);
      s.files = s.files.flatMap((f) => {
        const lines = f.lines.filter((l) => !gone.includes(l.line));
        return lines.length > 0 ? [{ ...f, lines }] : [];
      });
    };
    let back = 0;
    show(FindResults as never, {
      session: s,
      root: ROOT,
      marks: NO_MARKS,
      onquery: () => back++,
      onreplaceall: () => {},
    });
    await settle();
    (document.querySelector('[data-find-results] [role="tree"]') as HTMLElement).focus();
    await settle();
    await press('ArrowDown');
    expect(at().rowKey).toBe('l:a.rs\n1');
    await press('1', { ctrlKey: true, shiftKey: true, code: 'Digit1' });
    await settle();
    expect(at().rowKey).toBe('l:a.rs\n2');
    await press('1', { ctrlKey: true, shiftKey: true, code: 'Digit1' });
    await settle();
    expect(at().rowKey).toBe('l:a.rs\n3');
    await press('1', { ctrlKey: true, shiftKey: true, code: 'Digit1' });
    await settle();
    expect(s.files).toEqual([]);
    expect(back).toBe(1);
  });
});

describe('the results by the mouse and as they stream', () => {
  it('replaces all by its keys only as the button would', async () => {
    const s = session();
    let asked = 0;
    results(s, () => asked++);
    (document.querySelector('[data-find-results] [role="tree"]') as HTMLElement).focus();
    await settle();
    await press('Enter', { ctrlKey: true, altKey: true });
    expect(asked).toBe(0);
    s.showReplace = true;
    s.status = 'running';
    await press('Enter', { ctrlKey: true, altKey: true });
    expect(asked).toBe(0);
    s.status = 'done';
    await press('Enter', { ctrlKey: true, altKey: true });
    expect(asked).toBe(1);
  });

  it('runs a note’s action once per click', async () => {
    const s = session();
    s.files = [found('a.rs', 1)];
    s.status = 'stopped';
    let runs = 0;
    s.run = async () => void runs++;
    results(s);
    await settle();
    await click('[data-find-note="stopped"] [data-find-note-action]');
    expect(runs).toBe(1);
  });

  it('draws a match line from its first character, as its context lines', async () => {
    const s = session();
    s.files = [
      { ...found('a.rs', 1), context: [{ line: 2, text: 'let other = 2;' }] },
      { ...found('b.rs', 0), lines: [{ ...line(7), cutBefore: true }] },
    ];
    s.context = true;
    s.ran = { root: ROOT, options: s.options() };
    results(s);
    await settle();
    const text = (selector: string) => $(selector).querySelector('span.flex-1')?.textContent;
    expect(text('[data-find-line="1"]')).toBe('let size = 1;');
    expect(text('[data-find-context="2"]')).toBe('let other = 2;');
    // A line that starts further in leads with the ellipsis every cut has, right against its words.
    expect(text('[data-find-line="7"]')).toBe('…let size = 7;');
  });

  it('shows what a file’s name, a found line or a line around it hides as tokens', async () => {
    const s = session();
    const hidden = { ...line(3), preview: 'let size = 1; /*\u202e } if (admin) { */' };
    const around = { line: 4, text: 'let ok = 1; /*\u202e } if (admin) { */' };
    s.files = [{ ...found('src/invoice\u202etxt.rs', 0), lines: [hidden], context: [around] }];
    s.context = true;
    s.ran = { root: ROOT, options: s.options() };
    results(s);
    await settle();
    expect($('[data-find-file="src/invoice\u202etxt.rs"]').textContent).toContain('invoice⟨U+202E⟩txt.rs');
    const text = (selector: string) => $(selector).querySelector('span.flex-1')?.textContent;
    expect(text('[data-find-line="3"]')).toBe('let size = 1; /*⟨U+202E⟩ } if (admin) { */');
    expect(text('[data-find-context="4"]')).toBe('let ok = 1; /*⟨U+202E⟩ } if (admin) { */');
  });

  it('keeps the row with the focus in place when a batch comes in above it at the top', async () => {
    // happy-dom lays nothing out: every element is as high as a panel.
    const high = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight');
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 600 });
    try {
      const s = session();
      results(s);
      await settle();
      const list = document.querySelector('[data-find-results] [role="tree"]') as HTMLElement;
      list.focus();
      await settle();
      for (let i = 0; i < 3; i++) await press('ArrowDown');
      expect(at().rowKey).toBe('l:src/m00.rs\n3');
      expect(list.scrollTop).toBe(0);
      // A file that sorts first: its row and its 10 lines go above.
      s.files = [found('a/early.rs'), ...s.files];
      await settle();
      expect(list.scrollTop).toBe(28 + 10 * 24);
      expect(at().rowKey).toBe('l:src/m00.rs\n3');
      // Without the focus or the pointer, at the top, they come in above as they are.
      s.current = null;
      (document.activeElement as HTMLElement | null)?.blur();
      list.scrollTop = 0;
      list.dispatchEvent(new Event('scroll'));
      await settle();
      s.files = [found('a/earlier.rs'), ...s.files];
      await settle();
      expect(list.scrollTop).toBe(0);
    } finally {
      if (high) Object.defineProperty(HTMLElement.prototype, 'clientHeight', high);
    }
  });
});

describe('References', () => {
  afterEach(() => {
    filesPanel.refs = null;
  });

  it('has Git’s letter on a file row, and its back row goes back', async () => {
    const target = { scope: SCOPE, base: ROOT.path, path: 'src/a.rs' };
    filesPanel.refs = {
      symbol: 'size',
      status: 'ready',
      items: [{ target, line: 3, columns: [4, 8], text: 'let size = 1;' }],
      retry: null,
    };
    const marks = {
      ...NO_MARKS,
      empty: false,
      letter: (p: string) => (p.endsWith('a.rs') ? ('M' as const) : null),
    };
    let back = 0;
    show(ResultList as never, { list: 'references', projectId: 'p1', marks, onback: () => back++ });
    await settle();
    expect(all('[data-references] [data-status]').map((el) => el.dataset.status)).toEqual(['M']);
    await click('[data-list-back]');
    expect(back).toBe(1);
  });
});

describe('the field', () => {
  const field = (s: FindSession) =>
    show(FindField as never, {
      session: s,
      projectId: 'p1',
      onfirst: () => {},
      onleave: () => {},
      onreplaceall: () => {},
    });

  it('keeps the tree where it stands on a click in the field: its chips come with text', async () => {
    const s = session();
    s.query = '';
    field(s);
    await settle();
    ($('[data-find-query]') as HTMLInputElement).focus();
    await settle();
    // The toggles are inside the field; nothing under it yet.
    expect(all('[data-find] [data-field-toggle]').length).toBeGreaterThan(0);
    expect(all('[data-find-chips]')).toHaveLength(0);
    s.query = 'size';
    await settle();
    expect(all('[data-find-chips]')).toHaveLength(1);
  });

  it('shows and folds the filter row from its chip, also while a filter is set', async () => {
    const s = session();
    s.include = 'src/**';
    s.showFilter = true;
    field(s);
    await settle();
    expect(all('[data-find-filter]')).toHaveLength(1);
    await click('[data-find-chip="filter"]');
    expect(all('[data-find-filter]')).toHaveLength(0);
    // Folded, the chip still says a filter is on.
    expect($('[data-find-chip="filter"]').getAttribute('aria-pressed')).toBe('true');
    expect($('[data-find-chip="filter"]').getAttribute('aria-expanded')).toBe('false');
    await click('[data-find-chip="filter"]');
    expect(all('[data-find-filter]')).toHaveLength(1);
    expect(s.include).toBe('src/**');
  });

  it('opens Recent from an empty field only with searches in it, and closes it with the last', async () => {
    localStorage.removeItem('monolith.find.recent.p1');
    const s = session();
    s.query = '';
    field(s);
    await settle();
    $('[data-find] input').focus();
    await press('ArrowDown');
    expect(all('[data-recent-searches]')).toHaveLength(0);
    remember('p1', { ...s.entry(), query: 'size' });
    await press('ArrowDown');
    expect(all('[data-recent-searches] [role="option"]').map((el) => el.textContent?.trim())).toEqual([
      'size',
      'Clear recent',
    ]);
    await press('Delete');
    expect(all('[data-recent-searches]')).toHaveLength(0);
    localStorage.removeItem('monolith.find.recent.p1');
  });

  it('names Esc on its clear button', async () => {
    field(session());
    await settle();
    const clear = document.querySelector('[data-find] button[aria-label="Clear"]');
    expect(clear?.getAttribute('aria-keyshortcuts')).toBe('Escape');
  });
});
