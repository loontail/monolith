// The + menu: its steps and keys, what it opens, and its states.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { $, all, cleanup, click, press, settle, show } from '@monolith/design-system/dom';
import { git } from '$lib/git';
import { useGitApi } from '$lib/git/api';
import { fakeGitApi, ok as gitOk, repoList, repoView } from '$lib/git/fake';
import { gitId } from '$lib/layout/strip';
import { app, browser, layout, projects, ui } from '$lib/stores';
import { chat, project } from '$lib/testing';
import { useWorkspace } from '$lib/workspace';
import { editorFocus } from '$lib/workspace/editorFocus.svelte';
import { files } from '$lib/workspace/files';
import { rememberFile } from '$lib/workspace/quickOpen';
import PlusMenu from './PlusMenu.svelte';

const ROOT = { id: 'r1', kind: 'project', name: 'p1', path: 'C:\\src\\p1', readOnly: false, isFile: false };
const ok = <T>(data: T) => ({ status: 'ok' as const, data });
const error = (code: string) => ({ status: 'error' as const, error: { kind: 'fs', code, message: code } });

let index: { path: string; isDir: boolean; positions: number[] }[] = [];
let complete = true;
let fails = false;
let roots: unknown[] = [ROOT];
/** The repositories of the project in view, p1. */
const ATLAS = repoView();
const WEB = repoView({
  id: 'web0123456789abc',
  key: 'c:\\src\\atlas\\apps\\web\\.git',
  name: 'web',
  rel: 'apps\\web',
  path: 'C:\\src\\atlas\\apps\\web',
  kind: 'nested',
});
let repos = [ATLAS];
let folder: { state: 'ok' } | { state: 'none' } = { state: 'ok' };

const fake = {
  wsRoots: vi.fn(async () => ok(roots)),
  wsRefusedRoots: vi.fn(async () => ok([])),
  fsList: vi.fn(async () =>
    ok({
      entries: [
        { name: 'src', isDir: true, ignored: false },
        { name: 'Cargo.toml', isDir: false, ignored: false },
        { name: 'secret.log', isDir: false, ignored: true },
      ],
      truncated: false,
    }),
  ),
  wsQuickOpen: vi.fn(async () =>
    fails ? error('failed') : ok({ items: index, indexed: 3, complete, truncated: false }),
  ),
};

const step = () => document.querySelector<HTMLElement>('[data-plus-step]')?.dataset.plusStep ?? null;
const rows = () => all('[data-pick-row]').map((el) => el.textContent?.replace(/\s+/gu, ' ').trim());
const on = () => $('[data-pick-row][aria-selected="true"]').textContent?.replace(/\s+/gu, ' ').trim();
const field = () => $('[data-measure="plus-field"] input') as HTMLInputElement;
const trigger = () => $('[data-measure="tab-plus"]');

async function type(text: string): Promise<void> {
  field().value = text;
  field().dispatchEvent(new InputEvent('input', { bubbles: true }));
  await settle();
  await settle();
}

/** The project's folder is looked through again, with `listed` in it. */
async function holds(listed: typeof repos, state: typeof folder = { state: 'ok' }): Promise<void> {
  repos = listed;
  folder = state;
  await git.rescan('p1');
  await settle();
}

beforeEach(async () => {
  localStorage.clear();
  useWorkspace(fake as never);
  useGitApi(fakeGitApi({ gitRepos: () => gitOk(repoList({ folder, repos })) }));
  await holds([ATLAS]);
  index = [];
  complete = true;
  fails = false;
  roots = [ROOT];
  app.projects = [project('p1', 'atlas'), project('p2', 'billing')];
  app.sessions = [chat('c1', 'p1')];
  app.loaded = app.chatsRead = app.projectsRead = true;
  ui.openChat('c1', 'p1');
  show(PlusMenu, {});
  await settle();
});
afterEach(async () => {
  ui.closePlus();
  await cleanup();
  layout.forceClose(layout.tabs.map((t) => t.id));
  if (layout.chatId) layout.dropChat(layout.chatId);
  app.projects = [];
  app.sessions = [];
  app.loaded = app.chatsRead = app.projectsRead = false;
  vi.restoreAllMocks();
});

describe('its steps', () => {
  it('open by a click, close by Esc and a second click; the focus comes back', async () => {
    await click(trigger());
    expect([step(), rows(), on()]).toEqual(['root', ['File', 'Git', 'Browser'], 'File']);
    await press('Escape');
    expect([step(), document.activeElement]).toEqual([null, trigger()]);
    await click(trigger());
    await click(trigger());
    expect(step()).toBeNull();
  });

  it('are walked with the arrows, Enter, Left and Backspace', async () => {
    await holds([ATLAS, WEB]);
    await click(trigger());
    await press('ArrowUp');
    expect(on()).toBe('Browser');
    await press('ArrowRight');
    expect(layout.active.kind).toBe('chat');
    await press('ArrowDown');
    await press('ArrowRight');
    expect(step()).toBe('file');
    expect(document.activeElement).toBe(field());
    await press('ArrowLeft');
    expect(step()).toBe('root');
    await press('ArrowDown');
    await press('Enter');
    expect([step(), rows()]).toEqual(['git', ['atlas', 'web']]);
    await press('Backspace');
    expect(step()).toBe('root');
  });

  it('lead where the keys of the window say', async () => {
    ui.openPlus('git');
    await settle();
    expect(step()).toBe('git');
    // The list has the keys, not the way back above it.
    expect(document.activeElement?.getAttribute('role')).toBe('listbox');
    ui.openPlus('file', 'p2', 'main');
    await settle();
    expect([step(), field().value]).toEqual(['file', 'main']);
  });
});

describe('Git and Browser', () => {
  it('open the Git of the project in view, never another’s; one repository needs no step', async () => {
    await click(trigger());
    await press('ArrowDown');
    expect(on()).toBe('Git');
    await press('Enter');
    expect([layout.active.id, step()]).toEqual(['git:p1', null]);
    // Its tab shows atlas, as GitTab makes it once it shows.
    layout.patch('git:p1', { repo: ATLAS.key, title: '' });
    // Several: a step with the project's repositories only; the one picked shows.
    await holds([ATLAS, WEB]);
    await click(trigger());
    await press('ArrowDown');
    await press('Enter');
    expect([step(), rows(), $('[data-plus-step]').textContent]).toEqual([
      'git',
      ['atlas', 'web'],
      expect.stringContaining('Git · atlas'),
    ]);
    expect($('[data-plus-step]').textContent).not.toContain('billing');
    await press('ArrowDown');
    await press('Enter');
    // A tab of its own, named by the repository; the project's first one stays.
    const web = gitId('p1', WEB.key);
    expect([layout.active.id, step(), git.view('p1', 'tab')?.id]).toEqual([web, null, WEB.id]);
    expect(layout.tabs.filter((t) => t.kind === 'git').map((t) => [t.id, t.title])).toEqual([
      ['git:p1', ''],
      [web, 'web'],
    ]);
  });

  it('say there is no repository yet under Git, and open the tab that makes one', async () => {
    await holds([], { state: 'none' });
    await click(trigger());
    await press('ArrowDown');
    expect(on()).toBe('Git No repository yet');
    await press('Enter');
    expect([layout.active.id, step()]).toEqual(['git:p1', null]);
  });

  it('open an empty page at once', async () => {
    const opened = vi.spyOn(browser, 'newTab').mockReturnValue('browser:x');
    await click(trigger());
    await press('End');
    await press('Enter');
    expect(opened).toHaveBeenCalledWith();
    expect(step()).toBeNull();
  });

  it('say that there is no project, and add one', async () => {
    app.projects = [];
    const picked = vi.spyOn(projects, 'addFromPicker').mockImplementation(async () => {
      app.projects = [project('p9', 'new one')];
      return project('p9', 'new one');
    });
    ui.openPlus('git');
    await settle();
    expect($('[data-plus-step]').textContent).toContain('No projects yet');
    expect([rows(), on()]).toEqual([['Add project'], 'Add project']);
    // It stands under what scrolls, on the panel's ground, as every row that adds does.
    expect($('[data-plus-step] [data-pick-add]').closest('[data-pick-scroll]')).toBeNull();
    await press('Enter');
    expect(picked).toHaveBeenCalledOnce();
    expect(layout.active.id).toBe('git:p9');
  });
});

describe('the projects of a step', () => {
  it('have the keys without a project too: the focus is in the step, Left goes back', async () => {
    app.projects = [];
    await click(trigger());
    await press('Enter');
    expect(step()).toBe('project');
    expect(document.activeElement?.closest('[data-plus-step]')).not.toBeNull();
    expect(document.activeElement).not.toBe(document.body);
    await press('ArrowLeft');
    expect(step()).toBe('root');
    await press('ArrowDown');
    await press('Enter');
    expect(step()).toBe('git');
    await press('Backspace');
    expect(step()).toBe('root');
  });

  it('are read before they are said to be none', async () => {
    app.projects = [];
    app.loaded = false;
    ui.openPlus('git');
    await settle();
    expect($('[data-plus-step]').textContent).toContain('Loading…');
    expect($('[data-plus-step]').textContent).not.toContain('No projects yet');
    app.loaded = true;
    app.projectsRead = false;
    await settle();
    expect($('[data-plus-step] [data-pick-failed]').textContent).toBe('Chats and projects could not be read');
    expect(rows()).toEqual(['Try again']);
    const again = vi.spyOn(app, 'load').mockImplementation(async () => {
      app.projectsRead = true;
      app.projects = [project('p1', 'atlas'), project('p2', 'billing')];
    });
    await press('Enter');
    expect(again).toHaveBeenCalledOnce();
    // Read, the project in view is there: its repository, no other project.
    expect([step(), rows()]).toEqual(['git', ['atlas']]);
  });
});

describe('File', () => {
  it('lists the open files and earlier picks, else the folder’s own', async () => {
    ui.openPlus('file');
    await settle();
    expect(rows()).toEqual(['Cargo.toml', 'New file']);
    ui.closePlus();
    rememberFile('p1', { base: ROOT.path, path: 'src/old.rs' });
    await settle();
    ui.openPlus('file');
    await settle();
    expect(rows()).toEqual(['old.rs src', 'New file']);
  });

  it('keeps the folder’s own files while it reads them again for a text taken away', async () => {
    ui.openPlus('file');
    await settle();
    expect(rows()).toEqual(['Cargo.toml', 'New file']);
    await type('zz');
    const asked = fake.fsList.mock.calls.length;
    let answer: () => void = () => {};
    const list = fake.fsList.getMockImplementation();
    fake.fsList.mockImplementationOnce(async () => {
      await new Promise<void>((done) => (answer = done));
      return (list as NonNullable<typeof list>)();
    });
    await type('');
    expect(fake.fsList).toHaveBeenCalledTimes(asked + 1);
    expect(rows()).toEqual(['Cargo.toml', 'New file']);
    answer();
    await settle();
    expect(rows()).toEqual(['Cargo.toml', 'New file']);
  });

  it('finds by what is typed and opens a kept tab, at a line when one is typed', async () => {
    index = [
      { path: 'src/session.rs', isDir: false, positions: [4, 5, 6] },
      { path: 'src', isDir: true, positions: [] },
    ];
    ui.openPlus('file');
    await settle();
    await type('ses:42');
    expect(fake.wsQuickOpen).toHaveBeenLastCalledWith('r1', 'ses', 50, false);
    expect(rows()).toEqual(['session.rs src', 'New file']);
    expect($('[data-pick-row] .font-semibold').textContent?.trim()).toBe('ses');
    await press('Enter');
    expect(layout.active).toMatchObject({
      kind: 'file',
      title: 'session.rs',
      reveal: { line: 42 },
      projectId: 'p1',
    });
    expect(step()).toBeNull();
  });

  it('opens an HTML file as its source, at a line too, never as a page', async () => {
    const page = vi.spyOn(browser, 'openFile').mockReturnValue('browser:x');
    index = [{ path: 'docs/report.html', isDir: false, positions: [] }];
    ui.openPlus('file');
    await settle();
    await type('report');
    await press('Enter');
    expect(layout.active).toMatchObject({ kind: 'file', mode: 'edit' });
    ui.openPlus('file');
    await settle();
    await type('report:3');
    await press('Enter');
    expect(layout.active).toMatchObject({ kind: 'file', mode: 'edit', reveal: { line: 3 } });
    expect(page).not.toHaveBeenCalled();
  });

  it('opens in the background with Ctrl+Enter, and stays', async () => {
    index = [{ path: 'a.rs', isDir: false, positions: [0] }];
    ui.openPlus('file');
    await settle();
    await type('a');
    await press('Enter', { ctrlKey: true });
    expect(layout.active.kind).toBe('chat');
    expect(layout.tabs.at(-1)).toMatchObject({ title: 'a.rs' });
    expect(step()).toBe('file');
  });

  it('goes to a line of the file on screen', async () => {
    layout.open({
      id: 'file:x',
      kind: 'file',
      title: 'x.rs',
      target: { scope: { kind: 'project', id: 'p1' }, base: ROOT.path, path: 'x.rs' },
    });
    ui.openPlus('file', null, ':7');
    await settle();
    expect(rows()).toEqual(['Go to line 7 x.rs']);
    await press('Enter');
    expect(layout.active).toMatchObject({ mode: 'edit', reveal: { line: 7 } });
    layout.activate('chat');
    ui.openPlus('file', null, '@main');
    await settle();
    expect($('[data-plus-step]').textContent).toContain('No file is on screen');
  });

  it('makes a new file, named as typed when no file has the name, with the caret in it', async () => {
    ui.openPlus('file');
    await settle();
    await type('notes.md');
    expect($('[data-plus-step]').textContent).toContain('No file matches');
    await press('Enter');
    expect(layout.active).toMatchObject({ kind: 'file', untitled: 1, title: 'notes.md', projectId: 'p1' });
    // Its editor takes the focus as soon as it stands (CodeEditor).
    expect(editorFocus.take(layout.active.id)).toBe(true);
  });

  it('says what is on its way and what failed, and reads it again', async () => {
    complete = false;
    ui.openPlus('file');
    await settle();
    await type('x');
    // A spinner in the middle of its row, without words: the list says what comes.
    const loading = $('[data-plus-step] [data-state-view="loading"]');
    expect(loading.classList.contains('justify-center')).toBe(true);
    expect(loading.querySelector('.sr-only')?.textContent).toBe('Loading…');
    expect(loading.textContent?.trim()).toBe('Loading…');
    fails = true;
    await type('xy');
    expect($('[data-plus-step] [data-pick-failed]').textContent).toBe('The files could not be read.');
    fails = false;
    complete = true;
    index = [{ path: 'xy.rs', isDir: false, positions: [] }];
    await click(all('[data-pick-row]').find((el) => el.textContent?.includes('Try again')) as HTMLElement);
    await settle();
    expect(rows()).toEqual(['xy.rs', 'New file']);
  });

  it('says why a folder shows nothing', async () => {
    roots = [];
    ui.openPlus('file');
    await settle();
    expect($('[data-plus-step] [data-pick-failed]').textContent).toContain(
      'This folder is gone or could not be read',
    );
    expect(rows()).toEqual(['Try again']);
  });

  it('asks for the project when none is in view, and looks in the one that is picked', async () => {
    // As at the first start, before there was a project.
    layout.forget();
    app.sessions = [];
    app.projects = [];
    layout.showInbox();
    app.projects = [project('p1', 'atlas'), project('p2', 'billing')];
    ui.openPlus('file');
    await settle();
    expect([step(), rows()]).toEqual(['project', ['atlas', 'billing']]);
    await press('ArrowDown');
    await press('Enter');
    expect(step()).toBe('file');
    expect($('[data-plus-step]').textContent).toContain('billing');
    expect(files.prompt).toBeNull();
  });
});
