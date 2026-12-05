// What a checkout's state does with the core's answers: staging shows at once and is taken back on a refusal,
// reads come together, a watch waits for Monolith's own operation, the message is kept, and a worktree's chat
// shows its worktree.

import { describe, expect, it } from 'vitest';
import type { GitApi, GitResult, OpNote, OpResult, RepoDetail, RepoView } from './api';
import {
  change,
  fakeGitApi,
  OID,
  ok,
  refsView,
  refused,
  REPO_ID,
  repoDetail,
  repoList,
  repoView,
} from './fake';
import { GitOps } from './ops.svelte';
import { GitProjects } from './projects.svelte';
import { RepoState } from './repo.svelte';
import { GitStorage } from './storage';

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const memory = () => {
  const data = new Map<string, string>();
  return new GitStorage({ getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) });
};
const later = <T>() => {
  let resolve: (value: T) => void = () => {};
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
};

function repoWith(api: Partial<GitApi>, storage = memory()): RepoState {
  const full = fakeGitApi(api);
  return new RepoState(repoView(), { api: full, ops: new GitOps({ api: full }), storage });
}

const FILES = [change('a.rs'), change('b.rs'), change('c.rs', { group: 'staged' })];
const names = (list: readonly { path: string }[]) => list.map((e) => e.path);

describe('staging shows at once', () => {
  it('moves the rows before the core answers, then shows what it says', async () => {
    const answer = later<GitResult<OpResult>>();
    let detail = repoDetail({ files: FILES });
    const repo = repoWith({ gitRepo: () => ok(detail), gitOp: () => answer.promise });
    await repo.refresh();
    repo.stage(['a.rs']);
    expect(names(repo.groups.staged)).toEqual(['a.rs', 'c.rs']);
    expect(names(repo.groups.changes)).toEqual(['b.rs']);
    detail = repoDetail({ files: [change('a.rs', { group: 'staged' }), ...FILES.slice(1)] });
    answer.resolve({ status: 'ok', data: { kind: 'done', detail, refsMoved: false, note: null } });
    await settle();
    expect(names(repo.groups.staged)).toEqual(['a.rs', 'c.rs']);
    expect(repo.failure).toBeNull();
  });

  it('takes the move back when git refuses it, and says why', async () => {
    const repo = repoWith({
      gitRepo: () => ok(repoDetail({ files: FILES })),
      gitOp: () =>
        ok<OpResult>({
          kind: 'failed',
          failure: { code: 'indexLocked', subject: null, files: [], line: '', output: false, op: 1 },
          detail: null,
        }),
    });
    await repo.refresh();
    repo.stageAll();
    expect(names(repo.groups.changes)).toEqual([]);
    await settle();
    await settle();
    expect(names(repo.groups.changes)).toEqual(['a.rs', 'b.rs']);
    expect(repo.failure?.failure.code).toBe('indexLocked');
    expect(repo.strip?.kind).toBe('failed');
  });

  it('commits only after what was staged a moment ago is in the index', async () => {
    const order: string[] = [];
    const staged = later<GitResult<OpResult>>();
    const detail = repoDetail({ files: FILES });
    const repo = repoWith({
      gitRepo: () => ok(detail),
      gitOp: (_id, op) => {
        order.push(op.op);
        return op.op === 'stage'
          ? staged.promise
          : ok<OpResult>({ kind: 'done', detail, refsMoved: true, note: null });
      },
    });
    await repo.refresh();
    repo.draft = 'Clamp terminal resize';
    repo.stage(['a.rs']);
    const committing = repo.commit();
    await settle();
    expect(order).toEqual(['stage']);
    staged.resolve({ status: 'ok', data: { kind: 'done', detail, refsMoved: false, note: null } });
    await committing;
    expect(order).toEqual(['stage', 'commit']);
    expect(repo.draft).toBe('');
  });
});

describe('reads', () => {
  it('drops the names it knew when they cannot be read again, and says why', async () => {
    let fails = false;
    const repo = repoWith({
      gitRefs: () => (fails ? refused('gitFailed', 'cannot lock ref') : ok(refsView())),
    });
    await repo.needRefs();
    expect(repo.refs?.locals[0]?.name).toBe('main');
    // A checkout went: the names that showed HEAD where it was are not shown as if they were now.
    fails = true;
    await repo.needRefs();
    expect([repo.refs, repo.refsError?.message]).toEqual([null, 'cannot lock ref']);
  });

  it('runs one of a kind and lets one more wait, however many ask', async () => {
    let reads = 0;
    const first = later<GitResult<RepoDetail>>();
    const repo = repoWith({
      gitRepo: () => {
        reads++;
        return reads === 1 ? first.promise : ok(repoDetail());
      },
    });
    const stop = repo.look('panel');
    for (let i = 0; i < 20; i++) repo.changed(['workTree', 'index']);
    first.resolve({ status: 'ok', data: repoDetail() });
    await settle();
    await settle();
    expect(reads).toBe(2);
    stop();
  });

  it('holds what a watch says while its own operation runs, and reads once after it', async () => {
    let reads = 0;
    const op = later<GitResult<OpResult>>();
    const repo = repoWith({
      gitRepo: () => {
        reads++;
        return ok(repoDetail());
      },
      gitOp: () => op.promise,
    });
    const stop = repo.look('panel');
    await settle();
    reads = 0;
    const pulling = repo.act({ op: 'pull' });
    await settle();
    for (let i = 0; i < 5; i++) repo.changed(['workTree']);
    await settle();
    expect(reads).toBe(0);
    op.resolve({
      status: 'ok',
      data: {
        kind: 'failed',
        failure: { code: 'behind', subject: null, files: [], line: '', output: false, op: 1 },
        detail: null,
      },
    });
    await pulling;
    await settle();
    expect(reads).toBe(1);
    stop();
  });

  it('drops a read that began before an operation answered, and reads again', async () => {
    let reads = 0;
    const old = later<GitResult<RepoDetail>>();
    const before = repoDetail({ files: FILES });
    const after = repoDetail({ files: [change('a.rs', { group: 'staged' }), ...FILES.slice(1)] });
    const repo = repoWith({
      gitRepo: () => {
        reads++;
        // The second read is the one a watch started while an agent wrote files.
        return reads === 2 ? old.promise : ok(reads === 1 ? before : after);
      },
      gitOp: () => ok<OpResult>({ kind: 'done', detail: after, refsMoved: false, note: null }),
    });
    const stop = repo.look('panel');
    await settle();
    repo.changed(['workTree']);
    repo.stage(['a.rs']);
    await settle();
    await settle();
    expect(names(repo.groups.staged)).toEqual(['a.rs', 'c.rs']);
    // The old read comes last: what it says is older than the stage.
    old.resolve({ status: 'ok', data: before });
    await settle();
    await settle();
    expect(names(repo.groups.staged)).toEqual(['a.rs', 'c.rs']);
    expect(names(repo.groups.changes)).toEqual(['b.rs']);
    expect(reads).toBe(3);
    stop();
  });

  it('does not read what nobody looks at, and reads it when a view comes', async () => {
    let reads = 0;
    const repo = repoWith({
      gitRepo: () => {
        reads++;
        return ok(repoDetail());
      },
    });
    repo.changed(['workTree']);
    await settle();
    expect(reads).toBe(0);
    const stop = repo.look('panel');
    await settle();
    expect(reads).toBe(1);
    stop();
  });

  it('keeps the names a hidden tab showed while they may move, and reads them again when it looks', async () => {
    let refs = 0;
    const repo = repoWith({
      gitRepo: () => ok(repoDetail()),
      gitRefs: () => {
        refs++;
        return ok(refsView());
      },
    });
    // The Changes panel looks all along; the tab comes and goes.
    const panel = repo.look('panel');
    let tab = repo.look('tab');
    await settle();
    expect([refs, repo.refs !== null]).toEqual([1, true]);
    tab();
    // A fetch or a commit elsewhere while the tab is away: the names are not read, nor dropped.
    repo.changed(['refs']);
    await settle();
    expect([refs, repo.refs !== null]).toEqual([1, true]);
    // The tab comes back: it shows them at once, and reads them again, though the state is fresh.
    tab = repo.look('tab');
    expect(repo.refs).not.toBeNull();
    await settle();
    expect(refs).toBe(2);
    tab();
    panel();
  });

  it('acts on the names as they are now, not on what a hidden tab kept: Pop takes the newest stash', async () => {
    const stash = (oid: string) => ({ index: 0, oid, message: oid, branch: 'main', at: 0, base: null });
    let stashes = [stash('a'.repeat(40))];
    let refs = 0;
    const popped: string[] = [];
    const repo = repoWith({
      gitRepo: () => ok(repoDetail()),
      gitRefs: () => {
        refs++;
        return ok(refsView({ stashes }));
      },
      gitOp: (_id, op) => {
        if (op.op === 'stashPop') popped.push(op.oid);
        return ok<OpResult>({ kind: 'done', detail: repoDetail(), refsMoved: false, note: null });
      },
    });
    const tab = repo.look('tab');
    await settle();
    tab();
    // Stashed from the Changes panel while the tab is away.
    stashes = [stash('b'.repeat(40)), ...stashes];
    repo.changed(['refs']);
    await settle();
    expect(repo.refs?.stashes[0]?.oid).toBe('a'.repeat(40));
    await repo.pop();
    expect([refs, popped]).toEqual([2, ['b'.repeat(40)]]);
    // Known to be as they are: not read again.
    await repo.knownRefs();
    expect(refs).toBe(2);
  });
});

describe('the message', () => {
  it('is kept per checkout and comes back', () => {
    const storage = memory();
    const repo = repoWith({}, storage);
    repo.draft = 'Update the README';
    expect(repoWith({}, storage).draft).toBe('Update the README');
  });

  it('Amend puts the last message into an empty box, and the box back as it was', async () => {
    const repo = repoWith({ gitRepo: () => ok(repoDetail({ headMessage: 'Clamp terminal resize' })) });
    await repo.refresh();
    repo.amend = true;
    expect(repo.draft).toBe('Clamp terminal resize');
    repo.amend = false;
    expect(repo.draft).toBe('');
    // What was typed stays.
    repo.draft = 'Mine';
    repo.amend = true;
    expect(repo.draft).toBe('Mine');
  });

  it('Undo puts the message of a commit back, and Redo takes it again', async () => {
    let detail = repoDetail({ undo: { kind: 'commit', label: 'Clamp' }, headMessage: 'Something else' });
    const note: OpNote = { kind: 'draft', message: 'Clamp terminal resize\n\nOne clamp.' };
    const repo = repoWith({
      gitRepo: () => ok(detail),
      gitOp: () => ok<OpResult>({ kind: 'done', detail, refsMoved: true, note }),
    });
    await repo.refresh();
    await repo.undo();
    // The core's word for the undone commit, not what the last read said HEAD was.
    expect(repo.draft).toBe('Clamp terminal resize\n\nOne clamp.');
    detail = repoDetail({ redo: { kind: 'commit', label: 'Clamp' } });
    repo.take(detail);
    await repo.redo();
    expect(repo.draft).toBe('');
  });

  it('Undo leaves a typed message, and an empty one without the core’s word for it', async () => {
    const detail = repoDetail({ undo: { kind: 'commit', label: 'Clamp' }, headMessage: 'Clamp' });
    let note: OpNote | null = { kind: 'draft', message: 'Clamp' };
    const repo = repoWith({
      gitRepo: () => ok(detail),
      gitOp: () => ok<OpResult>({ kind: 'done', detail, refsMoved: true, note }),
    });
    await repo.refresh();
    repo.draft = 'Mine';
    await repo.undo();
    expect(repo.draft).toBe('Mine');
    repo.draft = '';
    note = null;
    await repo.undo();
    expect(repo.draft).toBe('');
  });

  it('Commit waits for a message and something staged', async () => {
    const repo = repoWith({ gitRepo: () => ok(repoDetail({ files: [change('a.rs')] })) });
    await repo.refresh();
    repo.draft = 'Something';
    expect(repo.canCommit).toBe(false);
    repo.amend = true;
    expect(repo.canCommit).toBe(true);
  });
});

describe('a project whose folder is not watched any more', () => {
  it('asks for its list again whenever it shows, and on the focus', async () => {
    const lists: boolean[] = [];
    const projects = new GitProjects({
      ops: new GitOps(),
      storage: memory(),
      api: fakeGitApi({
        gitRepos: (_id, rescan) => {
          lists.push(rescan);
          return ok(repoList({ folder: { state: 'none' }, repos: [] }));
        },
      }),
    });
    const panel = projects.attach('p1');
    await settle();
    expect(lists).toEqual([false]);
    // Another view comes while the watch hears the folder: nothing is read.
    projects.attach('p1')();
    projects.focused();
    expect(lists).toEqual([false]);
    projects.heard('p1', { kind: 'watchLost', repo: null });
    const tab = projects.attach('p1');
    projects.focused();
    await settle();
    expect(lists).toEqual([false, true, true]);
    tab();
    panel();
  });
});

describe('the menu of a project’s repositories', () => {
  it('is just a list: its order says nothing of their states, and opening it reads no state', async () => {
    const row = (name: string, head: string, changed: boolean) =>
      repoView({
        id: name,
        name,
        rel: name,
        path: `C:\\src\\${name}`,
        key: `c:\\src\\${name}\\.git`,
        kind: 'nested',
        head,
        brief: changed
          ? {
              head: { kind: 'branch', branch: head, oid: OID, label: head },
              ahead: 2,
              behind: 0,
              changed: true,
              conflicts: false,
              upstream: true,
              remotes: true,
            }
          : null,
      });
    let heads = { 'athena-domain': 'dev', 'athena-serverless': 'main' };
    const asked: string[] = [];
    const projects = new GitProjects({
      ops: new GitOps(),
      storage: memory(),
      api: fakeGitApi({
        gitRepos: () => {
          asked.push('list');
          return ok(
            repoList({
              repos: [
                row('athena-serverless', heads['athena-serverless'], true),
                row('athena-domain', heads['athena-domain'], false),
              ],
            }),
          );
        },
        gitRepo: (_id, level) => {
          asked.push(level);
          return ok(repoDetail());
        },
      }),
    });
    await projects.ensure('p1');
    expect(projects.repositories('p1').map((r) => r.name)).toEqual(['athena-domain', 'athena-serverless']);
    heads = { 'athena-domain': 'development', 'athena-serverless': 'main' };
    asked.length = 0;
    await projects.relist('p1');
    expect(asked).toEqual(['list']);
    expect(projects.repositories('p1').map((r) => r.head)).toEqual(['development', 'main']);
  });
});

describe('a project folder that is no work tree', () => {
  it('leaves the Changes panel nothing to be about while it holds no repository, but for a chat in a worktree', async () => {
    const tree = repoView({
      id: 'wt',
      key: 'c:\\src\\b-wt\\.git',
      kind: 'worktree',
      worktree: { origin: 'monolith', worktreeId: 'w1', chats: [], locked: false },
    });
    let list = repoList({ folder: { state: 'none' }, repos: [tree], scanning: true });
    const projects = new GitProjects({
      ops: new GitOps(),
      storage: memory(),
      api: fakeGitApi({ gitRepos: () => ok(list) }),
    });
    // Not known yet: it is not said to be outside.
    expect(projects.outside('p1', null)).toBe(false);
    await projects.rescan('p1');
    expect(projects.project('p1').scanning).toBe(true);
    // Still looked through: a repository may be found yet.
    expect(projects.outside('p1', null)).toBe(false);
    list = repoList({ folder: { state: 'none' }, repos: [tree] });
    await projects.rescan('p1');
    expect(projects.outside('p1', null)).toBe(true);
    const chat = { session: { id: 's1', projectId: 'p1', worktreeId: 'w1' } };
    expect(projects.outside('p1', chat)).toBe(false);
    list = repoList();
    await projects.rescan('p1');
    expect(projects.outside('p1', null)).toBe(false);
  });

  it('that holds nested repositories has them to commit in, the pick or the first readable one', async () => {
    const nested = (name: string, over: Partial<RepoView> = {}) =>
      repoView({
        id: name,
        key: `c:\\src\\p\\${name}\\.git`,
        kind: 'nested',
        rel: name,
        name,
        path: `C:\\src\\p\\${name}`,
        ...over,
      });
    const broken = nested('a', { problem: { kind: 'missing' } });
    const list = repoList({ folder: { state: 'none' }, repos: [broken, nested('b'), nested('c')] });
    const projects = new GitProjects({
      ops: new GitOps(),
      storage: memory(),
      api: fakeGitApi({ gitRepos: () => ok(list) }),
    });
    await projects.ensure('p1');
    expect(projects.outside('p1', null)).toBe(false);
    expect(projects.view('p1', 'panel', null)?.name).toBe('b');
    projects.pick('p1', 'c');
    expect([projects.view('p1', 'panel', null)?.name, projects.view('p1', 'tab')?.name]).toEqual(['c', 'c']);
  });
});

describe('a chat in a worktree', () => {
  it('shows its worktree in the panel, and the project its own repository', async () => {
    const tree = repoView({
      id: 'wt',
      key: 'c:\\src\\atlas-wt\\.git',
      name: 'git-hunks',
      path: 'C:\\src\\atlas-wt',
      kind: 'worktree',
      worktree: { origin: 'monolith', worktreeId: 'w1', chats: [], locked: false },
    });
    const projects = new GitProjects({
      ops: new GitOps(),
      storage: memory(),
      api: fakeGitApi({ gitRepos: () => ok(repoList({ repos: [repoView(), tree] })) }),
    });
    await projects.ensure('p1');
    const chat = { session: { id: 's1', projectId: 'p1', worktreeId: 'w1' } } as never;
    expect(projects.view('p1', 'panel', chat)?.id).toBe('wt');
    expect(projects.view('p1', 'panel', null)?.id).toBe(REPO_ID);
    expect(projects.view('p1', 'tab')?.id).toBe(REPO_ID);
    // Picked in that chat's panel: the project's repository instead, for that chat only.
    projects.pick('p1', REPO_ID, chat);
    expect(projects.view('p1', 'panel', chat)?.id).toBe(REPO_ID);
    projects.pick('p1', 'wt', chat);
    expect(projects.view('p1', 'panel', chat)?.id).toBe('wt');
    // New chat's chat to be, in the worktree its draft picked: the same.
    const draft = { session: { id: 'new', projectId: 'p1', worktreeId: 'w1' } };
    expect(projects.view('p1', 'panel', draft)?.id).toBe('wt');
    expect(projects.view('p1', 'panel', { session: { ...draft.session, worktreeId: null } })?.id).toBe(
      REPO_ID,
    );
  });
});

describe('the checkout of a file (its tab, files-editor.md 2.5)', () => {
  const nested = repoView({
    id: 'b',
    key: 'c:\\src\\atlas\\b\\.git',
    name: 'b',
    rel: 'b',
    path: 'C:\\src\\atlas\\b',
  });
  const conflict = (path: string) =>
    change(path, { group: 'conflict', conflict: 'bothChanged', letter: '!' });
  const projectsWith = (api: Partial<GitApi>) =>
    new GitProjects({
      ops: new GitOps(),
      storage: memory(),
      api: fakeGitApi({ gitRepos: () => ok(repoList({ repos: [repoView(), nested] })), ...api }),
    });

  it('is the deepest listed one, in any case and with either separator', async () => {
    const projects = projectsWith({});
    expect(projects.checkoutOf('p1', 'C:\\src\\atlas\\b\\lib.rs')).toBeNull();
    await projects.ensure('p1');
    expect(projects.checkoutOf('p1', 'C:\\src\\atlas\\b\\lib.rs')?.id).toBe('b');
    expect(projects.checkoutOf('p1', 'c:/SRC/Atlas/B/lib.rs')?.id).toBe('b');
    expect(projects.checkoutOf('p1', 'C:\\src\\atlas\\bin\\x.rs')?.id).toBe(REPO_ID);
    expect(projects.checkoutOf('p1', 'C:\\src\\atlas')).toBeNull();
    expect(projects.checkoutOf('p1', 'C:\\elsewhere\\lib.rs')).toBeNull();
    expect(projects.checkoutOf(null, 'C:\\src\\atlas\\b\\lib.rs')).toBeNull();
  });

  it('says a file is in conflict once the checkout that holds it is read', async () => {
    const files = (id: string) =>
      id === 'b' ? [conflict('src/lib.rs'), change('README.md')] : [conflict('b/src/lib.rs')];
    const projects = projectsWith({ gitRepo: (id) => ok(repoDetail({ files: files(id) })) });
    await projects.ensure('p1');
    const file = 'C:\\src\\atlas\\b\\src\\lib.rs';
    expect(projects.conflicted('p1', file)).toBe(false);
    const done = projects.checkoutOf('p1', file)?.look('panel');
    await settle();
    expect(projects.conflicted('p1', file)).toBe(true);
    expect(projects.conflicted('p1', 'c:\\SRC\\ATLAS\\B\\SRC\\LIB.RS')).toBe(true);
    expect(projects.conflicted('p1', 'C:\\src\\atlas\\b\\README.md')).toBe(false);
    expect(projects.conflicted('p1', 'C:\\src\\atlas\\b\\src\\main.rs')).toBe(false);
    expect(projects.conflicted(null, file)).toBe(false);
    done?.();
  });

  it('makes the folder a repository on the click, and keeps why it was refused', async () => {
    let made = false;
    const projects = projectsWith({
      gitRepos: () => ok(made ? repoList() : repoList({ folder: { state: 'none' }, repos: [] })),
      gitInit: () => {
        made = true;
        return ok(repoList());
      },
    });
    await projects.ensure('p1');
    expect(projects.project('p1').repos).toEqual([]);
    expect(await projects.createRepository('p1')).toBe(true);
    expect(projects.project('p1').repos.map((r) => r.id)).toEqual([REPO_ID]);
    const refusing = projectsWith({
      gitInit: () => refused('invalid', 'this folder is in a repository already'),
    });
    expect(await refusing.createRepository('p1')).toBe(false);
    expect(refusing.project('p1').error?.message).toBe('this folder is in a repository already');
  });
});
