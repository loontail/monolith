// Settings, Tools in a DOM: the groups,
// every state of the page, a switch that failed and its "Try again", the menu and Remove,
// "Check", a file that cannot be read, and Add on its kinds.

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { installDevMocks } from '$lib/dev/mocks';
import { accounts, settingsAccount, tools, ui } from '$lib/stores';
import { toolsPort, useToolsPort, type ToolsPort, type ToolsView } from '$lib/tools/port';
import { $, all, cleanup, settle, show, trusted } from '@monolith/design-system/dom';
import ToolsPage from './ToolsPage.svelte';

let mock: ToolsPort;
let port: ToolsPort;
const ok = <T>(data: T) => ({ status: 'ok' as const, data });
const text = (el: Element) => (el.textContent ?? '').replace(/\s+/gu, ' ').trim();
const group = (g: string) => $(`[data-tools-group="${g}"]`);
const rowOf = (id: string) => $(`[data-tool-row="${id}"]`);
const view = (over: Partial<ToolsView> = {}): ToolsView => ({
  rows: [],
  problems: [],
  serversCheckedAt: 1,
  truncated: false,
  ...over,
});

beforeAll(async () => {
  await installDevMocks('ref');
  await accounts.load();
  mock = toolsPort();
}, 60_000);

beforeEach(() => {
  port = { ...mock };
  useToolsPort(port);
  const personal = accounts.live.find((v) => v.profile.label === 'Claude Personal')?.profile.id ?? '';
  settingsAccount.pick(personal);
});

afterEach(async () => {
  await cleanup();
  tools.close();
  tools.forget();
  settingsAccount.closed();
  ui.settings.focus = null;
  useToolsPort(mock);
  vi.restoreAllMocks();
});

const open = async () => {
  show(ToolsPage, {});
  for (let i = 0; i < 20 && tools.view === null && tools.error === null; i++) await settle();
  await settle();
};

describe('the page', () => {
  it('lists each group as the picture does: name, whose, the switch and the menu', async () => {
    await open();
    expect(all('[data-tools-group]').map((g) => g.dataset.toolsGroup)).toEqual([
      'server',
      'skill',
      'plugin',
      'hook',
    ]);
    expect(text(group('server'))).toBe(
      'MCP servers browser All projects database All projects issue-tracker atlas',
    );
    expect(text(group('skill'))).toBe('Skills deploy atlas pdf All projects release-notes atlas');
    expect(text(group('plugin'))).toBe('Plugins issue-kit All projects');
    expect(text(group('hook'))).toBe('Hooks format.ps1 atlas');
    const deploy = $('[data-tool-switch="skill:deploy"]');
    expect(deploy.getAttribute('aria-checked')).toBe('false');
    expect($('[data-tool-row="plugin:issue-kit"] [aria-haspopup="menu"]').getAttribute('aria-label')).toBe(
      'Options, update, remove issue-kit',
    );
    expect($('[data-tool-row="skill:pdf"] [aria-haspopup="menu"]').getAttribute('aria-label')).toBe(
      'Edit, remove pdf',
    );
    expect($('[data-tool-row="hook:format"] [data-tip]').dataset.tip).toBe(
      'PostToolUse\nWrite|Edit\nformat.ps1',
    );
  });

  it('says it reads, then why it could not, and "Try again" reads again', async () => {
    let answer: (v: Awaited<ReturnType<ToolsPort['open']>>) => void = () => {};
    port.open = vi.fn(() => new Promise<Awaited<ReturnType<ToolsPort['open']>>>((done) => (answer = done)));
    show(ToolsPage, {});
    await settle();
    // One spinner, in the first group's card, as every page of Settings waits; nothing is said of the
    // groups yet.
    expect(all('[data-settings-page] [data-state-view="loading"]')).toHaveLength(1);
    expect(all('[data-tools-reading] [data-state-view="loading"]')).toHaveLength(1);
    expect(all('[data-tools-group]')).toHaveLength(0);
    answer({ status: 'error', error: { kind: 'storage', code: null, message: 'the database is locked' } });
    await settle();
    expect(text($('[data-tools-error]'))).toContain('the database is locked');
    expect(all('[data-tools-group]')).toHaveLength(0);
    port.open = vi.fn(async () => ok(view()));
    await trusted($('[data-tools-error] button'));
    await settle();
    expect(port.open).toHaveBeenCalledOnce();
    expect(all('[data-tools-error]')).toHaveLength(0);
    expect(all('[data-tools-group] [data-state-view="empty"]').map(text)).toEqual([
      'No MCP servers',
      'No skills',
      'No plugins',
      'No hooks',
    ]);
  });

  it('keeps the rows that show, out of reach, for a moment while another account’s are read', async () => {
    await open();
    const before = text(group('skill'));
    const other = accounts.live.find((a) => a.profile.id !== settingsAccount.current?.profile.id);
    if (!other) throw new Error('one account');
    let answer: (v: Awaited<ReturnType<ToolsPort['open']>>) => void = () => {};
    port.open = vi.fn(() => new Promise<Awaited<ReturnType<ToolsPort['open']>>>((done) => (answer = done)));
    settingsAccount.pick(other.profile.id);
    await settle();
    expect(port.open).toHaveBeenCalledOnce();
    const list = $('[data-tools-list]');
    expect([list.dataset.steady, list.hasAttribute('inert'), before.length > 0]).toEqual([
      'pending',
      true,
      true,
    ]);
    // Past the moment a line of spinner stands in their place.
    await vi.waitFor(() => expect(all('[data-tools-list] > [data-steady-late]')).toHaveLength(1));
    expect(all('[data-tools-list] [data-tools-group]').length).toBe(0);
    answer(ok(view()));
    await settle();
    expect(text(group('skill'))).toBe('Skills No skills');
    expect([list.dataset.steady, list.hasAttribute('inert')]).toEqual(['ready', false]);
  });

  it('says the servers were never seen, and "Check" starts them once', async () => {
    port.open = vi.fn(async () => ok(view({ serversCheckedAt: null })));
    port.probe = vi.fn(async () => ok({ servers: [], pending: false, asOf: 1 }));
    await open();
    expect(text(group('server'))).toBe('MCP servers Not checked yet Check');
    await trusted($('[data-tools-check]'));
    expect(port.probe).toHaveBeenCalledOnce();
  });

  it('says which file cannot be read, with Open for a project and Show in folder for the account', async () => {
    port.open = vi.fn(async () =>
      ok(
        view({
          problems: [
            {
              file: { kind: 'project', projectId: 'atlas' },
              scope: { kind: 'project', projectId: 'atlas', label: 'atlas' },
              place: 'C:\\src\\atlas\\.claude\\settings.json',
              code: 'settingsInvalid',
              line: 12,
            },
            {
              file: { kind: 'user' },
              scope: { kind: 'user', projectId: null, label: '' },
              place: 'C:\\x\\settings.json',
              code: 'settingsReadOnly',
              line: null,
            },
          ],
        }),
      ),
    );
    await open();
    expect(all('[data-file-problem]').map(text)).toEqual([
      'settings.json of atlas is not valid JSON, line 12 Open',
      expect.stringContaining('settings.json'),
    ]);
    expect(text(all('[data-file-problem]')[1] as HTMLElement)).toContain('Show in folder');
  });
});

describe('a row', () => {
  it('whose switch failed is put back, says why, and "Try again" sends it once more', async () => {
    await open();
    const set = vi.fn(async () => ({
      status: 'error' as const,
      error: { kind: 'refused' as const, code: 'settingsReadOnly', message: 'x' },
    }));
    port.set = set;
    await trusted($('[data-tool-switch="skill:pdf"]'));
    await settle();
    expect(set).toHaveBeenCalledOnce();
    expect($('[data-tool-switch="skill:pdf"]').getAttribute('aria-checked')).toBe('true');
    expect(text(rowOf('skill:pdf'))).toContain('settings.json is marked read-only');
    const again = [...rowOf('skill:pdf').querySelectorAll('button')].find(
      (b) => b.textContent?.trim() === 'Try again',
    );
    if (!again) throw new Error('no Try again');
    again.focus();
    await trusted(again);
    expect(set).toHaveBeenCalledTimes(2);
    // It failed again: the same button keeps the focus.
    expect(document.activeElement).toBe(again);
    port.set = vi.fn(mock.set);
    await trusted(again);
    // It went through: the switch it was for has the focus.
    await vi.waitFor(() => expect(document.activeElement).toBe($('[data-tool-switch="skill:pdf"]')));
  });

  it("keeps the switch's and the menu's places where it has neither", async () => {
    const base = {
      scope: { kind: 'user' as const, projectId: null, label: '' },
      on: false,
      needsSignIn: false,
      server: null,
      pluginId: null,
      hook: null,
      parked: false,
      place: null,
      etag: null,
    };
    port.open = vi.fn(async () =>
      ok(
        view({
          rows: [
            {
              ...base,
              id: 's1',
              group: 'server',
              name: 'org',
              switchable: true,
              locked: 'managed',
              menu: [],
            },
            {
              ...base,
              id: 's2',
              group: 'skill',
              name: 'brand',
              switchable: false,
              locked: 'synced',
              menu: ['accountSettings'],
            },
          ],
        }),
      ),
    );
    await open();
    const slots = (id: string) =>
      [...rowOf(id).children].map((c) => c.getAttribute('aria-hidden') === 'true');
    // Name, whose, the switch (or its place), the menu (or its place).
    expect(slots('s1').slice(-2)).toEqual([false, true]);
    expect(slots('s2').slice(-2)).toEqual([true, false]);
    expect(rowOf('s2').querySelector('[aria-haspopup="menu"]')?.getAttribute('aria-label')).toBe(
      'Open account settings: brand',
    );
  });

  it('asks before Remove, and the question names whose it is', async () => {
    await open();
    tools.startRemove(tools.view?.rows.find((r) => r.id === 'skill:deploy') ?? (null as never));
    await settle();
    const dialog = $('[role="alertdialog"]');
    expect(text(dialog)).toContain('Remove deploy?');
    expect(text(dialog)).toContain('From atlas');
  });
});

describe('Add', () => {
  it('of an MCP server: the first registry lists as it opens, typing stays in the field, a paste fills the form, Search searches', async () => {
    const search = vi.fn(port.search);
    port.search = search;
    await open();
    await trusted($('[data-tools-add]'));
    // The first registry that is on lists its servers without a click.
    await vi.waitFor(() => expect(all('[data-tools-entry]').length).toBeGreaterThan(0));
    expect(search).toHaveBeenCalledExactlyOnceWith('official', '', null, false);
    const field = $('[data-tools-find] input') as HTMLInputElement;
    field.focus();
    for (const typed of ['p', 'py', 'pyt', 'python']) {
      field.value = typed;
      field.dispatchEvent(new Event('input', { bubbles: true }));
      await settle();
      expect(document.activeElement, typed).toBe(field);
      expect(tools.add?.server.phase).toBe('find');
    }
    // What is typed is sent only when the user sends it.
    expect(search).toHaveBeenCalledOnce();
    await trusted($('[data-tools-search]'));
    await vi.waitFor(() => expect(search).toHaveBeenLastCalledWith('official', 'python', null, false));
    const paste = new Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(paste, 'clipboardData', {
      value: { getData: () => 'npx -y @example/tracker-mcp' },
    });
    field.dispatchEvent(paste);
    await settle();
    expect(paste.defaultPrevented).toBe(true);
    expect(tools.add?.server.phase).toBe('form');
    expect(tools.add?.server.form.command).toBe('npx');
  });

  it('of an MCP server: another search leaves the servers that show for a moment, then its wait', async () => {
    const answers: (() => void)[] = [];
    const search = port.search;
    port.search = async (...args) => {
      const answer = await search(...args);
      if (args[1] !== '') await new Promise<void>((done) => answers.push(done));
      return answer;
    };
    await open();
    await trusted($('[data-tools-add]'));
    await vi.waitFor(() => expect(all('[data-tools-entry]').length).toBeGreaterThan(0));
    const before = all('[data-tools-entry]').map((e) => e.dataset.toolsEntry);
    const field = $('[data-tools-find] input') as HTMLInputElement;
    field.value = 'python';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
    await trusted($('[data-tools-search]'));
    await vi.waitFor(() => expect(answers).toHaveLength(1));
    // Past the moment the list gives way to one spinner in its place, busy.
    await vi.waitFor(() =>
      expect([
        all('[data-tools-entry]').length,
        $('[data-tools-results]').dataset.toolsResults,
        all('[data-tools-results] [data-state-view="loading"]').length,
      ]).toEqual([0, 'searching', 1]),
    );
    for (const done of answers.splice(0)) done();
    await settle();
    expect($('[data-tools-results]').dataset.toolsResults).toBe('ready');
    // Once its spinner stood its time alone.
    await vi.waitFor(() =>
      expect([all('[data-tools-results] [data-state-view="loading"]').length, before.length > 0]).toEqual([
        0,
        true,
      ]),
    );
  });

  it('opens on MCP server; Skill makes one and the editor opens it', async () => {
    await open();
    await trusted($('[data-tools-add]'));
    expect($('[data-tools-add-dialog]').dataset.toolsAddDialog).toBe('server');
    // Centred as it opens, then its top stays while the kind and the form change.
    await new Promise((resolve) => requestAnimationFrame(resolve));
    await settle();
    expect($('[data-tools-add-dialog]').hasAttribute('data-steady')).toBe(true);
    expect(all('[data-tools-add-dialog] [role="radio"]').map(text)).toEqual([
      'MCP server',
      'Skill',
      'Plugin',
      'Hook',
    ]);
    tools.add?.pick('skill');
    await settle();
    const create = vi.fn(port.skillCreate);
    port.skillCreate = create;
    const name = $('[data-tools-skill-form] input') as HTMLInputElement;
    name.value = 'changelog';
    name.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
    await trusted($('[data-tools-skill-create]'));
    await vi.waitFor(() => expect(create).toHaveBeenCalledOnce());
    expect(create.mock.calls[0]?.[2]).toBe('changelog');
    // The made skill opens in the editor, and the dialog closes.
    await vi.waitFor(() => expect(tools.add).toBeNull());
  });
});
