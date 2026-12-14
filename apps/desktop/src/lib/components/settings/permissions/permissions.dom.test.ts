// Settings, Permissions in a DOM: the groups and their
// states, X and Undo with the focus in the row (the user's own clicks alone), what the organization set,
// and files that cannot be read.

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { installDevMocks } from '$lib/dev/mocks';
import { runtime, useRuntime } from '$lib/runtime';
import type { PermissionsPort, Runtime } from '$lib/runtime/ports';
import type { FileProblem, RuleRow, RulesView } from '$lib/runtime/types';
import { accounts, ownSetup, rules, settingsAccount, ui } from '$lib/stores';
import { $, all, cleanup, click, settle, show, trusted } from '@monolith/design-system/dom';
import OwnSetup from '../OwnSetup.svelte';
import PermissionsPage from './PermissionsPage.svelte';

const row = (raw: string, extra: Partial<RuleRow> = {}): RuleRow => ({
  file: { kind: 'user' },
  list: 'allow',
  index: 0,
  raw,
  scope: { kind: 'user', projectId: null, label: '' },
  place: 'C:\\x\\settings.json',
  etag: 'e1',
  locked: false,
  inEffect: true,
  ...extra,
});
const ofAtlas = (raw: string, extra: Partial<RuleRow> = {}) =>
  row(raw, {
    file: { kind: 'local', projectId: 'atlas' },
    scope: { kind: 'local', projectId: 'atlas', label: 'atlas' },
    place: 'C:\\src\\atlas\\.claude\\settings.local.json',
    ...extra,
  });
const view = (rows: RuleRow[], extra: Partial<RulesView> = {}): RulesView => ({
  rows,
  problems: [],
  managedOnly: false,
  truncated: false,
  ...extra,
});

const ok = <T>(data: T) => ({ status: 'ok' as const, data });
const port = {
  list: vi.fn<PermissionsPort['list']>(),
  remove: vi.fn<PermissionsPort['remove']>(),
  restore: vi.fn<PermissionsPort['restore']>(),
  showFile: vi.fn<PermissionsPort['showFile']>(),
};
let before: Runtime;

beforeAll(async () => {
  await installDevMocks('ref');
  await accounts.load();
  before = runtime();
}, 60_000);

beforeEach(() => {
  useRuntime({ ...before, permissions: port });
  port.list.mockResolvedValue(ok(view([row('Bash(git push:*)'), ofAtlas('Read(./.env)', { list: 'deny' })])));
  port.remove.mockResolvedValue(ok({ etag: 'e2', undo: 'rule-1' }));
  port.restore.mockResolvedValue(ok({ before: 'e2', etag: 'e3', index: 0 }));
  port.showFile.mockResolvedValue(ok(null));
});

afterEach(async () => {
  await cleanup();
  rules.forget();
  settingsAccount.closed();
  ui.settings.focus = null;
  useRuntime(before);
  vi.clearAllMocks();
});

const open = async () => {
  show(PermissionsPage, {});
  await settle();
};
const card = (list: string) => $(`[data-rules="${list}"] [data-card]`);
const rule = (raw: string) => $(`[data-rule="${raw}"]`);
const button = (raw: string) => rule(raw).querySelector('button') as HTMLButtonElement;
const text = (el: HTMLElement) => el.textContent.replace(/\s+/gu, ' ').trim();

describe('the page', () => {
  it('lists the rules in words under their list, with whose they are', async () => {
    await open();
    expect(port.list).toHaveBeenCalledExactlyOnceWith(settingsAccount.current?.profile.id);
    expect(text(card('allow'))).toBe('git push * All projects');
    expect(text(card('ask'))).toBe('No rules');
    expect(text(card('deny'))).toBe('Read .env atlas');
    expect(button('Bash(git push:*)').getAttribute('aria-label')).toBe('Remove git push *');
    expect($('[data-rule="Read(./.env)"] [data-tip]').dataset.tip).toBe(
      'Read(./.env)\nC:\\src\\atlas\\.claude\\settings.local.json',
    );
  });

  it('says that it reads, and why it could not; "Try again" keeps the focus while it reads', async () => {
    let answer: (v: Awaited<ReturnType<PermissionsPort['list']>>) => void = () => {};
    port.list.mockReturnValueOnce(new Promise((r) => (answer = r)));
    await open();
    // A spinner in its card, which a screen reader hears as Loading.
    expect(text(card('allow'))).toBe('Loading…');
    expect(card('allow').querySelector('[data-state-view="loading"] .spinner')).not.toBeNull();
    // Nothing is said of the other lists before they were read.
    expect(all('[data-rules]').map((el) => el.dataset.rules)).toEqual(['allow']);
    answer({ status: 'error', error: { kind: 'storage', code: null, message: 'no database' } });
    await settle();
    expect(text($('[data-rules-error]'))).toContain('The rules could not be read: no database');
    expect(all('[data-rules]')).toHaveLength(0);
    const again = $('[data-rules-error] button') as HTMLButtonElement;
    expect(again.textContent?.trim()).toBe('Try again');
    port.list.mockReturnValueOnce(new Promise((r) => (answer = r)));
    again.focus();
    await click(again);
    expect($('[data-rules-error] button')).toBe(again);
    expect(again.getAttribute('aria-busy')).toBe('true');
    expect(document.activeElement).toBe(again);
    answer(ok(view([row('Bash(git push:*)')])));
    await settle();
    expect(text(card('allow'))).toBe('git push * All projects');
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Remove git push *');
  });

  it('keeps the rules that show, out of reach, for a moment while another account’s are read', async () => {
    await open();
    const other = accounts.live.find((a) => a.profile.id !== settingsAccount.current?.profile.id);
    if (!other) throw new Error('one account');
    let answer: (v: Awaited<ReturnType<PermissionsPort['list']>>) => void = () => {};
    port.list.mockReturnValueOnce(new Promise((r) => (answer = r)));
    settingsAccount.pick(other.profile.id);
    await settle();
    expect(port.list).toHaveBeenLastCalledWith(other.profile.id);
    const list = $('[data-rules-list]');
    expect([list.dataset.steady, list.hasAttribute('inert')]).toEqual(['pending', true]);
    // Past the moment a line of spinner stands in their place.
    await vi.waitFor(() => expect(all('[data-rules-list] > [data-steady-late]')).toHaveLength(1));
    expect(all('[data-rules-list] [data-rules]')).toHaveLength(0);
    answer(ok(view([row('Bash(npm test:*)')])));
    await settle();
    expect(text(card('allow'))).toBe('npm test * All projects');
    expect([list.dataset.steady, list.hasAttribute('inert')]).toEqual(['ready', false]);
  });

  it('the focus stays where the user took it while the rules were read again', async () => {
    port.list.mockResolvedValueOnce({
      status: 'error',
      error: { kind: 'storage', code: null, message: 'no database' },
    });
    await open();
    let answer: (v: Awaited<ReturnType<PermissionsPort['list']>>) => void = () => {};
    port.list.mockReturnValueOnce(new Promise((r) => (answer = r)));
    const again = $('[data-rules-error] button') as HTMLButtonElement;
    again.focus();
    await click(again);
    const account = $('[data-account-select]');
    account.focus();
    answer(ok(view([row('Bash(git push:*)')])));
    await settle();
    expect(text(card('allow'))).toBe('git push * All projects');
    expect(document.activeElement).toBe(account);
  });

  it('says why a later read failed, above what was read before, and claims no empty list meanwhile', async () => {
    await open();
    port.remove.mockResolvedValueOnce({
      status: 'error',
      error: { kind: 'refused', code: 'settingsChanged', message: 'x' },
    });
    port.list.mockResolvedValueOnce({
      status: 'error',
      error: { kind: 'storage', code: null, message: 'the database is locked' },
    });
    await trusted(button('Bash(git push:*)'));
    expect(text($('[data-rules-error]'))).toBe(
      'The rules could not be read: the database is locked Try again',
    );
    expect(text(card('allow'))).toBe('git push * The file changed. Try again. All projects');
    expect(text(card('deny'))).toBe('Read .env atlas');
    expect(all('[data-rules="ask"]')).toHaveLength(0);
    // Try again that fails once more keeps its place and the focus.
    port.list.mockResolvedValueOnce({
      status: 'error',
      error: { kind: 'storage', code: null, message: 'still locked' },
    });
    const again = $('[data-rules-error] button');
    again.focus();
    await click(again);
    expect(text($('[data-rules-error]'))).toBe('The rules could not be read: still locked Try again');
    expect(document.activeElement).toBe(again);
    await click(again);
    expect(all('[data-rules-error]')).toHaveLength(0);
    expect(text(card('ask'))).toBe('No rules');
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Remove git push *');
  });

  it('says what a rule is and where it stands in its tooltip, a line each', async () => {
    const raw = 'Bash(npm test)\nC:\\Users\\me\\.claude\\settings.local.json';
    port.list.mockResolvedValue(ok(view([row(raw)])));
    await open();
    const shown = 'Bash(npm test)⟨U+000A⟩C:\\Users\\me\\.claude\\settings.local.json';
    const tip = $('[data-rule] [data-tip]');
    expect(tip.dataset.tip).toBe(`${shown}\nC:\\x\\settings.json`);
    expect(tip.dataset.tipLines).toBe('');
    expect(text($('[data-rule]'))).toBe(`${shown} All projects`);
  });

  it('marks each account with the letter of its short name', async () => {
    const personal = accounts.live.find((v) => v.profile.label === 'Claude Personal')?.profile.id ?? '';
    settingsAccount.pick(personal);
    await open();
    expect($('[data-account-select] [data-letters]').dataset.letters).toBe('P');
  });

  it('says that the accounts are on their way, why they could not be read, and has none only when read', async () => {
    const live = vi.spyOn(accounts, 'live', 'get').mockReturnValue([]);
    const ready = vi.spyOn(accounts, 'ready', 'get').mockReturnValue(false);
    const list = vi.spyOn(runtime().profiles, 'list').mockResolvedValueOnce({
      status: 'error',
      error: { kind: 'unavailable', code: 'offline', message: 'the runtime is not there' },
    });
    try {
      await open();
      await new Promise((done) => setTimeout(done, 200));
      await settle();
      expect(all('[data-settings-page] [data-state-view="loading"]')).toHaveLength(1);
      expect($('[data-settings-page]').textContent).not.toContain('No AI accounts');
      // A stand-in is not watched: the page is shown again on what the store knows.
      await cleanup();
      ready.mockRestore();
      await accounts.load();
      await open();
      expect(text($('[data-rules-accounts]'))).toBe(
        'AI accounts could not be read the runtime is not there Try again',
      );
      await click($('[data-rules-accounts] button'));
      await settle();
      expect(list).toHaveBeenCalledTimes(2);
      expect(accounts.failed).toBeNull();
      expect(text($('[data-rules-accounts]'))).toBe('No AI accounts Add an account');
      expect(document.activeElement?.textContent?.trim()).toBe('Add an account');
      expect(port.list).not.toHaveBeenCalled();
    } finally {
      live.mockRestore();
      ready.mockRestore();
      list.mockRestore();
    }
  });

  it('another account is read anew', async () => {
    await open();
    await trusted(button('Bash(git push:*)'));
    expect(rule('Bash(git push:*)').dataset.ruleState).toBe('removed');
    const other = accounts.live[1]?.profile.id ?? '';
    settingsAccount.pick(other);
    await settle();
    expect(port.list).toHaveBeenLastCalledWith(other);
    expect(rule('Bash(git push:*)').dataset.ruleState).toBe('set');
  });

  it('opens on the account a link names', async () => {
    const other = accounts.live[2]?.profile.id ?? '';
    ui.settings.focus = { account: other };
    await open();
    expect(port.list).toHaveBeenLastCalledWith(other);
    expect(ui.settings.focus).toBe(null);
  });

  it('says that there are more rules than it lists', async () => {
    port.list.mockResolvedValue(ok(view([row('WebFetch')], { truncated: true })));
    await open();
    expect(text($('[data-rules-truncated]'))).toBe('There are more rules than are listed here');
  });
});

describe('X and Undo', () => {
  it('a removed rule stays, struck, and the focus is on Undo; Undo puts it back', async () => {
    await open();
    button('Bash(git push:*)').focus();
    await trusted(button('Bash(git push:*)'));
    const gone = rule('Bash(git push:*)');
    expect(text(gone)).toBe('git push * Removed Undo');
    expect(gone.querySelector('.line-through')?.textContent).toBe('git push *');
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Undo the removal of git push *');
    await trusted(button('Bash(git push:*)'));
    expect(text(rule('Bash(git push:*)'))).toBe('git push * All projects');
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Remove git push *');
    expect(port.remove).toHaveBeenCalledTimes(1);
    expect(port.restore).toHaveBeenCalledTimes(1);
  });

  it('a click that is not the user’s own removes nothing and puts nothing back', async () => {
    await open();
    await click(button('Read(./.env)'));
    button('Read(./.env)').click();
    await settle();
    expect(port.remove).not.toHaveBeenCalled();
    expect(rule('Read(./.env)').dataset.ruleState).toBe('set');
    await trusted(button('Read(./.env)'));
    await click(button('Read(./.env)'));
    expect(port.restore).not.toHaveBeenCalled();
    expect(rule('Read(./.env)').dataset.ruleState).toBe('removed');
  });

  it('a Deny rule is removed the same way', async () => {
    await open();
    await trusted(button('Read(./.env)'));
    expect(port.remove.mock.calls[0]?.[1]).toEqual({
      file: { kind: 'local', projectId: 'atlas' },
      list: 'deny',
      index: 0,
      raw: 'Read(./.env)',
      etag: 'e1',
    });
    expect(text(rule('Read(./.env)'))).toBe('Read .env Removed Undo');
  });

  it('a refusal stands in the row', async () => {
    port.remove.mockResolvedValue({
      status: 'error',
      error: { kind: 'refused', code: 'settingsReadOnly', message: 'x' },
    });
    await open();
    await trusted(button('Read(./.env)'));
    expect(text(rule('Read(./.env)').querySelector('[role="alert"]') as HTMLElement)).toBe(
      'settings.local.json of atlas is marked read-only',
    );
    expect(rule('Read(./.env)').dataset.ruleState).toBe('set');
  });

  it("what the organization set cannot be removed, and the others' rules say that they are not used", async () => {
    port.list.mockResolvedValue(
      ok(
        view(
          [
            row('Bash(curl:*)', {
              file: { kind: 'managed', index: 0 },
              scope: { kind: 'managed', projectId: null, label: '' },
              list: 'deny',
              locked: true,
              etag: '',
            }),
            row('WebFetch', { inEffect: false }),
          ],
          { managedOnly: true },
        ),
      ),
    );
    await open();
    expect(text(rule('Bash(curl:*)'))).toBe('curl * Organization');
    expect(button('Bash(curl:*)').getAttribute('aria-disabled')).toBe('true');
    expect(button('Bash(curl:*)').dataset.tip).toBe('Set by your organization');
    await trusted(button('Bash(curl:*)'));
    expect(port.remove).not.toHaveBeenCalled();
    expect(text(rule('WebFetch'))).toBe('WebFetch All projects Not used');
    expect(rule('WebFetch').dataset.ruleState).toBe('unused');
    await trusted(button('WebFetch'));
    expect(port.remove).toHaveBeenCalledTimes(1);
  });

  it("the user's own setup is asked about first", async () => {
    // An account without a folder of its own uses the user's own setup.
    const allows = vi.spyOn(accounts, 'view').mockImplementation((id) => {
      const view = accounts.list.find((v) => v.profile.id === id);
      return (view && { ...view, profile: { ...view.profile, homeDir: null } }) as never;
    });
    show(OwnSetup, {});
    await open();
    await trusted(button('Read(./.env)'));
    expect(ownSetup.asking).toBe(settingsAccount.current?.profile.id);
    expect(text($('[role="alertdialog"]'))).toContain('Change your own Claude Code setup?');
    expect(port.remove).not.toHaveBeenCalled();
    ownSetup.answer(false);
    await settle();
    expect(port.remove).not.toHaveBeenCalled();
    expect(rule('Read(./.env)').dataset.ruleState).toBe('set');
    allows.mockRestore();
  });
});

describe('files that cannot be read', () => {
  const problem = (extra: Partial<FileProblem>): FileProblem => ({
    file: { kind: 'user' },
    scope: { kind: 'user', projectId: null, label: '' },
    place: 'C:\\x\\settings.json',
    code: 'settingsLink',
    line: null,
    ...extra,
  });

  it('stand above the groups with what can be done; one that cannot be shown says so', async () => {
    const atlas = problem({
      file: { kind: 'project', projectId: 'atlas' },
      scope: { kind: 'project', projectId: 'atlas', label: 'atlas' },
      place: 'C:\\src\\at\u202elas\\.claude\\settings.json',
      code: 'settingsInvalid',
      line: 12,
    });
    const managed = problem({
      file: { kind: 'managed', index: 1 },
      scope: { kind: 'managed', projectId: null, label: '' },
      place: 'C:\\m\\10.json',
      code: 'settingsInvalid',
    });
    port.list.mockResolvedValue(ok(view([], { problems: [problem({}), atlas, managed] })));
    port.showFile.mockResolvedValue({
      status: 'error',
      error: { kind: 'platform', code: 'notShown', message: 'x' },
    });
    await open();
    const rows = all('[data-rules-problems] [data-file-problem]');
    expect(rows.map(text)).toEqual([
      'settings.json is a link Show in folder',
      'settings.json of atlas is not valid JSON, line 12 Open',
      'C:\\m\\10.json is not valid JSON',
    ]);
    // A file that was not read may hold rules of any list: none is said to have none.
    expect(all('[data-rules]')).toHaveLength(0);
    // The reason is read whole; the tooltip has the file, its hidden characters as tokens.
    const reason = rows[1]?.querySelector('[data-tip]') as HTMLElement;
    expect(reason.classList.contains('wrap-anywhere') && !reason.classList.contains('truncate')).toBe(true);
    expect(reason.dataset.tip).toBe('C:\\src\\at⟨U+202E⟩las\\.claude\\settings.json');
    await click(rows[1]?.querySelector('button') as HTMLElement);
    expect(port.showFile).not.toHaveBeenCalled();
    await trusted(rows[0]?.querySelector('button') as HTMLElement);
    expect(port.showFile).toHaveBeenLastCalledWith(settingsAccount.current?.profile.id, { kind: 'user' });
    expect(text(rows[0] as HTMLElement)).toContain('The folder could not be opened');
    await trusted(rows[1]?.querySelector('button') as HTMLElement);
    expect(port.showFile).toHaveBeenLastCalledWith(settingsAccount.current?.profile.id, {
      kind: 'project',
      projectId: 'atlas',
    });
  });

  it('leave the lists that were found, and no list says it has no rules', async () => {
    port.list.mockResolvedValue(
      ok(view([ofAtlas('Read(./.env)', { list: 'deny' })], { problems: [problem({})] })),
    );
    await open();
    expect(all('[data-rules]').map((el) => el.dataset.rules)).toEqual(['deny']);
    expect($('[data-settings-page]').textContent).not.toContain('No rules');
  });
});

it('nothing is kept when the page goes', async () => {
  await open();
  await trusted(button('Read(./.env)'));
  await cleanup();
  expect([rules.profileId, rules.items.length]).toEqual([null, 0]);
});
