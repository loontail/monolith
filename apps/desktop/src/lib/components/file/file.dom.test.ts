// A file's tab in a DOM: what its strip, its popover, its status line, its find bar and
// the Git area's Diff, Blame and History in it, with their states, do with the keys and the clicks.
// The scenes of scripts/ui/file.mjs show how they look.

import type { Component } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { $, all, cleanup, click, press, settle, show } from '@monolith/design-system/dom';
import { git } from '$lib/git';
import { useGitApi, gitBindings, type BlamePart } from '$lib/git/api';
import { blames } from '$lib/git/blames.svelte';
import {
  change,
  fakeGitApi,
  fileDiff,
  ok as gitOk,
  refused as gitRefused,
  REPO_ID,
  repoBrief,
  repoDetail,
  repoList,
  repoView,
} from '$lib/git/fake';
import { EditorView } from '@codemirror/view';
import type { RootInfo } from '$lib/ipc/bindings';
import { bindings, useApi, type Api } from '$lib/ipc/client';
import { targetId, type TabRef, type TabTarget } from '$lib/layout/strip';
import { app, layout, settings, ui } from '$lib/stores';
import { project } from '$lib/testing';
import { openedTextBody, useWorkspace, workspaceBindings, type WorkspaceApi } from '$lib/workspace';
import { type Buffer, loadDoc } from '$lib/workspace/editor/buffer';
import { openFind } from '$lib/workspace/editor/find';
import { findWords } from '$lib/workspace/editor/findWords.svelte';
import { editorFocus } from '$lib/workspace/editorFocus.svelte';
import { files } from '$lib/workspace/files';
import type { FileDoc } from '$lib/workspace/store.svelte';
import CodeEditor from './CodeEditor.svelte';
import FileDiff from './FileDiff.svelte';
import FileLog from './FileLog.svelte';
import FilePopover from './FilePopover.svelte';
import FileStatus from './FileStatus.svelte';
import FileStrip from './FileStrip.svelte';
import FileTab from './FileTab.svelte';
import FindBar from './FindBar.svelte';
import GitState from './GitState.svelte';
import { fileStatus } from './status.svelte';

const ROOT = {
  id: 'r1',
  kind: 'project',
  name: 'p1',
  path: 'C:\\src\\p1',
  readOnly: false,
  fileBase: 'http://monolith-fs.localhost/r/t1/',
  thumbBase: 'http://monolith-fs.localhost/t/t1/',
} as RootInfo;
const TEXT = 'one size\ntwo\nthree size\nfour\nfive\n';
const target = (path: string): TabTarget => ({ scope: { kind: 'project', id: 'p1' }, base: ROOT.path, path });

function disk(text = TEXT): void {
  const ok = <T>(data: T) => ({ status: 'ok' as const, data }) as never;
  const version = { size: text.length, mtimeMs: 1, tag: 't1', sha256: null };
  const api: Partial<WorkspaceApi> = {
    wsRoots: async () => ok([ROOT]),
    fsStat: async (_root, paths) =>
      ok(paths.map(() => ({ stat: { isDir: false, size: 1, version }, error: null }))),
    fsOpenText: async () =>
      ok(
        openedTextBody({
          text,
          meta: {
            encoding: 'UTF-8',
            source: 'utf8',
            bom: false,
            eol: 'lf',
            finalNewline: true,
            lossy: false,
          },
          version,
          access: 'writable',
        }),
      ),
    watchRoot: async () => 1,
    wsUnwatch: async () => ok(null),
  };
  useWorkspace({ ...workspaceBindings, ...api } as WorkspaceApi);
}

/** A file tab, and its file (read when `load`). */
async function tabOf(path: string, load = true): Promise<{ tab: TabRef; doc: FileDoc }> {
  const id = targetId('file', target(path));
  layout.open({ id, kind: 'file', title: path.split('/').pop() ?? path, target: target(path) });
  const tab = layout.tabs.find((t) => t.id === id) as TabRef;
  const doc = files.open(tab) as FileDoc;
  if (load) await loadDoc(doc, files);
  return { tab, doc };
}

const open = () => layout.tabs.map((t) => t.id);
/** The tab as the strip has it now (a patch makes a new one). */
const current = (id: string) => layout.tabs.find((t) => t.id === id) as TabRef;

/** `show` for a component whose props are an interface of its own. */
const mountOf = <P extends object>(component: Component<P>, props: P) =>
  show(component as unknown as Component<Record<string, unknown>>, props as Record<string, unknown>);

beforeEach(() => {
  app.projects = [project('p1', 'atlas')];
  disk();
});

afterEach(async () => {
  await cleanup();
  files.prompt = null;
  layout.forceClose(layout.tabs.map((t) => t.id));
  app.projects = [];
  useWorkspace(workspaceBindings);
  useGitApi(gitBindings);
  blames.forget();
  vi.restoreAllMocks();
});

describe('a strip’s Close tab', () => {
  it('asks about unsaved edits, and closes a file that has none', async () => {
    const { tab, doc } = await tabOf('src/a.rs');
    // Edited, and then deleted by another program: autosave cannot save it.
    doc.isDirty = true;
    doc.deleted = true;
    doc.conflict = 'deleted';
    show(FileStrip, { tab, doc, mode: 'edit' });
    await settle();
    await click('[data-strip-do="closeTab"]');
    expect(files.prompt?.tabs.map((t) => t.id)).toEqual([tab.id]);
    expect(open()).toContain(tab.id);
    // The user goes back to it: it stays, with its text.
    await files.answer('cancel');
    expect([open().includes(tab.id), doc.isDirty]).toEqual([true, true]);
    doc.isDirty = false;
    await click('[data-strip-do="closeTab"]');
    expect(open()).not.toContain(tab.id);
    expect(files.prompt).toBeNull();
  });
});

describe('a strip’s Overwrite', () => {
  it('is the user’s own save: a guarded file with the read-only attribute is written, and stays guarded', async () => {
    const writes: { overwrite: boolean; guardedOk: boolean }[] = [];
    const ok = <T>(data: T) => ({ status: 'ok' as const, data }) as never;
    const version = { size: 3, mtimeMs: 1, tag: 't1', sha256: null };
    const meta = {
      encoding: 'UTF-8',
      source: 'utf8',
      bom: false,
      eol: 'lf',
      finalNewline: true,
      lossy: false,
    };
    useWorkspace({
      ...workspaceBindings,
      wsRoots: async () => ok([ROOT]),
      watchRoot: async () => 1,
      wsUnwatch: async () => ok(null),
      fsOpenText: async () => ok(openedTextBody({ text: '{}\n', meta, version, access: 'guarded' } as never)),
      fsWriteText: async (_root, _path, _text, _encoding, _expected, overwrite, guardedOk) => {
        writes.push({ overwrite, guardedOk });
        if (!overwrite)
          return { status: 'error', error: { kind: 'refused', code: 'readOnly', message: '' } } as never;
        return ok({ ...version, tag: 't2' });
      },
    } as WorkspaceApi);
    const { tab, doc } = await tabOf('.mcp.json');
    const buffer = doc.buffer as Buffer;
    buffer.apply({ changes: { from: 0, insert: ' ' }, userEvent: 'input.type' });
    // Ctrl+S meets the attribute.
    expect(await buffer.save({ format: true, byUser: true })).toBe('readOnly');
    show(FileStrip, { tab, doc, mode: 'edit' });
    await settle();
    expect($('[data-file-strip]').dataset.fileStrip).toBe('readOnly');
    await click('[data-strip-do="overwrite"]');
    await settle();
    expect(writes).toEqual([
      { overwrite: false, guardedOk: true },
      { overwrite: true, guardedOk: true },
    ]);
    expect([doc.isDirty, doc.askOverwrite, doc.access, doc.guarded]).toEqual([false, false, 'guarded', true]);
    expect($('[data-file-strip]').dataset.fileStrip, 'strip 7 again').toBe('guarded');
  });
});

describe('an unsaved new file', () => {
  it('has the caret as it opens, and keeps it in Edit when Ctrl+S makes it a Markdown file', async () => {
    const ok = <T>(data: T) => ({ status: 'ok' as const, data }) as never;
    const version = { size: 6, mtimeMs: 1, tag: 't1', sha256: null };
    useWorkspace({
      ...workspaceBindings,
      wsRoots: async () => ok([ROOT]),
      watchRoot: async () => 1,
      wsUnwatch: async () => ok(null),
      draftList: async () => ok([]),
      draftPut: async (put) => ok({ id: '0000000000000001', savedAt: 1, of: put.of, bytes: 1 }),
      draftDelete: async () => ok(null),
      wsSaveAs: async () => ok({ root: ROOT, path: 'notes.md', version }),
    } as WorkspaceApi);
    const content = () => document.querySelector('[data-file-tab] .cm-content');
    // As the + menu's New file opens it.
    const tab = layout.openUntitled('p1', 'notes.md');
    editorFocus.request(tab.id);
    mountOf(FileTab, { tab, visible: true });
    await vi.waitFor(() => expect(content()).not.toBeNull());
    await settle();
    expect(document.activeElement).toBe(content());
    const doc = files.get(tab.id) as FileDoc;
    (doc.buffer as Buffer).apply({ changes: { from: 0, insert: '# Plan' }, userEvent: 'input.type' });
    await press('s', { code: 'KeyS', ctrlKey: true });
    const id = targetId('file', target('notes.md'));
    await vi.waitFor(() => expect(doc.key).toBe(id));
    expect(layout.tabs.find((t) => t.id === id)?.mode).toBe('edit');
    // The strip shows the tab again under its new id.
    await cleanup();
    mountOf(FileTab, { tab: layout.tabs.find((t) => t.id === id) as TabRef, visible: true });
    await vi.waitFor(() => expect(content()).not.toBeNull());
    await settle();
    expect([$('[data-file-tab]').dataset.fileMode, document.activeElement === content()]).toEqual([
      'edit',
      true,
    ]);
  });
});

describe('the popover of a file', () => {
  it('says what a text is and where it lies: the facts of the text are the status line’s', async () => {
    const { tab, doc } = await tabOf('src/a.rs');
    mountOf(FilePopover, { tab, doc, mode: 'edit', name: 'a.rs' });
    await click('[data-file-name]');
    expect($('[data-file-popover]').textContent).toContain('a.rs');
    expect(document.querySelector('[data-file-path]')).not.toBeNull();
    expect(all('[data-file-popover] [data-fact], [data-file-popover] [role="switch"]')).toEqual([]);
    expect(all('[data-do]').map((el) => el.dataset.do)).toEqual(['path', 'relative', 'explorer', 'reload']);
  });

  it('copies its paths, shows it in Explorer and reloads it, and hands it to no other app', async () => {
    const { tab, doc } = await tabOf('notes.md', false);
    doc.root = ROOT;
    mountOf(FilePopover, { tab, doc, mode: 'preview', name: 'notes.md' });
    await click('[data-file-name]');
    await settle();
    const actions = [...document.querySelectorAll<HTMLElement>('[data-do]')].map((el) => el.dataset.do);
    expect(actions).toEqual(['path', 'relative', 'explorer', 'reload']);
  });
});

describe('the status line under a text', () => {
  async function status(path: string, text = TEXT): Promise<{ tab: TabRef; doc: FileDoc; buffer: Buffer }> {
    disk(text);
    const { tab, doc } = await tabOf(path);
    const buffer = doc.buffer as Buffer;
    mountOf(FileStatus, { tab, doc, buffer, visible: true });
    await settle();
    return { tab, doc, buffer };
  }
  const words = (id: string) => $(`[data-file-status] [data-status="${id}"]`).textContent?.trim();
  const picks = () => all('[data-overlay="menu"] [role^="menuitem"]');
  const picked = (start: string) =>
    picks().find((m) => m.textContent?.trim().startsWith(start)) as HTMLElement;

  afterEach(() => ui.closePlus());

  it('shows the facts of the text, its language last', async () => {
    await status('src/a.rs');
    expect(all('[data-file-status] [data-status]').map((el) => el.dataset.status)).toEqual([
      'position',
      'indent',
      'encoding',
      'breaks',
      'language',
      'wrap',
      'spaces',
    ]);
    expect(['position', 'indent', 'encoding', 'breaks'].map(words)).toEqual([
      'Ln 1, Col 1',
      'Spaces: 4',
      'UTF-8',
      'LF',
    ]);
    await vi.waitFor(() => expect(words('language')).toBe('Rust'));
  });

  it('goes to a line as Ctrl+G does: the + menu at File, with the line still to type', async () => {
    const { tab } = await status('src/a.rs');
    layout.activate(tab.id);
    await click('[data-status="position"]');
    expect(ui.plus).toMatchObject({ open: true, step: 'file', query: ':' });
  });

  it('names a Svelte file’s language, and that HTML’s grammar colours it, in its menu', async () => {
    const { doc } = await status('src/Pane.svelte', '<script lang="ts">\n  let a = 1;\n</script>\n');
    await vi.waitFor(() => expect(doc.language).toBe('HTML'));
    expect(words('language')).toBe('Svelte');
    await click('[data-status="language"]');
    expect(picks().map((m) => m.textContent?.trim())).toEqual([
      'HTML Automatic: no Svelte grammar yet',
      'Plain text',
      'Other language',
    ]);
    await click(picked('Plain text'));
    expect([doc.language, words('language')]).toEqual([null, 'Plain text']);
    // The grammar its name chose again.
    await click('[data-status="language"]');
    await click(picked('HTML'));
    await vi.waitFor(() => expect(doc.language).toBe('HTML'));
    expect(words('language')).toBe('Svelte');
  });

  it('converts the line breaks, which it says rewrites the file, and only to the other kind', async () => {
    const { doc, buffer } = await status('src/a.rs');
    await click('[data-status="breaks"]');
    expect(picks().map((m) => m.textContent?.trim())).toEqual([
      'Convert to CRLF Rewrites every line break as one edit',
    ]);
    await click(picked('Convert to CRLF'));
    expect([doc.eolKind, doc.isDirty, words('breaks')]).toEqual(['crlf', true, 'CRLF']);
    expect(buffer.state.doc.lines).toBe(TEXT.split('\n').length);
    // A file that may not be written says why.
    doc.access = 'viewOnly';
    await settle();
    expect($('[data-status="breaks"]').dataset.why).toBe('');
    await click('[data-status="breaks"]');
    expect(picks()).toEqual([]);
  });

  it('opens the list a strip asks for over its encoding: Reopen with', async () => {
    const { tab } = await status('src/a.rs');
    fileStatus.ask(tab.id, 'reopen');
    await vi.waitFor(() => expect(document.querySelector('[data-file-status-list="reopen"]')).not.toBeNull());
    expect(
      document.querySelector('[data-file-status-list="reopen"] [aria-selected="true"]')?.textContent,
    ).toContain('UTF-8');
  });

  it('wraps lines and shows spaces in every open text, kept as the app’s settings', async () => {
    const saved = vi.fn(async () => ({ status: 'ok' as const, data: null }));
    const read = async () => ({ status: 'ok' as const, data: {} });
    useApi({ ...bindings, settingsGetAll: read, settingsSet: saved } as unknown as Api);
    /** The text wraps its lines, and shows its spaces (each compartment holds nothing while off). */
    const shows = (b: Buffer) => [
      b.c.wrap.get(b.state) === EditorView.lineWrapping,
      [b.c.whitespace.get(b.state) ?? []].flat().length > 0,
    ];
    try {
      const { doc: other } = await tabOf('src/b.rs');
      const { buffer } = await status('src/a.rs');
      expect([shows(buffer), shows(other.buffer as Buffer)]).toEqual([
        [false, false],
        [false, false],
      ]);
      await click('[data-status="wrap"]');
      await click('[data-status="spaces"]');
      await vi.waitFor(() => expect(saved).toHaveBeenCalledTimes(2));
      expect(saved.mock.calls).toEqual([
        ['editor.wrapLines', true],
        ['editor.showSpaces', true],
      ]);
      expect(settings.get('editor.wrapLines') && settings.get('editor.showSpaces')).toBe(true);
      // The other text shows it at once, and a text opened after them starts so.
      expect([shows(buffer), shows(other.buffer as Buffer)]).toEqual([
        [true, true],
        [true, true],
      ]);
      const { doc: later } = await tabOf('src/c.rs');
      expect(shows(later.buffer as Buffer)).toEqual([true, true]);
      expect(['wrap', 'spaces'].map((id) => $(`[data-status="${id}"]`).getAttribute('aria-pressed'))).toEqual(
        ['true', 'true'],
      );
    } finally {
      await settings.set('editor.wrapLines', false);
      await settings.set('editor.showSpaces', false);
      useApi(bindings);
    }
  });
});

describe('the find bar', () => {
  const editor = (buffer: Buffer, doc: FileDoc, tab: TabRef) => {
    mountOf(CodeEditor, { buffer, tabId: tab.id, visible: true });
    show(FindBar, {
      buffer,
      get find() {
        return doc.find as NonNullable<FileDoc['find']>;
      },
    });
  };
  const field = () => document.querySelector('input[aria-label="Find"]');

  it('takes the focus when it is asked for, not when its tab comes back', async () => {
    const { tab, doc } = await tabOf('src/a.rs');
    const buffer = doc.buffer as Buffer;
    mountOf(CodeEditor, { buffer, tabId: tab.id, visible: true });
    findWords.text = 'size';
    openFind(buffer.view as NonNullable<Buffer['view']>, false);
    show(FindBar, {
      buffer,
      get find() {
        return doc.find as NonNullable<FileDoc['find']>;
      },
    });
    await settle();
    expect(document.activeElement).toBe(field());
    // The tab hides with its bar open; meanwhile other words are looked for in another tab.
    await cleanup();
    buffer.apply({ selection: { anchor: 0 } });
    findWords.text = 'three';
    editor(buffer, doc, tab);
    await settle();
    expect(document.activeElement).not.toBe(field());
    expect(buffer.state.selection.main.from).toBe(0);
    expect(doc.find?.query.search).toBe('three');
    // Ctrl+F again: now it is asked for.
    openFind(buffer.view as NonNullable<Buffer['view']>, false);
    await settle();
    expect(document.activeElement).toBe(field());
    findWords.text = '';
  });
});

describe('the tab of a file', () => {
  it('keeps its one watch of the project’s Git while what Git reads changes', async () => {
    const calls = { watch: 0, unwatch: 0 };
    useGitApi(
      fakeGitApi({
        gitWatch: () => gitOk(++calls.watch),
        gitUnwatch: () => {
          calls.unwatch++;
          return gitOk(null);
        },
      }),
    );
    // An effect that followed what Git reads would attach again and again without end (and the
    // window would stop answering): the twentieth attach ends the case instead.
    const attach = git.attach.bind(git);
    let attaches = 0;
    vi.spyOn(git, 'attach').mockImplementation((id, need) => {
      if (++attaches > 20) throw new Error('the tab attaches without end');
      return attach(id, need);
    });
    await git.ensure('p1');
    const { tab } = await tabOf('src/a.rs');
    mountOf(FileTab, { tab, visible: true });
    await settle();
    const before = { ...calls };
    expect(before.watch - before.unwatch, 'the tab watches').toBe(1);
    // The list is read again: the tab neither lets its watch go nor starts another.
    await git.rescan('p1');
    await settle();
    expect(calls).toEqual(before);
  });
});

describe('a picture’s pills', () => {
  // The header has no width here, so its chips are the one chip with the others in its menu.
  const chips = async (): Promise<string[]> => {
    const one = document.querySelector<HTMLElement>('[data-file-tab] [data-measure="chips"]');
    if (!one) return [];
    await click(one);
    const picks = [...document.querySelectorAll('[data-overlay="menu"] [role^="menuitem"]')];
    await press('Escape');
    return picks.map((c) => c.textContent?.trim() ?? '');
  };

  const nowhere = () => gitOk({ kind: 'state' as const, folder: { state: 'none' as const } });
  const shown = async (): Promise<string[]> => {
    const { tab } = await tabOf('shots/chart.png', false);
    mountOf(FileTab, { tab, visible: true });
    await settle();
    await settle();
    const seen = await chips();
    await cleanup();
    layout.forceClose(layout.tabs.map((t) => t.id));
    return seen;
  };

  it('are Preview and History where a repository holds it, and none elsewhere', async () => {
    const listed = () => gitOk(repoList({ repos: [repoView({ path: ROOT.path })] }));
    useGitApi(fakeGitApi({ gitRepos: listed, gitLocate: nowhere }));
    await git.rescan('p1');
    expect(await shown()).toEqual(['Preview', 'History']);

    const apart = () => gitOk(repoList({ repos: [repoView({ path: 'D:\\other' })] }));
    useGitApi(fakeGitApi({ gitRepos: apart, gitLocate: nowhere }));
    await git.rescan('p1');
    expect(await shown()).toEqual([]);
  });

  it('are Preview and History in a repository the project does not list', async () => {
    // A folder added to the chat, or a picked picture: the deepest repository holds it.
    const apart = () => gitOk(repoList({ repos: [repoView({ path: 'D:\\other' })] }));
    const found = (_root: string, path: string) => gitOk({ kind: 'found' as const, repo: 'elsewhere', path });
    useGitApi(fakeGitApi({ gitRepos: apart, gitLocate: found }));
    await git.rescan('p1');
    expect(await shown()).toEqual(['Preview', 'History']);
  });
});

describe('a text’s pills', () => {
  const chips = async (): Promise<string[]> => {
    const one = document.querySelector<HTMLElement>('[data-file-tab] [data-measure="chips"]');
    if (!one) return [];
    await click(one);
    const picks = [...document.querySelectorAll('[data-overlay="menu"] [role^="menuitem"]')];
    await press('Escape');
    return picks.map((c) => c.textContent?.trim() ?? '');
  };

  it('have Blame and History only once HEAD holds the file: not while it is untracked or only added', async () => {
    let stage: 'untracked' | 'added' | 'committed' = 'untracked';
    const asked: string[] = [];
    const detail = () =>
      gitOk(
        repoDetail({
          brief: repoBrief({
            head: {
              kind: 'branch',
              branch: 'main',
              oid: stage === 'committed' ? 'e'.repeat(40) : 'd'.repeat(40),
              label: 'main',
            },
          }),
          files:
            stage === 'untracked'
              ? [change('src/a.rs', { untracked: true, letter: '?' })]
              : stage === 'added'
                ? [change('src/a.rs', { letter: 'A', group: 'staged' })]
                : [],
        }),
      );
    useGitApi(
      fakeGitApi({
        gitRepos: () => gitOk(repoList({ repos: [repoView({ path: ROOT.path })] })),
        gitRepo: detail,
        gitInHead: (_repo, path) => {
          asked.push(path);
          return gitOk(stage === 'committed');
        },
      }),
    );
    await git.rescan('p1');
    const { tab } = await tabOf('src/a.rs');
    layout.patch(tab.id, { mode: 'edit' });
    mountOf(FileTab, { tab: current(tab.id), visible: true });
    await vi.waitFor(() => expect(document.querySelector('[data-code-editor]')).not.toBeNull(), {
      timeout: 10_000,
    });
    await settle();
    // Edit alone: no pills.
    expect(await chips()).toEqual([]);
    const repo = git.checkoutOf('p1', `${ROOT.path}/src/a.rs`);
    expect(repo).not.toBeNull();
    // `git add`: still no commit holds it.
    stage = 'added';
    await repo?.refresh();
    await settle();
    expect(await chips()).toEqual([]);
    // The commit moves HEAD: asked again, and the pills are there.
    stage = 'committed';
    await repo?.refresh();
    await settle();
    expect(await chips()).toEqual(['Edit', 'Blame', 'History']);
    expect(asked).toEqual(['src/a.rs', 'src/a.rs']);
  });

  it('have no Blame and History for a file git ignores, though its status says nothing of it', async () => {
    useGitApi(
      fakeGitApi({
        gitRepos: () => gitOk(repoList({ repos: [repoView({ path: ROOT.path })] })),
        // A HEAD of its own: what an earlier one said of the file is not this one's answer.
        gitRepo: () =>
          gitOk(
            repoDetail({
              brief: repoBrief({
                head: { kind: 'branch', branch: 'main', oid: 'c'.repeat(40), label: 'main' },
              }),
            }),
          ),
        gitInHead: () => gitOk(false),
      }),
    );
    await git.rescan('p1');
    const { tab } = await tabOf('src/a.rs');
    layout.patch(tab.id, { mode: 'edit' });
    mountOf(FileTab, { tab: current(tab.id), visible: true });
    await vi.waitFor(() => expect(document.querySelector('[data-code-editor]')).not.toBeNull(), {
      timeout: 10_000,
    });
    await settle();
    expect(await chips()).toEqual([]);
  });
});

describe('Diff, Blame and History of a file', () => {
  it('opened before the file was read offer Create repository in a project folder without one, and Blame is its text', async () => {
    const nowhere = () => gitOk({ kind: 'state' as const, folder: { state: 'none' as const } });
    useGitApi(fakeGitApi({ gitLocate: nowhere }));
    for (const body of [FileDiff, FileLog]) {
      const { tab, doc } = await tabOf('src/a.rs', false);
      expect(doc.root).toBeNull();
      mountOf(body, { tab, doc, visible: true, mode: 'diff' });
      await vi.waitFor(() =>
        expect([...document.querySelectorAll('button')].map((b) => b.textContent?.trim())).toContain(
          'Create repository',
        ),
      );
      expect(doc.root?.id).toBe(ROOT.id);
      await cleanup();
      layout.forceClose(layout.tabs.map((t) => t.id));
    }
    // Git does not track it: a tab that asked for its Blame shows the text, with no Blame or History.
    const { tab } = await tabOf('src/a.rs');
    layout.patch(tab.id, { mode: 'blame' });
    mountOf(FileTab, { tab: current(tab.id), visible: true });
    await vi.waitFor(
      () =>
        expect(document.querySelector('[data-code-editor] .cm-content')?.textContent).toContain('three size'),
      { timeout: 10_000 },
    );
    await settle();
    expect(document.querySelector('[data-file-blame-strip]')).toBeNull();
    expect(document.querySelectorAll('[data-git-blame-who]')).toHaveLength(0);
  });

  it('go through the lines with the keys, and Enter opens one in Edit', async () => {
    useGitApi(
      fakeGitApi({
        gitRepo: () => gitOk(repoDetail()),
        gitDiff: (_repo, source) =>
          gitOk(
            fileDiff({
              path: source.path,
              what: 'text',
              rev: 'r1',
              hunks: [
                {
                  oldStart: 1,
                  newStart: 1,
                  section: '',
                  lines: [
                    { kind: 'context', old: 1, new: 1, text: 'one size', noNewline: false },
                    { kind: 'del', old: 2, new: null, text: 'TWO', noNewline: false },
                    { kind: 'add', old: null, new: 2, text: 'two', noNewline: false },
                    { kind: 'context', old: 3, new: 3, text: 'three size', noNewline: false },
                  ],
                },
              ],
            }),
          ),
      }),
    );
    const { tab, doc } = await tabOf('src/a.rs');
    mountOf(FileDiff, { tab, doc, visible: true, mode: 'diff' });
    await vi.waitFor(() => expect(document.querySelectorAll('[data-git-diff] [data-diff]')).toHaveLength(4));
    // The rows are one stop of Tab, the keys move through them.
    const list = $('[data-git-diff] [role="listbox"]');
    expect(list.tabIndex).toBe(0);
    list.focus();
    await press('End');
    await press('ArrowUp');
    await press('Enter');
    expect(layout.active).toMatchObject({ id: tab.id, mode: 'edit', reveal: { line: 2 } });
  });

  it('Blame is the editor with who wrote each run beside it; a changed line says nothing', async () => {
    const day = 86_400_000;
    // Made before the view reads the clock: their age is 3 days and some milliseconds, never under.
    const commit = (id: string, name: string, summary: string) => ({
      id: id.repeat(40),
      author: { name, email: `${name.split(' ')[0]?.toLowerCase()}@example.invalid` },
      time: Date.now() - 3 * day,
      summary,
      uncommitted: false,
    });
    const commits = [
      commit('a', 'Sam Doe', 'Add the five lines'),
      commit('b', 'Kim', 'Size the third'),
      { ...commit('0', '', ''), uncommitted: true },
    ];
    useGitApi(
      fakeGitApi({
        gitRepo: () => gitOk(repoDetail()),
        gitBlame: () => gitOk({ lines: [0, 0, 1, 0, 2], truncated: false, commits }),
      }),
    );
    await git.ensure('p1');
    const { tab, doc } = await tabOf('src/a.rs');
    layout.patch(tab.id, { mode: 'blame' });
    mountOf(FileTab, {
      get tab() {
        return current(tab.id);
      },
      visible: true,
    });
    const who = () => [...document.querySelectorAll('[data-git-blame-who]')].map((e) => e.textContent);
    await vi.waitFor(() => expect(who()).toEqual(['Sam 3 d', '', 'Kim 3 d', 'Sam 3 d']), { timeout: 10_000 });
    // The text is the editor's, written as in Edit; its first line written over is no one's now.
    expect($('[data-code-editor] .cm-content').getAttribute('contenteditable')).toBe('true');
    const buffer = doc.buffer as Buffer;
    // The page's selection is the text's only while it has the focus (this DOM tells of its
    // changes at once, inside the editor's update).
    (document.activeElement as HTMLElement | null)?.blur();
    buffer.apply({ changes: { from: 0, insert: 'x' } });
    await settle();
    expect(who()).toEqual(['Sam 3 d', 'Kim 3 d', 'Sam 3 d']);
    buffer.apply({ changes: { from: 0, to: 1 } });
    await settle();
    expect(who()).toEqual(['Sam 3 d', '', 'Kim 3 d', 'Sam 3 d']);

    // The pointer over a run brings its commit's card; a click opens the commit in the Git tab.
    const kim = document.querySelector<HTMLElement>(`[data-git-blame-who="${'b'.repeat(40)}"]`);
    if (!kim) throw new Error('no mark of Kim');
    kim.dispatchEvent(new Event('pointerenter'));
    await vi.waitFor(
      () => expect(document.querySelector('[data-git-blame-card]')?.textContent).toContain('Size the third'),
      { timeout: 5_000 },
    );
    kim.click();
    await settle();
    expect(layout.active.kind).toBe('git');
    expect(git.repo(REPO_ID)?.selection).toEqual({ kind: 'commit', id: 'b'.repeat(40) });

    // Edit has no marks; Blame again brings them back.
    layout.activate(tab.id);
    layout.patch(tab.id, { mode: 'edit' });
    await settle();
    expect(who()).toEqual([]);
    expect(document.querySelector('[data-code-editor]')).not.toBeNull();
  });

  it('Blame’s column is there at once, empty; git’s lines fill it in as they come, each committed one with a bar by its age', async () => {
    const [minute, day] = [60_000, 86_400_000];
    const commit = (id: string, name: string, ago: number) => ({
      id: id.repeat(40),
      author: { name, email: `${name.toLowerCase()}@example.invalid` },
      time: Date.now() - ago,
      summary: name,
      uncommitted: false,
    });
    const commits = [
      commit('a', 'Sam', 10 * minute),
      commit('b', 'Kim', 3 * day),
      commit('c', 'Lee', 400 * day),
    ];
    // Git tells its parts and answers when the test lets it.
    let tell: (part: BlamePart) => void = () => {};
    let answer = (): void => {};
    const answered = new Promise<void>((resolve) => (answer = resolve));
    useGitApi(
      fakeGitApi({
        gitRepo: () => gitOk(repoDetail()),
        gitBlame: async (_repo, _path, _rev, onPart) => {
          tell = (part) => onPart.onmessage(part);
          await answered;
          return gitOk({ lines: [0, 0, 1, 1, 2], truncated: false, commits });
        },
      }),
    );
    await git.ensure('p1');
    const { tab } = await tabOf('src/a.rs');
    layout.patch(tab.id, { mode: 'blame' });
    mountOf(FileTab, {
      get tab() {
        return current(tab.id);
      },
      visible: true,
    });
    const marks = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)];
    // The text and the column, as wide as it is with the lines; nothing stands in for them.
    await vi.waitFor(() => expect(marks('.cm-blameGutter')).toHaveLength(1), { timeout: 10_000 });
    await settle();
    expect(marks('[data-git-blame-who]')).toEqual([]);
    expect(marks('.cm-blameGutter .cm-blameMark')).toEqual([]);
    // The newest change first: its lines, and the others still empty.
    tell({ commits: [commits[0] as (typeof commits)[number]], runs: [{ line: 0, count: 2, commit: 0 }] });
    await vi.waitFor(() => expect(marks('[data-git-blame-who]')).toHaveLength(2), { timeout: 10_000 });
    expect(marks('[data-git-blame-who]').map((m) => m.dataset.gitBlameWho)).toEqual([
      'a'.repeat(40),
      'a'.repeat(40),
    ]);
    answer();
    await vi.waitFor(() => expect(marks('[data-git-blame-who]')).toHaveLength(5), { timeout: 10_000 });
    // [step, who, the run's first line under another's, a bar, the author's ring, on the band]: a bar
    // on each line, by the commit's place among the file's; a ring and words on a run's first; every
    // other run on the band.
    expect(
      marks('[data-git-blame-who]').map((m) => [
        m.dataset.heat,
        m.querySelector('.cm-blameName')?.textContent ?? null,
        m.dataset.parted !== undefined,
        m.querySelectorAll('.cm-blameBar').length,
        m.querySelectorAll('.cm-blameFace [data-identity]').length,
        m.closest('.cm-gutterElement')?.classList.contains('cm-blameBand'),
      ]),
    ).toEqual([
      ['0', 'Sam', false, 1, 1, false],
      ['0', null, false, 1, 0, false],
      ['2', 'Kim', true, 1, 1, true],
      ['2', null, false, 1, 0, true],
      ['4', 'Lee', true, 1, 1, false],
    ]);
    // The ring is the author's: the picture their address makes, with no tooltip of its own.
    const ring = $('[data-git-blame-who] .cm-blameFace [data-identity]');
    expect(ring.querySelector('[data-identity-picture]')).not.toBeNull();
    expect(ring.style.width).toBe('16px');
    expect(ring.hasAttribute('data-tip')).toBe(false);
  });

  it('Blame’s rings go with their lines: a run’s first line written over takes its ring away', async () => {
    const day = 86_400_000;
    const commit = (id: string, name: string, ago: number) => ({
      id: id.repeat(40),
      author: { name, email: `${name.toLowerCase()}@example.invalid` },
      time: Date.now() - ago * day,
      summary: name,
      uncommitted: false,
    });
    const commits = [commit('a', 'Sam', 1), commit('b', 'Kim', 3)];
    useGitApi(
      fakeGitApi({
        gitRepo: () => gitOk(repoDetail()),
        gitBlame: () => gitOk({ lines: [0, 0, 1, 1, 0], truncated: false, commits }),
      }),
    );
    await git.ensure('p1');
    const { tab, doc } = await tabOf('src/a.rs');
    layout.patch(tab.id, { mode: 'blame' });
    mountOf(FileTab, {
      get tab() {
        return current(tab.id);
      },
      visible: true,
    });
    const rings = () =>
      [...document.querySelectorAll<HTMLElement>('[data-git-blame-who]')].map(
        (m) => m.querySelectorAll('.cm-blameFace [data-identity]').length,
      );
    await vi.waitFor(() => expect(rings()).toEqual([1, 0, 1, 0, 1]), { timeout: 10_000 });
    (document.activeElement as HTMLElement | null)?.blur();
    // Kim's first line is no one's now: their second line heads the run, with the ring.
    const buffer = doc.buffer as Buffer;
    const third = buffer.state.doc.line(3);
    buffer.apply({ changes: { from: third.from, insert: 'x' } });
    await settle();
    expect(rings()).toEqual([1, 0, 1, 1]);
    expect(document.querySelectorAll('.cm-blameFace [data-identity]')).toHaveLength(3);
    // Edit takes the gutter away, and every ring with it.
    layout.patch(tab.id, { mode: 'edit' });
    await settle();
    expect(document.querySelectorAll('[data-identity]')).toHaveLength(0);
  });

  it('Blame read ahead while the tab shows the text opens at once, and is read once for the file as it is', async () => {
    const commits = [
      {
        id: 'a'.repeat(40),
        author: { name: 'Sam', email: 'sam@example.invalid' },
        time: Date.now() - 86_400_000,
        summary: 'Add the five lines',
        uncommitted: false,
      },
    ];
    const asked = vi.fn();
    useGitApi(
      fakeGitApi({
        gitRepo: () => gitOk(repoDetail()),
        gitBlame: async (_repo, path) => {
          asked(path);
          return gitOk({ lines: [0, 0, 0, 0, 0], truncated: false, commits });
        },
      }),
    );
    await git.ensure('p1');
    const { tab } = await tabOf('src/a.rs');
    layout.patch(tab.id, { mode: 'edit' });
    mountOf(FileTab, {
      get tab() {
        return current(tab.id);
      },
      visible: true,
    });
    // In Edit: once the page is idle, the blame is read.
    await vi.waitFor(() => expect(asked).toHaveBeenCalledTimes(1), { timeout: 10_000 });
    expect(document.querySelector('[data-git-blame-who]')).toBeNull();
    // Blame: the lines are there as it opens, and git is not asked again.
    layout.patch(tab.id, { mode: 'blame' });
    await vi.waitFor(() => expect(document.querySelectorAll('[data-git-blame-who]')).toHaveLength(5), {
      timeout: 10_000,
    });
    expect(asked).toHaveBeenCalledTimes(1);
    // Edit and Blame again: the same lines, read once.
    layout.patch(tab.id, { mode: 'edit' });
    await settle();
    layout.patch(tab.id, { mode: 'blame' });
    await vi.waitFor(() => expect(document.querySelectorAll('[data-git-blame-who]')).toHaveLength(5));
    expect(asked).toHaveBeenCalledTimes(1);
  });

  it('Blame whose read ended with the checkout’s last view for a moment reads again while it shows', async () => {
    const commits = [
      {
        id: 'a'.repeat(40),
        author: { name: 'Sam', email: 'sam@example.invalid' },
        time: Date.now() - 86_400_000,
        summary: 'Add the five lines',
        uncommitted: false,
      },
    ];
    // The first read ends as the core ends one that nobody looks at any more.
    const asked = vi.fn();
    useGitApi(
      fakeGitApi({
        gitRepo: () => gitOk(repoDetail()),
        gitBlame: () => {
          asked();
          return asked.mock.calls.length === 1
            ? gitRefused('cancelled')
            : gitOk({ lines: [0, 0, 0, 0, 0], truncated: false, commits });
        },
      }),
    );
    await git.ensure('p1');
    const { tab } = await tabOf('src/a.rs');
    layout.patch(tab.id, { mode: 'blame' });
    mountOf(FileTab, {
      get tab() {
        return current(tab.id);
      },
      visible: true,
    });
    await vi.waitFor(() => expect(document.querySelectorAll('[data-git-blame-who]')).toHaveLength(5), {
      timeout: 10_000,
    });
    expect(asked).toHaveBeenCalledTimes(2);
    expect(document.querySelector('[data-file-blame-strip]')).toBeNull();
  });

  it('History lists the commits without the names of branches, and opens one in the Git tab', async () => {
    const row = (id: string, parents: string[], subject: string) => ({
      id: id.repeat(40),
      parents: parents.map((p) => p.repeat(40)),
      author: { name: 'Kim', email: 'kim@example.invalid' },
      at: Date.now() - 86_400_000,
      subject,
      path: 'src/a.rs',
      from: null,
      letter: parents.length === 0 ? 'A' : 'M',
    });
    const rows = [row('b', ['a'], 'Size the third'), row('a', [], 'Add the five lines')];
    useGitApi(
      fakeGitApi({
        gitRepo: () => gitOk(repoDetail()),
        gitFileHistory: () => gitOk({ rows, more: false }),
      }),
    );
    await git.ensure('p1');
    const { tab, doc } = await tabOf('src/a.rs');
    mountOf(FileLog, { tab, doc, visible: true, mode: 'history' });
    await vi.waitFor(() => expect(all('[data-git-history-row]')).toHaveLength(2));
    expect(all('[data-git-history-head] [data-column]').map((c) => c.dataset.column)).toEqual([
      'graph',
      'message',
      'when',
    ]);
    expect(document.querySelector('[data-ref], [data-ref-more]')).toBeNull();
    // A click opens the commit selected in the graph, with its details beside it.
    await click(all('[data-git-history-row]')[0] as HTMLElement);
    await settle();
    expect(layout.active.kind).toBe('git');
    expect(git.repo(REPO_ID)?.selection).toEqual({ kind: 'commit', id: 'b'.repeat(40) });
    expect(git.repo(REPO_ID)?.reveal).toEqual({ id: 'b'.repeat(40) });
    // The keys: Enter on the row the arrows went to.
    layout.activate(tab.id);
    $('[data-git-history] [role="listbox"]').focus();
    await press('ArrowDown');
    await press('ArrowDown');
    await press('Enter');
    expect(layout.active.kind).toBe('git');
    expect(git.repo(REPO_ID)?.selection).toEqual({ kind: 'commit', id: 'a'.repeat(40) });
  });

  it('Blame lays git’s lines on a text with a lone \\r, which git counts as no break', async () => {
    // Five lines to the editor, four to git: its second one holds the \r.
    disk('one size\ntwo\rstill two\nthree size\nfour\n');
    const commit = (id: string, name: string) => ({
      id: id.repeat(40),
      author: { name, email: `${name.toLowerCase()}@example.invalid` },
      time: Date.now() - 3 * 86_400_000,
      summary: name,
      uncommitted: false,
    });
    useGitApi(
      fakeGitApi({
        gitRepo: () => gitOk(repoDetail()),
        gitBlame: () =>
          gitOk({ lines: [0, 1, 0, 0], truncated: false, commits: [commit('a', 'Sam'), commit('b', 'Kim')] }),
      }),
    );
    await git.ensure('p1');
    const { tab } = await tabOf('src/a.rs');
    layout.patch(tab.id, { mode: 'blame' });
    mountOf(FileTab, {
      get tab() {
        return current(tab.id);
      },
      visible: true,
    });
    // Who, without how long ago: the minute the marks count to is the app's.
    const who = () =>
      [...document.querySelectorAll('[data-git-blame-who]')].map((e) => e.textContent?.split(' ')[0]);
    await vi.waitFor(() => expect(who()).toEqual(['Sam', 'Kim', '', 'Sam', '']), { timeout: 4_000 });
    expect(document.querySelector('[data-file-blame-strip]')).toBeNull();
  });

  it('Blame says so where git’s lines do not match the text’s', async () => {
    useGitApi(
      fakeGitApi({
        gitRepo: () => gitOk(repoDetail()),
        gitBlame: () => gitOk({ lines: [0, 0], truncated: false, commits: [] }),
      }),
    );
    await git.ensure('p1');
    const { tab } = await tabOf('src/a.rs');
    layout.patch(tab.id, { mode: 'blame' });
    mountOf(FileTab, {
      get tab() {
        return current(tab.id);
      },
      visible: true,
    });
    await vi.waitFor(
      () =>
        expect(document.querySelector('[data-file-blame-strip]')?.textContent).toContain('could not be laid'),
      { timeout: 10_000 },
    );
  });

  it('Blame shows the commit of the caret’s line from the text’s menu, with the focus in its card', async () => {
    const commit = (id: string, name: string, summary: string) => ({
      id: id.repeat(40),
      author: { name, email: `${name.toLowerCase()}@example.invalid` },
      time: Date.now() - 86_400_000,
      summary,
      uncommitted: false,
    });
    const commits = [commit('a', 'Sam', 'Add the five lines'), commit('b', 'Kim', 'Size the third')];
    useGitApi(
      fakeGitApi({
        gitRepo: () => gitOk(repoDetail()),
        gitBlame: () => gitOk({ lines: [0, 0, 1, 0, 0], truncated: false, commits }),
      }),
    );
    await git.ensure('p1');
    const { tab, doc } = await tabOf('src/a.rs');
    layout.patch(tab.id, { mode: 'blame' });
    mountOf(FileTab, {
      get tab() {
        return current(tab.id);
      },
      visible: true,
    });
    await vi.waitFor(
      () => expect(document.querySelectorAll('[data-git-blame-who]').length).toBeGreaterThan(0),
      {
        timeout: 10_000,
      },
    );
    const buffer = doc.buffer as Buffer;
    const menu = async (): Promise<string[]> => {
      $('[data-code-editor] .cm-content').dispatchEvent(
        new MouseEvent('contextmenu', { bubbles: true, cancelable: true }),
      );
      await settle();
      return all('[data-overlay="menu"] [role^="menuitem"]').map((m) => m.textContent?.trim() ?? '');
    };
    // The caret on Kim's line: the menu offers its commit.
    buffer.apply({ selection: { anchor: buffer.state.doc.line(3).from } });
    expect(await menu()).toContain('Show commit of this line');
    const item = all('[data-overlay="menu"] [role^="menuitem"]').find(
      (m) => m.textContent?.trim() === 'Show commit of this line',
    ) as HTMLElement;
    await click(item);
    await vi.waitFor(() =>
      expect(document.querySelector('[data-git-blame-card]')?.textContent).toContain('Size the third'),
    );
    await vi.waitFor(() => expect(document.activeElement?.closest('[data-git-blame-card]')).not.toBeNull());
    await click(document.activeElement as HTMLElement);
    expect(layout.active.kind).toBe('git');
    expect(git.repo(REPO_ID)?.selection).toEqual({ kind: 'commit', id: 'b'.repeat(40) });
    // In Edit the text's menu has no commit to offer.
    layout.activate(tab.id);
    layout.patch(tab.id, { mode: 'edit' });
    await settle();
    await press('Escape');
    expect(await menu()).not.toContain('Show commit of this line');
  });

  it('offer to make the project’s folder a repository, only where that holds the file', async () => {
    const made = vi.spyOn(git, 'createRepository').mockResolvedValue(true);
    const onretry = vi.fn();
    const state = { kind: 'folder' as const, folder: { state: 'none' as const } };
    mountOf(GitState, { state, projectId: 'p1', root: { kind: 'project' }, onretry });
    expect(document.body.textContent).toContain('No repository in this folder');
    await click($('[data-state-view] button'));
    expect(made).toHaveBeenCalledWith('p1');
    expect(onretry).toHaveBeenCalled();
    await cleanup();
    mountOf(GitState, { state, projectId: 'p1', root: { kind: 'worktree' }, onretry });
    expect(document.querySelector('[data-state-view] button')).toBeNull();
  });
});

describe('a file’s tab and its project’s repositories', () => {
  it('watches them once while it shows, as the file changes and their list is read', async () => {
    const fake = fakeGitApi();
    const watch = vi.fn(fake.gitWatch);
    const unwatch = vi.fn(fake.gitUnwatch);
    const lists = vi.fn(fake.gitRepos);
    useGitApi({ ...fake, gitWatch: watch, gitUnwatch: unwatch, gitRepos: lists });
    const { tab, doc } = await tabOf('src/a.rs');
    mountOf(FileTab, { tab, visible: true });
    await vi.waitFor(() => expect(lists).toHaveBeenCalled());
    await settle();
    expect(watch).toHaveBeenCalledTimes(1);
    const read = lists.mock.calls.length;
    // New versions of the file on disk, and the list read again (as the watch tells of a new
    // repository): the tab shows them, the watch goes on.
    for (const tag of ['t2', 't3', 't4']) {
      const version = { size: TEXT.length, mtimeMs: 1, tag, sha256: null };
      doc.stat = { isDir: false, size: TEXT.length, version } as FileDoc['stat'];
      await settle();
    }
    await git.rescan('p1');
    for (let i = 0; i < 5; i++) await settle();
    expect([watch.mock.calls.length, unwatch.mock.calls.length, lists.mock.calls.length]).toEqual([
      1,
      0,
      read + 1,
    ]);
    await cleanup();
    expect(unwatch).toHaveBeenCalledTimes(1);
  });
});
