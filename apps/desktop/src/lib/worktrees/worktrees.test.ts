import { render } from 'svelte/server';
import { describe, expect, it, vi } from 'vitest';
import RefRow from '$lib/components/git/RefRow.svelte';
import { checkText, problemText } from '$lib/components/worktrees/text';
import { MOCK_AREAS } from '$lib/dev/mocks/areas';
import { MockWorld } from '$lib/dev/mocks/world';
import type { WorktreeRef } from '$lib/git/api';
import { i18n } from '$lib/i18n/index.svelte';
import { notConnected } from '$lib/runtime';
import type { Runtime } from '$lib/runtime/ports';
import type {
  RemovalCheck,
  RemovalItem,
  Result,
  TrustStatus,
  Worktree,
  WorktreeBranch,
  WorktreePlan,
} from '$lib/runtime/types';
import { DEFAULT_OPTIONS } from '$lib/runtime/types';
import { SessionsStore } from '$lib/stores/sessions.svelte';
import { type NewWorktree, WorktreesStore } from '$lib/stores/worktrees.svelte';
import {
  baseOf,
  canRemove,
  firstChoice,
  folderFor,
  keptChoice,
  orderedChecks,
  sameRemoval,
  shortBranch,
  toggled,
} from './model';

const ok = <T>(data: T): Result<T> => ({ status: 'ok', data });
const refused = (code: string, message = code): Result<never> => ({
  status: 'error',
  error: { kind: 'refused', code, message },
});
const settle = () => new Promise((r) => setTimeout(r, 0));
const NEW: WorktreeBranch = { kind: 'new', name: 'monolith/cedar-3f2' };

function planOf(extra: Partial<WorktreePlan> = {}): WorktreePlan {
  return {
    problem: null,
    problemDetail: null,
    git: 'C:\\Program Files\\Git\\cmd\\git.exe',
    gitVersion: '2.51.0',
    checkout: 'C:\\src\\repo',
    bases: [
      { name: 'main', current: true, upstream: null },
      { name: 'feature', current: false, upstream: null },
    ],
    defaultBase: 'main',
    name: 'cedar-3f2',
    branch: 'monolith/cedar-3f2',
    path: 'D:\\dh\\worktrees\\abc\\cedar-3f2',
    location: 'monolithHome',
    hooksDir: 'C:\\src\\repo\\.githooks',
    hooksPathSetting: '.githooks',
    hooks: [{ name: 'post-checkout', path: 'C:\\src\\repo\\.githooks\\post-checkout', sha: 'a'.repeat(64) }],
    trusted: true,
    includes: ['.env'],
    includesTotal: 1,
    ports: { start: 41000, count: 10 },
    cliWorktrees: [],
    run: null,
    ...extra,
  };
}

function worktreeOf(extra: Partial<Worktree> = {}): Worktree {
  return {
    id: 'w1',
    projectId: 'p1',
    path: 'D:\\dh\\worktrees\\abc\\cedar-3f2',
    branch: 'monolith/cedar-3f2',
    base: 'main',
    baseCommit: '1111',
    mainCheckout: 'C:\\src\\repo',
    subdir: '',
    ports: { start: 41000, count: 10 },
    createdAt: 1,
    removedAt: null,
    ...extra,
  };
}

const check = (id: string, state: RemovalItem['state'], count = 0, items: string[] = []): RemovalItem => ({
  id,
  state,
  count,
  items,
  detail: null,
});

function removal(items: RemovalItem[]): RemovalCheck {
  const worktree = worktreeOf();
  return {
    path: worktree.path,
    branch: worktree.branch,
    worktree,
    checks: items,
    canRemove: !items.some((c) => c.state === 'blocks'),
    needsConfirm: items.filter((c) => c.state === 'unknown').map((c) => c.id),
    cliWorktrees: [],
  };
}

describe('worktree model', () => {
  it('Remove needs no blocking check and every unknown one ticked', () => {
    const clean = removal([check('changes', 'ok'), check('outsideSessions', 'unknown')]);
    expect(canRemove(clean, [])).toBe(false);
    expect(canRemove(clean, ['outsideSessions'])).toBe(true);
    expect(canRemove(clean, ['outsideSessions'], true)).toBe(false);
    const dirty = removal([
      check('changes', 'blocks', 2, ['a.rs', 'b.rs']),
      check('outsideSessions', 'unknown'),
    ]);
    expect(canRemove(dirty, ['outsideSessions'])).toBe(false);
    // The core's verdict wins even when no row says blocks.
    expect(canRemove({ ...clean, canRemove: false }, ['outsideSessions'])).toBe(false);
    expect(canRemove(null, [])).toBe(false);
    expect(toggled([], 'outsideSessions', ['outsideSessions'])).toEqual(['outsideSessions']);
    expect(toggled(['outsideSessions'], 'outsideSessions', ['outsideSessions'])).toEqual([]);
    expect(toggled([], 'locked', ['outsideSessions'])).toEqual([]);
  });

  it('knows two runs of the checks that found the same, in any order', () => {
    const shown = removal([check('changes', 'ok'), check('outsideSessions', 'unknown')]);
    const again = removal([check('outsideSessions', 'unknown'), check('changes', 'ok')]);
    expect(sameRemoval(shown, again)).toBe(true);
    expect(sameRemoval(shown, removal([check('changes', 'blocks', 1, ['a.rs'])]))).toBe(false);
    expect(
      sameRemoval(shown, removal([check('changes', 'warns'), check('outsideSessions', 'unknown')])),
    ).toBe(false);
    expect(sameRemoval(shown, { ...shown, needsConfirm: [] })).toBe(false);
  });

  it('keeps what the user chose when the same request is read again', () => {
    const first = planOf();
    const again = planOf({ branch: 'monolith/birch-9a1', name: 'birch-9a1' });
    expect(firstChoice(first, null)).toEqual({
      mode: 'new',
      name: 'monolith/cedar-3f2',
      base: 'main',
      existing: null,
    });
    // Typed and picked: they stay, though the plan names another branch.
    const typed = { mode: 'new' as const, name: 'fix/rounding', base: 'feature', existing: null };
    expect(keptChoice(typed, first.branch, again, null)).toEqual(typed);
    const picked = { mode: 'existing' as const, name: first.branch, base: 'main', existing: 'feature' };
    expect(keptChoice(picked, first.branch, again, null)).toEqual({ ...picked, name: again.branch });
    // What the plan no longer offers goes back to its default; the commit a request started from stays.
    const gone = planOf({ ...again, bases: [{ name: 'main', current: true, upstream: null }] });
    expect(keptChoice(typed, first.branch, gone, null)).toEqual({ ...typed, base: 'main' });
    expect(keptChoice({ ...picked, base: 'a1b2c3d' }, first.branch, gone, 'a1b2c3d')).toEqual({
      ...picked,
      name: again.branch,
      base: 'a1b2c3d',
      existing: null,
    });
  });

  it('lists blocking checks first, then those to confirm, warnings, then passes', () => {
    const ids = orderedChecks([
      check('changes', 'ok'),
      check('commitsPastBase', 'warns', 2),
      check('outsideSessions', 'unknown'),
      check('untracked', 'blocks', 1),
      check('locked', 'ok'),
    ]).map((c) => c.id);
    expect(ids).toEqual(['untracked', 'outsideSessions', 'commitsPastBase', 'changes', 'locked']);
  });

  it('starts from the picked base while the plan offers it, in a folder named after the branch', () => {
    const plan = planOf();
    expect(baseOf(plan, null)).toBe('main');
    expect(baseOf(plan, 'feature')).toBe('feature');
    expect(baseOf(plan, 'gone')).toBe('main');
    expect(folderFor(plan, plan.branch)).toBe(plan.path);
    expect(folderFor(plan, '')).toBe(plan.path);
    expect(folderFor(plan, 'monolith/Fix the Rounding')).toBe('D:\\dh\\worktrees\\abc\\fix-the-rounding');
    expect(folderFor(plan, '///')).toBe('D:\\dh\\worktrees\\abc\\worktree');
  });

  it('names a branch by its last segment where room is short', () => {
    expect(shortBranch('monolith/cedar-3f2')).toBe('cedar-3f2');
    expect(shortBranch('main')).toBe('main');
    expect(shortBranch('fix/')).toBe('fix/');
  });

  it('names the CLI’s worktrees with their lock (F18: EnterWorktree leaves them locked)', () => {
    const path = 'C:\\src\\repo\\.claude\\worktrees\\v1wt';
    const worktree: WorktreeRef = {
      path,
      name: 'v1wt',
      branch: 'worktree-v1wt',
      oid: null,
      main: false,
      shown: false,
      locked: true,
      missing: false,
      origin: 'cli',
      repo: null,
      worktreeId: null,
      chats: [],
    };
    const html = (w: WorktreeRef) =>
      render(RefRow, {
        props: {
          id: undefined,
          row: { kind: 'worktree', key: `worktree ${path}`, label: 'worktree-v1wt', worktree: w },
          selected: false,
          cursor: false,
          onclick: () => {},
          ondblclick: () => {},
        },
      }).body;
    const lock = `aria-label="${i18n.t('git.ref.locked')}"`;
    expect(html(worktree)).toContain('worktree-v1wt');
    expect(html(worktree)).toContain(lock);
    expect(html({ ...worktree, locked: false })).not.toContain(lock);
  });

  it('has words for every check the core reports, and for its problems', () => {
    const t = i18n.t;
    const generic = t('worktree.check.other', { id: 'x' });
    for (const [id, states] of Object.entries({
      changes: ['ok', 'blocks'],
      untracked: ['ok', 'blocks'],
      submodules: ['ok', 'blocks'],
      commitsPastBase: ['ok', 'warns'],
      unpushed: ['ok', 'warns'],
      liveChats: ['ok', 'blocks'],
      cliWorktrees: ['ok', 'blocks'],
      outsideSessions: ['unknown'],
      locked: ['ok', 'blocks'],
      savedApprovals: ['warns'],
      chats: ['warns'],
    }))
      for (const state of states) {
        const text = checkText(check(id, state as RemovalItem['state'], 2), 'main', t);
        expect(text, `${id}.${state}`).not.toBe(generic);
        expect(text).not.toContain('{');
      }
    expect(checkText({ ...check('changes', 'unknown'), detail: 'git failed' }, 'main', t)).toContain(
      'git failed',
    );
    expect(problemText('notARepository', t)).toContain('git repository');
    expect(problemText('weird', t)).toBe(t('worktree.problem.other'));
  });
});

function worktreeRuntime(over: Partial<Runtime['worktrees']> = {}) {
  const rt: Runtime = {
    ...notConnected,
    available: true,
    worktrees: {
      plan: vi.fn(async () => ok(planOf())),
      create: vi.fn(async () => ok({ worktree: worktreeOf(), copied: 1, skipped: 0, warning: null })),
      list: vi.fn(async () => ok([worktreeOf()])),
      removalCheck: vi.fn(async () =>
        ok(removal([check('changes', 'ok'), check('outsideSessions', 'unknown')])),
      ),
      remove: vi.fn(async () => ok({ linksRemoved: 0 })),
      ...over,
    },
  };
  return rt;
}

function deps() {
  return {
    askTrust: vi.fn(),
    notify: vi.fn(),
    t: i18n.t,
  };
}

/** "New worktree" asked for in New chat's project menu: the project's own repository. */
const asked = (extra: Partial<NewWorktree> = {}): NewWorktree => ({
  projectId: 'p1',
  repoId: null,
  start: null,
  oncreated: vi.fn(),
  ...extra,
});

const request = (extra = {}) => ({
  projectId: 'p1',
  profileId: 'a1',
  options: DEFAULT_OPTIONS,
  text: 'try it in a worktree',
  attachments: [],
  ...extra,
});

describe('WorktreesStore', () => {
  it('lists the worktrees a new chat of a project can start in', async () => {
    const rt = worktreeRuntime({
      list: vi.fn(async () =>
        ok([
          worktreeOf(),
          worktreeOf({ id: 'w2', createdAt: 0 }),
          worktreeOf({ id: 'w3', removedAt: 9 }),
          worktreeOf({ id: 'w4', projectId: 'p2' }),
        ]),
      ),
    });
    const store = new WorktreesStore(() => rt, deps());
    await store.ensure();
    expect(store.of('p1').map((w) => w.id)).toEqual(['w2', 'w1']);
    expect(store.of(null)).toEqual([]);
  });

  it('Create makes the worktree on the click and hands it back; nothing starts', async () => {
    const rt = worktreeRuntime();
    const store = new WorktreesStore(() => rt, deps());
    const created = vi.fn();
    await store.askCreate(asked({ oncreated: created }));
    expect(store.create?.plan?.branch).toBe('monolith/cedar-3f2');
    expect(store.create?.plan?.defaultBase).toBe('main');
    // Nothing is created before the click.
    expect(rt.worktrees.create).not.toHaveBeenCalled();
    expect(await store.confirmCreate(NEW, 'feature')).toBe(true);
    expect(rt.worktrees.create).toHaveBeenCalledWith('p1', null, NEW, 'feature', ['a'.repeat(64)]);
    expect(created).toHaveBeenCalledWith(expect.objectContaining({ id: 'w1' }));
    expect(store.create).toBeNull();
    expect(store.get('w1')?.branch).toBe('monolith/cedar-3f2');
  });

  it('opens a new chat in the new worktree only where the user ticked it, after the rest', async () => {
    const rt = worktreeRuntime();
    const store = new WorktreesStore(() => rt, deps());
    const seen: string[] = [];
    const ask = () =>
      asked({
        oncreated: () => void seen.push('created'),
        chat: (made) => void seen.push(`chat ${made.id}`),
      });
    await store.askCreate(ask());
    expect(await store.confirmCreate(NEW, 'main')).toBe(true);
    expect(seen).toEqual(['created']);
    await store.askCreate(ask());
    expect(await store.confirmCreate(NEW, 'main', { chat: true })).toBe(true);
    expect(seen).toEqual(['created', 'created', 'chat w1']);
  });

  it('a project without a repository says why and cannot create', async () => {
    const rt = worktreeRuntime({ plan: vi.fn(async () => ok(planOf({ problem: 'notARepository' }))) });
    const store = new WorktreesStore(() => rt, deps());
    await store.askCreate(asked({ projectId: 'p2' }));
    expect(store.create?.plan?.problem).toBe('notARepository');
    expect(await store.confirmCreate(NEW, 'main')).toBe(false);
    expect(rt.worktrees.create).not.toHaveBeenCalled();
  });

  it('refuses Create before the project trust and offers the trust gate, which reads the plan again', async () => {
    const plan = vi
      .fn<Runtime['worktrees']['plan']>()
      .mockResolvedValueOnce(ok(planOf({ trusted: false })))
      .mockResolvedValueOnce(ok(planOf({ trusted: true, name: 'oak-001', branch: 'monolith/oak-001' })));
    const rt = worktreeRuntime({ plan });
    const d = deps();
    const store = new WorktreesStore(() => rt, d);
    await store.askCreate(asked());
    expect(store.create?.plan?.trusted).toBe(false);
    expect(await store.confirmCreate(NEW, 'main')).toBe(false);
    expect(rt.worktrees.create).not.toHaveBeenCalled();
    store.reviewTrust();
    expect(d.askTrust).toHaveBeenCalledWith('p1', 'worktree', expect.any(Function));
    const resume = d.askTrust.mock.calls[0]?.[2] as () => Promise<void>;
    await resume();
    expect(store.create?.plan?.trusted).toBe(true);
    expect(store.create?.plan?.name).toBe('oak-001');
  });

  it('a create refused because a hook changed since the dialog shows the hooks read again', async () => {
    const hook = (sha: string) => ({
      name: 'post-checkout',
      path: 'C:\\src\\repo\\.githooks\\post-checkout',
      sha,
    });
    const plan = vi
      .fn<Runtime['worktrees']['plan']>()
      .mockResolvedValueOnce(ok(planOf()))
      .mockResolvedValueOnce(ok(planOf({ hooks: [hook('b'.repeat(64))] })));
    const create = vi.fn<Runtime['worktrees']['create']>(async () =>
      refused('hooksChanged', 'the hook changed'),
    );
    const rt = worktreeRuntime({ plan, create });
    const store = new WorktreesStore(() => rt, deps());
    const created = vi.fn();
    await store.askCreate(asked({ oncreated: created }));
    expect(await store.confirmCreate(NEW, 'main')).toBe(false);
    expect(create).toHaveBeenCalledWith('p1', null, NEW, 'main', ['a'.repeat(64)]);
    expect(store.create?.error?.code).toBe('hooksChanged');
    expect(store.create?.plan?.hooks).toEqual([hook('b'.repeat(64))]);
    expect(created).not.toHaveBeenCalled();
  });

  it('a create refused for trust keeps the dialog with the reason', async () => {
    const rt = worktreeRuntime({ create: vi.fn(async () => refused('trustRequired', 'not trusted')) });
    const store = new WorktreesStore(() => rt, deps());
    const created = vi.fn();
    await store.askCreate(asked({ oncreated: created }));
    expect(await store.confirmCreate(NEW, 'main')).toBe(false);
    expect(store.create?.error?.code).toBe('trustRequired');
    expect(created).not.toHaveBeenCalled();
  });

  it('Remove waits for the ticks, passes them, and shows fresh checks when refused', async () => {
    const remove = vi
      .fn<Runtime['worktrees']['remove']>()
      .mockResolvedValueOnce(refused('worktreeNotClean', 'changes'))
      .mockResolvedValueOnce(ok({ linksRemoved: 1 }));
    const rt = worktreeRuntime({ remove });
    const d = deps();
    const store = new WorktreesStore(() => rt, d);
    await store.openRemoval({ worktreeId: 'w1' });
    expect(store.removal?.check?.needsConfirm).toEqual(['outsideSessions']);
    expect(store.canRemove()).toBe(false);
    expect(await store.confirmRemove()).toBe(false);
    expect(remove).not.toHaveBeenCalled();
    store.toggleConfirm('outsideSessions');
    expect(store.canRemove()).toBe(true);
    expect(await store.confirmRemove()).toBe(false);
    expect(remove).toHaveBeenCalledWith('w1', ['outsideSessions']);
    expect(store.removal?.error?.code).toBe('worktreeNotClean');
    expect(rt.worktrees.removalCheck).toHaveBeenCalledTimes(2);
    const followed = vi.fn();
    store.onRemoved(followed);
    expect(await store.confirmRemove()).toBe(true);
    expect(store.removal).toBeNull();
    expect(d.notify).toHaveBeenCalledWith('info', expect.stringContaining('monolith/cedar-3f2'));
    // Git's views read the project's checkouts again.
    expect(followed).toHaveBeenCalledWith(expect.objectContaining({ id: 'w1', projectId: 'p1' }));
  });

  it('a worktree Monolith did not make is checked and removed through Git, with the ticks', async () => {
    const rt = worktreeRuntime();
    const store = new WorktreesStore(() => rt, deps());
    const fresh = removal([check('changes', 'blocks', 1, ['a.rs']), check('outsideSessions', 'unknown')]);
    const first = removal([check('changes', 'ok'), check('outsideSessions', 'unknown')]);
    const listed = {
      check: vi.fn(async () => ok(first)),
      remove: vi
        .fn<NonNullable<WorktreesStore['listed']>['remove']>()
        .mockResolvedValueOnce(ok(fresh))
        .mockResolvedValueOnce(ok(null)),
    };
    const target = { repoId: 'r1', path: 'C:\\src\\repo-wt' };
    // Without Git's side nothing is checked.
    await store.openRemoval(target);
    expect(store.removal?.error?.code).toBe('gone');
    store.listed = listed;
    await store.openRemoval(target);
    expect(listed.check).toHaveBeenCalledWith('r1', target.path);
    store.toggleConfirm('outsideSessions');
    // Git found other checks: they show, and nothing more happens until the next click.
    expect(await store.confirmRemove()).toBe(false);
    expect(listed.remove).toHaveBeenCalledWith('r1', target.path, ['outsideSessions'], first);
    expect(store.removal?.check).toBe(fresh);
    expect(store.canRemove()).toBe(false);
    const shown = store.removal;
    if (!shown) throw new Error('the dialog closed');
    store.removal = { ...shown, check: { ...fresh, checks: [], canRemove: true, needsConfirm: [] } };
    expect(await store.confirmRemove()).toBe(true);
    expect(store.removal).toBeNull();
    expect(rt.worktrees.remove).not.toHaveBeenCalled();
  });

  it('knows a removed worktree, whose chats offer no resume', () => {
    const store = new WorktreesStore(() => worktreeRuntime({}), deps());
    store.byId.set('w1', worktreeOf());
    store.byId.set('w2', { ...worktreeOf(), id: 'w2', removedAt: 99 });
    expect(store.isRemoved('w1')).toBe(false);
    expect(store.isRemoved('w2')).toBe(true);
    expect(store.isRemoved(null)).toBe(false);
    expect(store.isRemoved('unknown')).toBe(false);
  });
});

describe('a new chat in a worktree and the trust gate', () => {
  it('asks for the worktree folder’s own trust and continues the start in it', async () => {
    const trust = (trusted: boolean): TrustStatus => ({
      trusted,
      fingerprint: 'fp-w1',
      items: [],
      blocking: false,
      changed: false,
      folder: 'D:\\dh\\worktrees\\abc\\cedar-3f2',
    });
    const start = vi
      .fn<Runtime['sessions']['start']>()
      .mockResolvedValueOnce(refused('trustRequired'))
      .mockResolvedValueOnce(ok({ sessionId: 's1', setup: 'w1' }));
    const send = vi.fn(async () => ok({ queued: false, held: false, reason: null, itemId: null }));
    const rt: Runtime = {
      ...notConnected,
      available: true,
      sessions: { ...notConnected.sessions, start, send },
      trust: {
        ...notConnected.trust,
        status: vi.fn(async () => ok(trust(false))),
        accept: vi.fn(async () => ok(trust(true))),
      },
    };
    const hooks = {
      reloadSessions: vi.fn(async () => {}),
      patchSession: vi.fn(),
      projectOf: vi.fn(() => 'p1'),
      setupDue: vi.fn(),
    };
    const store = new SessionsStore(
      () => rt,
      hooks,
      (run) => void run,
    );
    expect(await store.start(request({ worktreeId: 'w1' }))).toBeNull();
    expect(start).toHaveBeenCalledWith('p1', 'a1', DEFAULT_OPTIONS, expect.any(Function), 'w1');
    await settle();
    // No setup before the worktree's own trust.
    expect(hooks.setupDue).not.toHaveBeenCalled();
    expect(store.trust).toMatchObject({ projectId: 'p1', worktreeId: 'w1', then: 'start' });
    expect(rt.trust.status).toHaveBeenCalledWith('p1', null, 'w1');
    expect(await store.acceptTrust()).toBe(true);
    expect(rt.trust.accept).toHaveBeenCalledWith('p1', 'fp-w1', null, 'w1');
    expect(start).toHaveBeenCalledTimes(2);
    expect(start.mock.calls[1]?.[4]).toBe('w1');
    expect(send).toHaveBeenCalledTimes(1);
    // The start the core answered with `setup`: the worktree's setup opens, once.
    expect(hooks.setupDue).toHaveBeenCalledExactlyOnceWith('w1', 'p1');
  });

  it('opens a setup that was due before anything could open it, once', () => {
    const store = new WorktreesStore(() => notConnected, {
      askTrust: () => {},
      notify: () => {},
      t: (key) => key,
    });
    store.setupDue('w1', 'p1');
    const open = vi.fn();
    store.onSetup(open);
    expect(open).toHaveBeenCalledExactlyOnceWith('w1', 'p1');
    store.setupDue('w2', 'p1');
    expect(open).toHaveBeenLastCalledWith('w2', 'p1');
    expect(open).toHaveBeenCalledTimes(2);
  });
});

describe('the worktree dev mocks', () => {
  const world = (...flags: string[]) => new MockWorld(new Set(flags), Object.values(MOCK_AREAS));

  it('seed a worktree chat whose folder is trusted apart from its project', async () => {
    const w = world('worktree');
    const list = await w.api().listSessions(false);
    const row = list.status === 'ok' ? list.data.find((r) => r.session.id === 'mw1') : undefined;
    expect(row?.session.worktreeId).toBe('wt-mock1');
    expect(w.gate('wt-mock1')).toBeNull();
    expect(w.gate('wt-new')).toMatchObject({ error: { code: 'trustRequired' } });
    const plan = await w.runtime().worktrees.plan('mockp1', null);
    expect(plan).toMatchObject({ status: 'ok', data: { hooks: [{ name: 'post-checkout' }], trusted: true } });
    const other = await w.runtime().worktrees.plan('mockp2', null);
    expect(other).toMatchObject({ status: 'ok', data: { problem: 'notARepository' } });
    // No worktree flag: no worktree chat.
    expect(world('demo').chats.some((c) => c.worktreeId)).toBe(false);
  });

  it('refuse a create before the project trust and a dirty removal', async () => {
    const untrusted = world('worktree', 'worktree-untrusted').runtime();
    expect(
      await untrusted.worktrees.create('mockp1', null, { kind: 'new', name: 'aspen-41c' }, 'main', []),
    ).toMatchObject({
      error: { code: 'trustRequired' },
    });
    const dirty = world('worktree', 'worktree-dirty').runtime();
    const c = await dirty.worktrees.removalCheck('wt-mock1');
    expect(c).toMatchObject({ status: 'ok', data: { canRemove: false } });
    expect(await dirty.worktrees.remove('wt-mock1', ['outsideSessions'])).toMatchObject({
      error: { code: 'worktreeNotClean' },
    });
    const clean = world('worktree').runtime();
    expect(await clean.worktrees.remove('wt-mock1', [])).toMatchObject({
      error: { code: 'confirmationNeeded' },
    });
    expect(await clean.worktrees.remove('wt-mock1', ['outsideSessions'])).toMatchObject({ status: 'ok' });
  });
});
