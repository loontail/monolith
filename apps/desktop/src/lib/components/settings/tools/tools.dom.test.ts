// Settings, Tools in a DOM (docs/design/redesign/context-tools.md 2.7, 2.8): the groups as the picture
// draws them, every state of the page, a switch that failed and its "Try again", the menu and Remove,
// "Check", a file that cannot be read, and Add on its kinds.

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { installDevMocks } from '$lib/dev/mocks';
import { accounts, settingsAccount, tools, ui } from '$lib/stores';
import { toolsPort, useToolsPort, type ToolsPort, type ToolsView } from '$lib/tools/port';
import { $, all, cleanup, settle, show, trusted } from '../../ui/dom';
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
      'Edit, remove issue-kit',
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
    expect(all('[data-tools-group] [data-state-view="loading"]')).toHaveLength(4);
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
    await trusted(again);
    expect(set).toHaveBeenCalledTimes(2);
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
  it('opens on MCP server; Skill makes one and the editor opens it', async () => {
    await open();
    await trusted($('[data-tools-add]'));
    expect($('[data-tools-add-dialog]').dataset.toolsAddDialog).toBe('server');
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
    await settle();
    expect(tools.add?.skill.error ?? null).toBeNull();
    expect(tools.add).toBeNull();
  });
});
