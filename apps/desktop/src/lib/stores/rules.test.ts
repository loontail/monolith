// The store of Settings, Permissions: what it reads and when, what a click sends, and what it makes of
// the answers; the question before the user's own setup; the account the pages are about.

import { describe, expect, it, vi, type Mock } from 'vitest';
import { notConnected } from '$lib/runtime';
import type { PermissionsPort, Runtime } from '$lib/runtime/ports';
import type { CommandError, ProfileView, RuleRow, RulesView } from '$lib/runtime/types';
import { OwnSetupStore } from './ownSetup.svelte';
import { RulesStore } from './rules.svelte';
import { SettingsAccountStore } from './settingsAccount.svelte';

const ok = <T>(data: T) => ({ status: 'ok' as const, data });
const refused = (code: string): { status: 'error'; error: CommandError } => ({
  status: 'error',
  error: { kind: 'refused', code, message: code },
});

const row = (raw: string, index: number, extra: Partial<RuleRow> = {}): RuleRow => ({
  file: { kind: 'user' },
  list: 'allow',
  index,
  raw,
  scope: { kind: 'user', projectId: null, label: '' },
  place: 'settings.json',
  etag: 'e1',
  locked: false,
  inEffect: true,
  ...extra,
});
const view = (...rows: RuleRow[]): RulesView => ({
  rows,
  problems: [],
  managedOnly: false,
  truncated: false,
});

type Fakes = { [K in keyof PermissionsPort]: Mock<PermissionsPort[K]> };

function make(port: Partial<Record<keyof PermissionsPort, unknown>> = {}) {
  const permissions = {
    list: vi.fn(async () => ok(view(row('a', 0), row('b', 1)))),
    remove: vi.fn(async () => ok({ etag: 'e2', undo: 'rule-1' })),
    restore: vi.fn(async () => ok({ before: 'e2', etag: 'e3', index: 0 })),
    showFile: vi.fn(async () => ok(null)),
    ...port,
  } as Fakes;
  const ownSetup = vi.fn(async () => true);
  const openFile = vi.fn();
  const rt = { ...notConnected, available: true, permissions } as unknown as Runtime;
  const store = new RulesStore({ rt: () => rt, ownSetup, openFile });
  return { store, permissions, ownSetup, openFile };
}
const keyOf = (store: RulesStore, raw: string) => store.items.find((i) => i.row.raw === raw)?.key ?? -1;
/** The user's own click; a script's is not trusted. */
const user = { isTrusted: true, detail: 1 };
const script = { isTrusted: false, detail: 1 };

describe('RulesStore', () => {
  it('reads an account once it is shown, and keeps nothing of another one', async () => {
    const { store, permissions } = make();
    expect(permissions.list).not.toHaveBeenCalled();
    const opening = store.open('p1');
    expect([store.loading, store.ready]).toEqual([true, false]);
    await opening;
    expect([store.loading, store.ready, store.items.length]).toEqual([false, true, 2]);
    await store.remove(keyOf(store, 'a'), user);
    expect(store.items[0]?.gone).toBe('rule-1');
    await store.open('p2');
    expect(store.items.map((i) => i.gone)).toEqual([null, null]);
    expect(permissions.list.mock.calls).toEqual([['p1'], ['p2']]);
    store.close();
    expect([store.profileId, store.items.length]).toEqual([null, 0]);
  });

  it('shows at once what it showed of the account when the page comes back, and reads it again', async () => {
    let answer: (v: ReturnType<typeof ok<RulesView>>) => void = () => {};
    const { store, permissions } = make();
    await store.open('p1');
    await store.remove(keyOf(store, 'a'), user);
    const kept = keyOf(store, 'b');
    store.close();
    permissions.list.mockReturnValueOnce(new Promise((r) => (answer = r)));
    const opening = store.open('p1');
    // The rules as they were, without the removal and its Undo, while they are read again.
    expect([store.ready, store.loading]).toEqual([true, true]);
    expect(store.items.map((i) => [i.row.raw, i.gone])).toEqual([['b', null]]);
    answer(ok(view(row('b', 0), row('c', 1))));
    await opening;
    expect(store.items.map((i) => i.row.raw)).toEqual(['b', 'c']);
    expect(keyOf(store, 'b')).toBe(kept);
    // Another account's rules are not those.
    store.close();
    const other = store.open('p2');
    expect([store.ready, store.items.length]).toEqual([false, 0]);
    await other;
    // Forgotten, the page waits for them again.
    store.close();
    store.forget();
    const again = store.open('p2');
    expect(store.ready).toBe(false);
    await again;
  });

  it('a read that comes late is not shown', async () => {
    let first: (v: unknown) => void = () => {};
    const list = vi
      .fn()
      .mockImplementationOnce(() => new Promise((r) => (first = r)))
      .mockImplementation(async () => ok(view(row('mine', 0))));
    const { store } = make({ list });
    const slow = store.open('p1');
    await store.open('p2');
    first(ok(view(row('theirs', 0))));
    await slow;
    expect(store.items.map((i) => i.row.raw)).toEqual(['mine']);
    const late = store.open('p3');
    store.close();
    await late;
    expect(store.items).toEqual([]);
  });

  it('says why it could not read, and reads again', async () => {
    const list = vi
      .fn()
      .mockImplementationOnce(async () => refused('storage'))
      .mockImplementation(async () => ok(view()));
    const { store } = make({ list });
    await store.open('p1');
    expect([store.ready, store.error?.code]).toEqual([false, 'storage']);
    // The reason stays while it reads again, so that "Try again" stays where it is.
    const again = store.read();
    expect([store.loading, store.error?.code]).toEqual([true, 'storage']);
    await again;
    expect([store.ready, store.error]).toEqual([true, null]);
  });

  it("another account, or the page's end, forgets why the last read failed", async () => {
    const list = vi.fn<PermissionsPort['list']>(async () => refused('storage'));
    const { store } = make({ list });
    await store.open('p1');
    list.mockImplementation(async () => ok(view()));
    const next = store.open('p2');
    expect(store.error).toBeNull();
    await next;
    list.mockImplementation(async () => refused('storage'));
    await store.read();
    expect(store.error?.code).toBe('storage');
    store.close();
    expect(store.error).toBeNull();
  });

  it('a removal names the rule as it was read; Undo names the removal', async () => {
    const { store, permissions, ownSetup } = make();
    await store.open('p1');
    await store.remove(keyOf(store, 'a'), user);
    expect(permissions.remove).toHaveBeenCalledWith(
      'p1',
      { file: { kind: 'user' }, list: 'allow', index: 0, raw: 'a', etag: 'e1' },
      true,
    );
    expect(store.items.map((i) => [i.row.raw, i.row.index, i.gone])).toEqual([
      ['a', 0, 'rule-1'],
      ['b', 0, null],
    ]);
    await store.undo(keyOf(store, 'a'), user);
    expect(permissions.restore).toHaveBeenCalledWith('p1', 'rule-1', true);
    expect(store.items.map((i) => [i.row.raw, i.row.index, i.gone, i.row.etag])).toEqual([
      ['a', 0, null, 'e3'],
      ['b', 1, null, 'e3'],
    ]);
    expect(ownSetup).toHaveBeenCalledTimes(2);
    expect(permissions.list).toHaveBeenCalledTimes(1);
  });

  it('an Undo in a file that changed otherwise reads the rules again', async () => {
    const restore = vi.fn(async () => ok({ before: 'else', etag: 'e3', index: 0 }));
    const { store, permissions } = make({ restore });
    await store.open('p1');
    await store.remove(keyOf(store, 'a'), user);
    await store.undo(keyOf(store, 'a'), user);
    expect(permissions.list).toHaveBeenCalledTimes(2);
    expect(store.items.map((i) => i.gone)).toEqual([null, null]);
  });

  it('a refusal stays at its row until the next click; a changed file is read again', async () => {
    const remove = vi
      .fn()
      .mockImplementationOnce(async () => refused('settingsReadOnly'))
      .mockImplementationOnce(async () => refused('settingsChanged'))
      .mockImplementation(async () => ok({ etag: 'e2', undo: 'rule-1' }));
    const { store, permissions } = make({ remove });
    await store.open('p1');
    const b = keyOf(store, 'b');
    await store.remove(b, user);
    expect(store.items[1]).toMatchObject({ busy: false, failed: { code: 'settingsReadOnly' } });
    expect(permissions.list).toHaveBeenCalledTimes(1);
    permissions.list.mockImplementation(async () => ok(view(row('new', 0), row('b', 1, { etag: 'e9' }))));
    await store.remove(b, user);
    expect(permissions.list).toHaveBeenCalledTimes(2);
    expect(store.items.map((i) => i.row.raw)).toEqual(['new', 'b']);
    expect(store.items[1]).toMatchObject({
      key: b,
      failed: { code: 'settingsChanged' },
      row: { etag: 'e9' },
    });
    await store.remove(b, user);
    expect(remove.mock.calls.at(-1)?.[1]).toMatchObject({ raw: 'b', index: 1, etag: 'e9' });
    expect(store.items[1]).toMatchObject({ failed: null, gone: 'rule-1' });
  });

  it('one click at a time per row, none on what the organization set', async () => {
    let done: (v: unknown) => void = () => {};
    const remove = vi.fn(() => new Promise((r) => (done = r)));
    const list = vi.fn(async () => ok(view(row('a', 0), row('theirs', 0, { locked: true }))));
    const { store } = make({ remove, list });
    await store.open('p1');
    const first = store.remove(keyOf(store, 'a'), user);
    await store.remove(keyOf(store, 'a'), user);
    await store.remove(keyOf(store, 'theirs'), user);
    await store.undo(keyOf(store, 'a'), user);
    await vi.waitFor(() => expect(remove).toHaveBeenCalled());
    done(ok({ etag: 'e2', undo: 'rule-1' }));
    await first;
    expect(remove).toHaveBeenCalledTimes(1);
  });

  it('sends nothing for a click that is not the user’s own', async () => {
    const { store, permissions, ownSetup } = make();
    await store.open('p1');
    await store.remove(keyOf(store, 'a'), script);
    expect(store.items[0]).toMatchObject({ busy: false, gone: null });
    await store.remove(keyOf(store, 'a'), user);
    await store.undo(keyOf(store, 'a'), script);
    await store.show({ kind: 'user' }, script);
    expect(store.items[0]?.gone).toBe('rule-1');
    expect(
      [permissions.remove, permissions.restore, permissions.showFile, ownSetup].map(
        (f) => f.mock.calls.length,
      ),
    ).toEqual([1, 0, 0, 1]);
  });

  it('clicks on the rules of one file go one after another, each with what the one before left', async () => {
    let first: (v: unknown) => void = () => {};
    const remove = vi
      .fn()
      .mockImplementationOnce(() => new Promise((r) => (first = r)))
      .mockImplementationOnce(async () => ok({ etag: 'e3', undo: 'rule-2' }))
      .mockImplementation(async () => ok({ etag: 'e9', undo: 'rule-9' }));
    const list = vi.fn(async () =>
      ok(view(row('a', 0), row('b', 1), row('c', 0, { file: { kind: 'local', projectId: 'p' } }))),
    );
    const { store } = make({ remove, list });
    await store.open('p1');
    const one = store.remove(keyOf(store, 'a'), user);
    const two = store.remove(keyOf(store, 'b'), user);
    const other = store.remove(keyOf(store, 'c'), user);
    await other;
    expect(store.items.map((i) => i.busy)).toEqual([true, true, false]);
    expect(remove.mock.calls).toMatchObject([
      ['p1', { raw: 'a' }, true],
      ['p1', { raw: 'c' }, true],
    ]);
    first(ok({ etag: 'e2', undo: 'rule-1' }));
    await Promise.all([one, two]);
    expect(remove.mock.calls[2]?.[1]).toMatchObject({ raw: 'b', index: 0, etag: 'e2' });
    expect(store.items.map((i) => [i.gone, i.failed])).toEqual([
      ['rule-1', null],
      ['rule-9', null],
      ['rule-2', null],
    ]);
  });

  it('without the yes to the own setup nothing is sent', async () => {
    const { store, permissions, ownSetup } = make();
    ownSetup.mockResolvedValue(false);
    await store.open('default');
    await store.remove(keyOf(store, 'a'), user);
    expect(permissions.remove).not.toHaveBeenCalled();
    expect(store.items[0]).toMatchObject({ busy: false, gone: null, failed: null });
  });

  it('an answer for an account that is not shown any more changes nothing', async () => {
    let done: (v: unknown) => void = () => {};
    const remove = vi.fn(() => new Promise((r) => (done = r)));
    const { store } = make({ remove });
    await store.open('p1');
    const removing = store.remove(keyOf(store, 'a'), user);
    await vi.waitFor(() => expect(remove).toHaveBeenCalled());
    await store.open('p2');
    done(ok({ etag: 'e2', undo: 'rule-1' }));
    await removing;
    expect(store.items.map((i) => i.gone)).toEqual([null, null]);
  });

  it('a file opens in the editor, or says why not', async () => {
    const shown = { root: { id: 'r', path: 'C:\\src\\atlas' }, path: '.claude/settings.json' };
    const showFile = vi
      .fn()
      .mockImplementationOnce(async () => ok(shown))
      .mockImplementationOnce(async () => ok(null))
      .mockImplementation(async () => refused('denied'));
    const { store, openFile } = make({ showFile });
    await store.open('p1');
    await store.show({ kind: 'project', projectId: 'atlas' }, user);
    expect(openFile).toHaveBeenCalledWith(shown, 'atlas');
    await store.show({ kind: 'user' }, user);
    expect(openFile).toHaveBeenCalledTimes(1);
    await store.show({ kind: 'user' }, user);
    expect(store.notShown).toMatchObject({ file: { kind: 'user' }, error: { code: 'denied' } });
  });
});

describe('the own setup', () => {
  it('is asked about once per run, others never', async () => {
    const store = new OwnSetupStore((id) => id === 'default');
    expect(await store.allows('p1')).toBe(true);
    expect(store.asking).toBe(null);
    const no = store.allows('default');
    expect(store.asking).toBe('default');
    store.answer(false);
    expect([await no, store.asking]).toEqual([false, null]);
    const yes = store.allows('default');
    store.answer(true);
    expect(await yes).toBe(true);
    expect(await store.allows('default')).toBe(true);
    expect(store.asking).toBe(null);
  });

  it('a second question is the one that is asked', async () => {
    const store = new OwnSetupStore(() => true);
    const first = store.allows('a');
    const second = store.allows('b');
    expect(await first).toBe(false);
    store.answer(true);
    expect(await second).toBe(true);
  });
});

describe('the account of the pages', () => {
  const account = (id: string) => ({ profile: { id } }) as ProfileView;

  it("is the open chat's, else the one picked last, else the first", () => {
    let chat: string | null = null;
    let all = ['a', 'b', 'c'].map(account);
    const store = new SettingsAccountStore({ accounts: () => all, chat: () => chat });
    const id = () => store.current?.profile.id ?? null;
    expect(id()).toBe('a');
    store.pick('b');
    chat = 'c';
    expect(id()).toBe('b');
    store.closed();
    expect(id()).toBe('c');
    chat = null;
    expect(id()).toBe('b');
    all = all.filter((v) => v.profile.id !== 'b');
    expect(id()).toBe('a');
    all = [];
    expect(id()).toBe(null);
  });
});
