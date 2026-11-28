// DEV ONLY. Worktree chats in the dev mocks: what
// `worktree_plan` shows for the mock repository (branches, a post-checkout hook found through
// core.hooksPath, .worktreeinclude files, a worktree the CLI made), the registry with one
// seeded worktree chat, creation (refused before the project's trust), and the removal checks.
// The second mock project is not a git repository. Paths use placeholders.

import type { RemovalCheck, RemovalItem, Worktree, WorktreePlan } from '$lib/runtime/types';
import { ATLAS } from './reference';
import { fail, ok, wait, type MockArea } from './registry';
import { Script } from './script';
import { initScript } from './session';
import type { MockChat } from './sidebar';
import type { MockWorld } from './world';

const CHECKOUT = 'C:\\src\\monolith';
const HOME = 'C:\\Users\\<user>\\AppData\\Local\\Monolith\\worktrees\\5d1c0e9a2b7f';
const FLAGS = ['worktree', 'worktree-untrusted', 'worktree-dirty'];

/** The project the worktree flags make a repository (Git's look at its folder finds one). */
export function repositoryProject(world: MockWorld, projectId: string): boolean {
  return projectId === 'mockp1' && FLAGS.some((f) => world.flags.has(f));
}

/** A mock worktree's project: its folder holds the project's files in the mocks. */
export function worktreeProject(world: MockWorld, worktreeId: string): string | null {
  return state(world).worktrees.find((w) => w.id === worktreeId && !w.removedAt)?.projectId ?? null;
}

interface State {
  worktrees: Worktree[];
  /** Plans made so far (each has a fresh name). */
  plans: number;
}

const STATE = new WeakMap<MockWorld, State>();

function state(world: MockWorld): State {
  let s = STATE.get(world);
  if (!s) {
    s = { worktrees: [], plans: 0 };
    STATE.set(world, s);
  }
  return s;
}

const NAMES = ['aspen-41c', 'linden-0b7', 'rowan-9e2', 'spruce-5d0'];

/**
 * The reference's atlas worktree that Git shows (`git-worktree`, dev/mocks/git.ts): Monolith's, so
 * its chat, New chat's plates and Git name one worktree.
 */
export const GIT_HUNKS = {
  id: 'wt-git-hunks',
  path: 'C:\\src\\atlas-worktrees\\git-hunks',
  branch: 'task/git-hunks',
} as const;

function gitHunks(world: MockWorld): Worktree {
  return {
    ...GIT_HUNKS,
    projectId: ATLAS,
    base: 'main',
    baseCommit: '3f2a9c1e',
    mainCheckout: 'C:\\src\\atlas',
    subdir: '',
    ports: null,
    createdAt: world.now - 2 * 3_600_000,
    removedAt: null,
  };
}

function seeded(world: MockWorld): Worktree {
  return {
    id: 'wt-mock1',
    projectId: 'mockp1',
    path: `${HOME}\\cedar-3f2`,
    branch: 'monolith/cedar-3f2',
    base: 'main',
    baseCommit: '3f2a9c1e',
    mainCheckout: CHECKOUT,
    subdir: '',
    ports: { start: 41000, count: 10 },
    createdAt: world.now - 3 * 3_600_000,
    removedAt: world.flags.has('worktree-removed') ? world.now - 600_000 : null,
  };
}

const CHAT: MockChat = {
  id: 'mw1',
  projectId: 'mockp1',
  profileId: 'mockwork',
  title: 'Pin the bridge port in a worktree',
  status: { state: 'idle' },
  minutesAgo: 12,
  worktreeId: 'wt-mock1',
};

function plan(world: MockWorld, projectId: string): WorktreePlan {
  const s = state(world);
  const name = NAMES[s.plans++ % NAMES.length] ?? 'aspen-41c';
  const base: WorktreePlan = {
    problem: null,
    problemDetail: null,
    git: 'C:\\Program Files\\Git\\cmd\\git.exe',
    gitVersion: '2.51.0',
    checkout: null,
    bases: [],
    defaultBase: null,
    name: '',
    branch: '',
    path: '',
    location: 'monolithHome',
    hooksDir: null,
    hooksPathSetting: null,
    hooks: [],
    trusted: world.trusted.has(projectId),
    includes: [],
    includesTotal: 0,
    ports: null,
    cliWorktrees: [],
    run: world.runs.get(projectId) ?? null,
  };
  // The reference's atlas has a repository too (dev/mocks/git.ts).
  if (projectId === ATLAS)
    return {
      ...base,
      checkout: 'C:\\src\\atlas',
      bases: ['main', 'task/git-hunks', 'task/portability', 'task/usage-ring'].map((b, i) => ({
        name: b,
        current: i === 0,
        upstream: i === 0 ? 'origin/main' : null,
      })),
      defaultBase: 'main',
      name,
      branch: `monolith/${name}`,
      path: `${HOME}\\${name}`,
    };
  if (projectId !== 'mockp1')
    return {
      ...base,
      problem: 'notARepository',
      problemDetail: 'the project folder is not inside a git repository',
    };
  const taken = s.worktrees.filter((w) => !w.removedAt).length;
  return {
    ...base,
    checkout: CHECKOUT,
    bases: [
      { name: 'main', current: true, upstream: 'origin/main' },
      { name: 'feature/bridge-port', current: false, upstream: null },
      { name: 'release/0.2', current: false, upstream: 'origin/release/0.2' },
    ],
    defaultBase: 'main',
    name,
    branch: `monolith/${name}`,
    path: `${HOME}\\${name}`,
    hooksDir: `${CHECKOUT}\\.githooks`,
    hooksPathSetting: '.githooks',
    hooks: [{ name: 'post-checkout', path: `${CHECKOUT}\\.githooks\\post-checkout`, sha: 'c'.repeat(64) }],
    includes: ['.env.local', 'apps/desktop/.env', 'config/dev.local.toml'],
    includesTotal: 3,
    ports: { start: 41000 + taken * 10, count: 10 },
    cliWorktrees: CLI_WORKTREES,
  };
}

const CLI_WORKTREES = [
  // As EnterWorktree leaves it: on `worktree-<name>`, locked.
  { path: `${CHECKOUT}\\.claude\\worktrees\\quick-fix`, branch: 'worktree-quick-fix', locked: true },
];

const item = (
  id: string,
  stateOf: RemovalItem['state'],
  count = 0,
  items: string[] = [],
  detail: string | null = null,
): RemovalItem => ({ id, state: stateOf, count, items, detail });

function check(world: MockWorld, w: Worktree): RemovalCheck {
  const dirty = world.flags.has('worktree-dirty');
  const chats = world.chats.filter((c) => c.worktreeId === w.id);
  const live = chats.filter((c) => world.sessions.get(c.id)?.running).map((c) => c.title);
  const checks: RemovalItem[] = [
    dirty
      ? item('changes', 'blocks', 3, [
          'crates/monolith-adapter-claude/src/plugin.rs',
          'crates/monolith-adapter-claude/src/adapter.rs',
          'docs/design/worktrees.md',
        ])
      : item('changes', 'ok'),
    dirty ? item('untracked', 'blocks', 1, ['notes/port-pin.md']) : item('untracked', 'ok'),
    item('submodules', 'ok'),
    dirty ? item('commitsPastBase', 'warns', 2, [], w.base) : item('commitsPastBase', 'ok', 0, [], w.base),
    dirty ? item('unpushed', 'warns', 2) : item('unpushed', 'ok'),
    live.length > 0 ? item('liveChats', 'blocks', live.length, live) : item('liveChats', 'ok'),
    item('cliWorktrees', 'ok'),
    item('outsideSessions', 'unknown', 0, [], 'sessions started outside Monolith cannot be seen'),
    item('locked', 'ok'),
    item('savedApprovals', 'warns', 1),
  ];
  if (chats.length > 0) checks.push(item('chats', 'warns', chats.length));
  const blocks = checks.some((c) => c.state === 'blocks');
  return {
    path: w.path,
    branch: w.branch,
    worktree: w,
    checks,
    canRemove: !blocks,
    needsConfirm: checks.filter((c) => c.state === 'unknown').map((c) => c.id),
    cliWorktrees: CLI_WORKTREES,
  };
}

export const worktrees: MockArea = {
  flags: {
    worktree:
      'a repository project with branches, a post-checkout hook (core.hooksPath), .worktreeinclude files, a CLI worktree and a seeded worktree chat (mw1)',
    'worktree-untrusted': 'with worktree: the project folder is not trusted yet (creation is refused)',
    'worktree-dirty': 'with worktree: the worktree has changed and untracked files (removal refuses)',
    'worktree-removed': 'with worktree: the worktree of mw1 was removed (its chat can only be read)',
  },
  init: (world) => {
    const s = state(world);
    if (world.flags.has('git-worktree')) {
      const hunks = gitHunks(world);
      s.worktrees = [hunks];
      world.folders.set(hunks.id, hunks.path);
      world.trusted.add(hunks.id);
    }
    if (!FLAGS.some((f) => world.flags.has(f))) return;
    const w = seeded(world);
    s.worktrees = [...s.worktrees, w];
    world.folders.set(w.id, w.path);
    if (!world.flags.has('empty')) world.chats = [...world.chats, { ...CHAT, status: { ...CHAT.status } }];
    if (world.flags.has('worktree-untrusted')) world.trusted.delete('mockp1');
    else world.trusted.add(w.id);
  },
  seed: (world) => {
    if (!world.chats.some((c) => c.id === CHAT.id)) return;
    const session = world.session(world.chat(CHAT.id));
    const script = new Script('mw1');
    script.status('idle', 0).user('Pin MONOLITH_BRIDGE_PORT through the generated --settings env.');
    script.text(
      'Done in the worktree: the generated settings now carry the port, and the relay refuses an environment that disagrees.',
    );
    script.turn(5_400, 820, 410, 12_000, 0.04);
    script.add('processExited', { exitCode: 0, stopRequested: false }, 60_000).status('exited');
    session.record(initScript('mw1'));
    session.record(script);
  },
  runtime: (world) => ({
    worktrees: {
      plan: async (projectId) => {
        await wait(150);
        return ok(plan(world, projectId));
      },
      create: async (projectId, _repo, { name: branch }, base) => {
        await wait(400);
        if (!world.trusted.has(projectId))
          return fail('trustRequired', 'The project folder is not trusted yet; git would run its hooks.');
        const s = state(world);
        if (s.worktrees.some((w) => w.branch === branch && !w.removedAt))
          return fail('worktreeExists', `${branch} exists already.`);
        const w: Worktree = {
          ...seeded(world),
          id: `wt-mock${world.nextId() + 1}`,
          path: `${HOME}\\${branch.replace('monolith/', '')}`,
          branch,
          base,
          ports: { start: 41000 + s.worktrees.length * 10, count: 10 },
          createdAt: Date.now(),
        };
        s.worktrees = [...s.worktrees, w];
        world.folders.set(w.id, w.path);
        // Its first chat runs the project's command (the plan said "Runs …").
        if (world.runs.has(projectId)) world.setupsOwed.add(w.id);
        return ok({ worktree: w, copied: 3, skipped: 0, warning: null });
      },
      list: async (projectId) => {
        await wait(40);
        return ok(state(world).worktrees.filter((w) => !projectId || w.projectId === projectId));
      },
      removalCheck: async (worktreeId) => {
        await wait(250);
        const w = state(world).worktrees.find((x) => x.id === worktreeId);
        if (!w) return fail('notFound', 'No such worktree.', 'notFound');
        if (w.removedAt) return fail('worktreeRemoved', 'This worktree was removed already.');
        return ok(check(world, w));
      },
      remove: async (worktreeId, confirmed) => {
        await wait(400);
        const s = state(world);
        const w = s.worktrees.find((x) => x.id === worktreeId);
        if (!w) return fail('notFound', 'No such worktree.', 'notFound');
        const c = check(world, w);
        if (!c.canRemove)
          return fail(
            'worktreeNotClean',
            `the worktree cannot be removed yet: ${c.checks
              .filter((x) => x.state === 'blocks')
              .map((x) => x.id)
              .join(', ')}`,
          );
        const missing = c.needsConfirm.find((id) => !confirmed.includes(id));
        if (missing) return fail('confirmationNeeded', `confirm the check that could not run: ${missing}`);
        s.worktrees = s.worktrees.map((x) => (x.id === worktreeId ? { ...x, removedAt: Date.now() } : x));
        return ok({ linksRemoved: 1 });
      },
    },
  }),
};
