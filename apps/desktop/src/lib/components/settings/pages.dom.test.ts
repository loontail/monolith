// Settings, Projects and Editor and terminal in a DOM:
// what a page asks of the core, and that nothing changes, is installed or is removed without
// the user's click on the control that says so.

import { flushSync, mount, unmount } from 'svelte';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { installDevMocks } from '$lib/dev/mocks';
import { api, bindings, useApi, type Api, type ProjectItem } from '$lib/ipc/client';
import { lspPort, useLspPort, type LspPort } from '$lib/lsp/port';
import { runtime } from '$lib/runtime';
import { app, cli, keymap, lsp, projectMeta, projects, sessions, settings, ui } from '$lib/stores';
import RemoveProjectDialog from '../RemoveProjectDialog.svelte';
import TrustDialog from '../chat/TrustDialog.svelte';
import { ProjectMark } from '@monolith/design-system';
import { $, all, cleanup, click, press, settle, show, trusted } from '@monolith/design-system/dom';
import { SETTINGS } from './sections';
import SettingsWindow from './SettingsWindow.svelte';

const there = async (selector: string) => {
  for (let i = 0; i < 100 && all(selector).length === 0; i++) await settle();
  return $(selector);
};
const gone = async (selector: string) => {
  for (let i = 0; i < 100 && all(selector).length > 0; i++) await settle();
  expect(all(selector), selector).toHaveLength(0);
};
const row = (id: string) => $(`[data-setting-row="${id}"]`);
const button = (inside: string | HTMLElement, name: string) => {
  const root = typeof inside === 'string' ? $(inside) : inside;
  // Its words without the keys it shows, or its name.
  const found = [...root.querySelectorAll<HTMLElement>('button')].find(
    (b) => b.textContent?.trim().replace(/\s*Enter$/u, '') === name || b.getAttribute('aria-label') === name,
  );
  if (!found) throw new Error(`no button ${name}`);
  return found;
};
const menuItem = async (name: string) => {
  const item = all('[data-overlay="menu"] [role="menuitem"]').find((el) => el.textContent?.trim() === name);
  if (!item) throw new Error(`no menu item ${name}`);
  await click(item);
};
const isOpen = () => all('[data-settings]').length > 0;

/** Every call of the core and of the language manager, each seen. */
let core: { [K in keyof Api]: Mock<Api[K]> };
let port: { [K in keyof LspPort]: Mock<LspPort[K]> };
let revoke: Mock;

beforeAll(async () => {
  await installDevMocks('ref');
  // `api` is a proxy over the mocks: their calls are those of the bindings.
  const seen = Object.fromEntries(
    Object.keys(bindings).map((key) => [key, vi.fn(api[key as keyof Api] as (...args: never[]) => unknown)]),
  );
  core = seen as unknown as typeof core;
  useApi(seen as unknown as Api);
  const lspReal = lspPort();
  port = Object.fromEntries(
    Object.entries(lspReal).map(([key, f]) => [key, typeof f === 'function' ? vi.fn(f) : f]),
  ) as unknown as typeof port;
  useLspPort(port as unknown as LspPort);
  await Promise.all([settings.load(), app.load(), cli.load(), keymap.load()]);
  await Promise.all(SETTINGS.map((entry) => entry.view()));
}, 60_000);

beforeEach(() => {
  revoke = vi.spyOn(runtime().trust, 'revoke');
  show(SettingsWindow, {});
  show(RemoveProjectDialog, {});
  show(TrustDialog, {});
});

afterEach(async () => {
  sessions.cancelTrust();
  projects.removing = null;
  ui.closeSettings();
  await settle();
  await cleanup();
  vi.restoreAllMocks();
  for (const call of [...Object.values(core), ...Object.values(port)]) (call as Mock).mockClear?.();
});

const openProjects = async (name?: string) => {
  ui.openSettings('projects');
  await there('[data-detail-head]');
  if (name) {
    const tab = all('[data-master] [role="tab"]').find((t) => t.textContent?.trim() === name);
    await click(tab as HTMLElement);
  }
  // Another project's page comes once it is read: the one before stays until then.
  const page = name ? `[data-master-page="${name}"]` : '[data-master-page]';
  await there(`${page}[data-steady="ready"] [data-setting-row="trust"]`);
};
const projectMenu = async (item: string) => {
  await click(button('[data-detail-head]', 'More'));
  await menuItem(item);
};

describe('Projects', () => {
  it('stands its list as an island of its own beside the page’s, the frame between them its edge', async () => {
    await openProjects();
    // The window's pages are an island that splits: the list one sheet, the page another.
    const list = $('[data-measure="master-list"]');
    const side = list.closest('[data-island-side]') as HTMLElement;
    expect(side).toBeTruthy();
    expect(side.className).toContain('surface-sheet');
    const split = side.parentElement as HTMLElement;
    expect(split.dataset.islandSplit).toBe('start');
    expect(split.querySelector(':scope > [data-island-gap] [data-pane-edge="settingsList"]')).toBeTruthy();
    // No line beside it; its first row level with the page's head.
    const has = (el: HTMLElement, name: string) => el.className.split(/\s+/u).includes(name);
    expect([has(list, 'border-r'), has(list, 'pt-page-gap')]).toEqual([false, true]);
    expect(split.querySelector(':scope > [data-island-view] [data-master="wide"]')).toBeTruthy();
  });

  it('draws each project with its own mark, as the switcher does, not a folder', async () => {
    await openProjects();
    const rows = all('[data-master] [role="tab"][data-item]');
    expect(rows.map((r) => r.dataset.item)).toEqual(app.projects.map((p) => p.id));
    const looks = new Set<string>();
    for (const r of rows) {
      const project = app.projects.find((p) => p.id === r.dataset.item) as ProjectItem;
      const marks = r.querySelectorAll<HTMLElement>('.project-mark');
      expect(marks, project.id).toHaveLength(1);
      // Where the folder icon stood, and nothing else drawn beside it.
      expect(r.querySelectorAll('svg:not(.project-mark svg)'), project.id).toHaveLength(0);
      // The project's own look, as a mark of it draws it.
      const own = document.createElement('div');
      const drawn = mount(ProjectMark, { target: own, props: { ...projectMeta.look(project), size: 28 } });
      flushSync();
      expect(marks[0]?.outerHTML, project.id).toBe(own.innerHTML);
      looks.add(own.innerHTML);
      await unmount(drawn);
    }
    // Not one picture for all.
    expect(looks.size).toBeGreaterThan(1);
  });

  it('stops trusting only by the dialog’s button, and the row follows', async () => {
    await openProjects();
    await there('[data-project-trust="trusted"]');
    await click(button(row('trust'), 'Review'));
    await there('[data-trust-revoke]');
    // It says the folder is trusted and offers no second trust.
    expect($('[data-trust-dialog]').textContent).toContain('You trust');
    expect(document.querySelector('[data-trust-accept]')).toBeNull();
    expect(revoke).not.toHaveBeenCalled();
    await press('Escape');
    await gone('[data-trust-revoke]');
    expect([revoke.mock.calls.length, isOpen()]).toEqual([0, true]);
    await click(button(row('trust'), 'Review'));
    await click(await there('[data-trust-revoke]'));
    expect(revoke).toHaveBeenCalledExactlyOnceWith('atlas');
    await there('[data-project-trust="untrusted"]');
    expect(isOpen()).toBe(true);
  });

  it('a folder is added by the picker and taken away by its button', async () => {
    await openProjects();
    expect(core.projectFolderAdd).not.toHaveBeenCalled();
    await projectMenu('Add folder');
    expect(core.pickFolder).toHaveBeenCalledOnce();
    expect(core.projectFolderAdd).toHaveBeenCalledExactlyOnceWith('atlas', 'C:\\src\\picked');
    const folder = await there('[data-project-folder="C:\\\\src\\\\picked"]');
    // A path: where it is cut, it gives way at its start.
    expect(folder.querySelector('[data-cut-text]')?.className).toContain('[direction:rtl]');
    expect(core.projectFolderRemove).not.toHaveBeenCalled();
    await click(folder.querySelector('button') as HTMLElement);
    expect(core.projectFolderRemove).toHaveBeenCalledExactlyOnceWith('atlas', 'C:\\src\\picked');
    await gone('[data-settings-group="folders"]');
  });

  it('asks the core what runs: a background task, or a refusal for one, leaves only Close', async () => {
    const buttons = (dialog: HTMLElement) =>
      [...dialog.querySelectorAll('button:not([data-dialog-close])')].map((b) => b.textContent?.trim());
    // A chat whose turn is over holds a background shell: the side bar shows it idle, the core does not.
    core.projectRunning.mockResolvedValueOnce({ status: 'ok', data: 1 });
    await openProjects('web-admin');
    await projectMenu('Remove…');
    let dialog = await there('[data-remove-project]');
    expect(core.projectRunning).toHaveBeenCalledWith('web-admin');
    expect([dialog.textContent?.includes('A chat is running'), buttons(dialog)]).toEqual([true, ['Close']]);
    await click(button(dialog, 'Close'));
    await gone('[data-remove-project]');
    // One starts after the dialog opened: the core refuses, and the dialog says what runs.
    await projectMenu('Remove…');
    dialog = await there('[data-remove-project]');
    expect(buttons(dialog)).toEqual(['Cancel', 'Remove']);
    core.projectRemove.mockResolvedValueOnce({
      status: 'error',
      error: { kind: 'refused', code: 'chatsRunning', message: '2 chats are running' },
    });
    core.projectRunning.mockResolvedValueOnce({ status: 'ok', data: 2 });
    await click(button(dialog, 'Remove'));
    expect([dialog.textContent?.includes('2 chats are running'), buttons(dialog)]).toEqual([true, ['Close']]);
    expect(dialog.querySelector('[role="alert"]')).toBeNull();
    await click(button(dialog, 'Close'));
    await gone('[data-remove-project]');
    // Another reason is said, with Try again.
    await projectMenu('Remove…');
    dialog = await there('[data-remove-project]');
    core.projectRemove.mockResolvedValueOnce({
      status: 'error',
      error: { kind: 'storage', code: null, message: 'disk full' },
    });
    await click(button(dialog, 'Remove'));
    expect([dialog.querySelector('[role="alert"]')?.textContent?.trim(), buttons(dialog)]).toEqual([
      'Not removed: disk full',
      ['Cancel', 'Try again'],
    ]);
    await click(button(dialog, 'Cancel'));
    await gone('[data-remove-project]');
    core.projectRemove.mockClear();
  });

  it('adds a project as the switcher does: the folder picker, then the new project’s card', async () => {
    await openProjects();
    const fresh = { id: 'fresh', name: 'fresh', path: 'C:\\src\\fresh', missing: false };
    core.pickFolder.mockResolvedValueOnce({ status: 'ok', data: fresh.path });
    core.projectAdd.mockResolvedValueOnce({ status: 'ok', data: fresh });
    await click($('[data-master-add]'));
    for (let i = 0; i < 50 && projects.added === null; i++) await settle();
    expect(core.projectAdd).toHaveBeenLastCalledWith(fresh.path);
    expect(projects.added).toBe('fresh');
    projects.added = null;
  });

  it('is removed only by the dialog’s Remove, and never while one of its chats works', async () => {
    await openProjects('loontail-launcher');
    await projectMenu('Remove…');
    const asks = await there('[data-remove-project]');
    expect(asks.textContent).toContain('A chat is running');
    expect(
      [...asks.querySelectorAll('button:not([data-dialog-close])')].map((b) => b.textContent?.trim()),
    ).toEqual(['Close']);
    await click(button(asks, 'Close'));
    await gone('[data-remove-project]');
    await openProjects('web-admin');
    await projectMenu('Remove…');
    const dialog = await there('[data-remove-project]');
    expect(dialog.textContent).toContain('The folder and its files stay.');
    expect(core.projectRemove).not.toHaveBeenCalled();
    await click(button(dialog, 'Remove'));
    await gone('[data-remove-project]');
    expect(core.projectRemove).toHaveBeenCalledExactlyOnceWith('web-admin', false);
    expect(isOpen()).toBe(true);
    expect(all('[data-master] [role="tab"]').map((t) => t.textContent?.trim())).not.toContain('web-admin');
  });

  it('a list that could not be read is read once more, says why it could not, and Try again reads it', async () => {
    const before = app.projects;
    app.projects = [];
    app.projectsRead = false;
    let answer: (value: unknown) => void = () => undefined;
    core.projectsList.mockImplementationOnce(() => new Promise((done) => (answer = done)) as never);
    ui.openSettings('projects');
    await there('[data-master-loading]');
    // While it is read once more it is on its way, not failed.
    expect(all('[data-row-state="failed"]')).toHaveLength(0);
    answer({ status: 'error', error: { kind: 'storage', message: 'The database is locked' } });
    const failed = await there('[data-row-state="failed"]');
    expect(failed.textContent).toContain('Projects could not be read');
    expect(failed.textContent).toContain('The database is locked');
    await click(button(failed, 'Try again'));
    await there('[data-master] [role="tab"]');
    expect([app.projectsRead, app.projectsFailed, app.projects.length]).toEqual([true, null, before.length]);
  });

  it('renames in Settings: the window stays, the side bar does not rename', async () => {
    await openProjects('billing-api');
    await projectMenu('Rename');
    const field = (await there('[data-detail-head] input')) as HTMLInputElement;
    field.value = 'billing';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    field.focus();
    await press('Enter');
    expect(core.projectRename).toHaveBeenCalledExactlyOnceWith('billing-api', 'billing');
    expect([$('[data-detail-head] h3').textContent, isOpen(), projects.renaming]).toEqual([
      'billing',
      true,
      null,
    ]);
    // The focus goes back to what started it: the menu's button…
    expect(document.activeElement).toBe(button('[data-detail-head]', 'More'));
    // …or the list's row (F2), after Esc too.
    const tab = all('[data-master] [role="tab"]').find(
      (t) => t.textContent?.trim() === 'billing',
    ) as HTMLElement;
    tab.focus();
    await press('F2');
    (await there('[data-detail-head] input')).focus();
    await press('Escape');
    expect([all('[data-detail-head] input').length, document.activeElement, isOpen()]).toEqual([
      0,
      tab,
      true,
    ]);
    await projects.rename('billing-api', 'billing-api', true);
  });

  it('a rename the core refuses when the focus left the field keeps it open and says why', async () => {
    await openProjects('billing-api');
    await projectMenu('Rename');
    const field = (await there('[data-detail-head] input')) as HTMLInputElement;
    // The folder stays under the name while it is renamed.
    expect($('[data-detail-head]').textContent).toContain('C:\\work\\billing-api');
    core.projectRename.mockResolvedValueOnce({
      status: 'error',
      error: { kind: 'storage', message: 'disk full' },
    });
    field.value = 'billing core';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    field.focus();
    field.blur();
    await settle();
    expect(core.projectRename).toHaveBeenCalledExactlyOnceWith('billing-api', 'billing core');
    expect($('[data-detail-head] [role="alert"]').textContent).toBe('Not saved: disk full');
    expect(($('[data-detail-head] input') as HTMLInputElement).value).toBe('billing core');
    expect($('[data-detail-head]').textContent).not.toContain('C:\\work\\billing-api');
    // The next change takes what was wrong away, and the folder is back under the name.
    field.value = 'billing';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
    expect(all('[data-detail-head] [role="alert"]')).toHaveLength(0);
    expect($('[data-detail-head]').textContent).toContain('C:\\work\\billing-api');
    field.focus();
    await press('Escape');
    expect($('[data-detail-head] h3').textContent).toBe('billing-api');
  });
});

describe('Editor and terminal', () => {
  const language = (id: string) => $(`[data-language-row="${id}"]`);
  const openEditor = async () => {
    ui.openSettings('editor');
    await there('[data-language-row="python"]');
  };
  const changes = () =>
    [port.install, port.set, port.remove, port.cancel].reduce((n, call) => n + call.mock.calls.length, 0);

  it('opening it changes nothing; Install asks first, and only the user’s click installs', async () => {
    await openEditor();
    expect(port.overview).toHaveBeenCalled();
    expect(changes()).toBe(0);
    await click(button(language('python'), 'Install: Python'));
    const dialog = await there('[data-install-dialog]');
    expect(dialog.textContent).toContain('basedpyright');
    expect(changes()).toBe(0);
    // A click that is not the user's own installs nothing.
    await click(button(dialog, 'Install'));
    await gone('[data-install-dialog]');
    expect(changes()).toBe(0);
    await click(button(language('python'), 'Install: Python'));
    await trusted(button(await there('[data-install-dialog]'), 'Install'));
    expect(port.install).toHaveBeenCalledExactlyOnceWith('python', expect.any(Function));
    expect(changes()).toBe(1);
    await there('[data-language-row="python"] [role="switch"]');
  });

  it('a language’s switch is the consent: the user’s click sets it, nothing else does', async () => {
    await openEditor();
    const knob = () => language('typescript').querySelector('[role="switch"]') as HTMLElement;
    expect(knob().getAttribute('aria-checked')).toBe('true');
    await click(knob());
    expect(port.set).not.toHaveBeenCalled();
    await trusted(knob());
    expect(port.set).toHaveBeenCalledExactlyOnceWith('typescript', false);
    expect(lsp.language('typescript')?.on).toBe(false);
  });

  it('a language’s switch moves by the user’s keys too, and a click is not kept for a later key', async () => {
    await openEditor();
    const knob = () => language('svelte').querySelector('[role="switch"]') as HTMLElement;
    const key = async (name: string, isTrusted: boolean) => {
      const event = new KeyboardEvent('keydown', { key: name, code: name, bubbles: true, cancelable: true });
      Object.defineProperty(event, 'isTrusted', { value: isTrusted });
      knob().dispatchEvent(event);
      await settle();
    };
    expect(knob().getAttribute('aria-checked')).toBe('true');
    await key(' ', false);
    expect(port.set).not.toHaveBeenCalled();
    await key(' ', true);
    expect(port.set).toHaveBeenLastCalledWith('svelte', false);
    expect(knob().getAttribute('aria-checked')).toBe('false');
    await key('Enter', true);
    expect(port.set).toHaveBeenLastCalledWith('svelte', true);
    expect(knob().getAttribute('aria-checked')).toBe('true');
    // The user's click, then a script's key: only the click sets it.
    await trusted(knob());
    await key(' ', false);
    expect(port.set.mock.calls).toEqual([
      ['svelte', false],
      ['svelte', true],
      ['svelte', false],
    ]);
    await key('Enter', true);
    expect(lsp.language('svelte')?.on).toBe(true);
  });

  it('Save automatically, Format on save, Wrap lines, Show spaces, the servers’ update and the shell are settings', async () => {
    await openEditor();
    const set = core.settingsSet;
    await click(row('autosave').querySelector('[role="switch"]') as HTMLElement);
    expect(set).toHaveBeenCalledWith('editor.autosave', false);
    await click(row('format-on-save').querySelector('[role="switch"]') as HTMLElement);
    expect(set).toHaveBeenCalledWith('editor.formatOnSave', false);
    // Off unless the user turns them on; the texts' status lines switch the same settings.
    for (const [id, key] of [
      ['wrap-lines', 'editor.wrapLines'],
      ['show-spaces', 'editor.showSpaces'],
    ] as const) {
      const knob = row(id).querySelector('[role="switch"]') as HTMLElement;
      expect(knob.getAttribute('aria-checked')).toBe('false');
      await click(knob);
      expect(set).toHaveBeenCalledWith(key, true);
      expect(settings.get(key)).toBe(true);
    }
    // The installed language servers update themselves unless the user turns it off.
    const update = row('lsp-auto-update').querySelector('[role="switch"]') as HTMLElement;
    expect(update.getAttribute('aria-checked')).toBe('true');
    await click(update);
    expect(set).toHaveBeenCalledWith('lsp.autoUpdate', false);
    await there('[data-setting-row="terminal-shell"] button');
    expect(row('terminal-shell').textContent).toContain('PowerShell 7');
    await click(row('terminal-shell').querySelector('button') as HTMLElement);
    const items = all('[data-overlay="menu"] [role="menuitemradio"]');
    expect(items.map((el) => el.textContent?.trim())).toEqual([
      'PowerShell 7',
      'Windows PowerShell',
      'Command Prompt',
      'Git Bash',
      'Ubuntu-24.04 (WSL)',
    ]);
    await click(items[1] as HTMLElement);
    expect(set).toHaveBeenCalledWith('terminal.defaultShell', 'windowsPowerShell');
    await settings.set('editor.autosave', true);
    await settings.set('editor.formatOnSave', true);
    await settings.set('editor.wrapLines', false);
    await settings.set('editor.showSpaces', false);
    await settings.set('lsp.autoUpdate', true);
    await settings.set('terminal.defaultShell', 'auto');
  });
});
