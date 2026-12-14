// The pure parts of the Git views.

import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { longAge, shortAge } from '$lib/age';
import { gitProfiles } from '$lib/git-profiles';
import type { GitProfileView } from '$lib/git-profiles/contract';
import { git as strings } from '$lib/i18n/en/git';
import { i18n } from '$lib/i18n/index.svelte';
import type { GitFailure, GitOp, OpNote, RepoDetail } from './api';
import { groupsOf, letterOf, withMoves } from './changes';
import { change, refsView, repoBrief, repoDetail, repoIdentity, repoView } from './fake';
import { refGroups } from './refs';
import { addressProblem, cloneName, dashed, isPlainHttp, pathIn, validName } from './names';
import { GIT_KEY, GitStorage, SAVE_MS } from './storage';
import { stripOf } from './strip';
import { doneText, FAILURES, failureCode, failureText, overwriteText, runText } from './words';

const t = i18n.t;
const fail = (code: string, over: Partial<GitFailure> = {}): GitFailure => ({
  code,
  subject: null,
  files: [],
  line: '',
  output: false,
  op: 1,
  ...over,
});

describe('the lists of changed files', () => {
  const files = [
    change('a.rs', { group: 'staged' }),
    change('b.rs'),
    change('c.rs', { letter: 'A', untracked: true }),
    change('d.rs', { group: 'staged', letter: 'A' }),
  ];
  const names = (list: readonly { path: string }[]) => list.map((e) => e.path);

  it('moves what a click stages at once, as git will have it', () => {
    const moved = groupsOf(withMoves(files, [{ to: 'staged', paths: ['b.rs', 'c.rs'] }]));
    expect(names(moved.staged)).toEqual(['a.rs', 'b.rs', 'c.rs', 'd.rs']);
    expect(names(moved.changes)).toEqual([]);
    // Untracked is A once staged.
    const c = moved.staged.find((e) => e.path === 'c.rs');
    expect(c && [letterOf(c), c.untracked]).toEqual(['A', false]);
    // A new file that is unstaged is untracked again.
    const back = groupsOf(withMoves(files, [{ to: 'unstaged', paths: ['d.rs'] }]));
    expect(back.changes.find((e) => e.path === 'd.rs')?.untracked).toBe(true);
  });

  it('joins a file changed on both sides, and drops one that was added and deleted again', () => {
    const both = [
      change('x.rs', { group: 'staged', added: 2, removed: 1 }),
      change('x.rs', { added: 3, removed: 4 }),
    ];
    const joined = groupsOf(withMoves(both, [{ to: 'staged', paths: ['x.rs'] }]));
    expect(joined.staged.map((e) => [e.path, e.added, e.removed])).toEqual([['x.rs', 5, 5]]);
    const gone = [change('y.rs', { group: 'staged', letter: 'A' }), change('y.rs', { letter: 'D' })];
    expect(withMoves(gone, [{ to: 'staged', paths: ['y.rs'] }])).toEqual([]);
  });

  it('moves five thousand files at once, each at its place among the ones that are there', () => {
    const many = Array.from({ length: 5000 }, (_, i) => change(`d${Math.floor(i / 100)}/f${i % 100}.rs`));
    const there = [change('d0/f0.rs', { group: 'staged' }), change('d9/zz.rs', { group: 'staged' })];
    const all = [...there, ...many];
    const paths = many.map((e) => e.path);
    const staged = groupsOf(withMoves(all, [{ to: 'staged', paths }])).staged.map((e) => e.path);
    expect(staged).toHaveLength(5001);
    expect(staged).toEqual([...staged].sort());
    expect(staged.indexOf('d9/zz.rs')).toBe(staged.indexOf('d9/f99.rs') + 1);
    const back = groupsOf(
      withMoves(all, [
        { to: 'staged', paths },
        { to: 'unstaged', paths },
      ]),
    );
    expect(back.changes).toHaveLength(5000);
    expect(names(back.staged)).toEqual(['d9/zz.rs']);
  });

  it('is what the core said again once the move is taken back', () => {
    expect(withMoves(files, [])).toEqual(files);
    // A move of what is not there changes nothing.
    expect(withMoves(files, [{ to: 'staged', paths: ['nowhere.rs'] }])).toEqual(files);
  });

  it('leaves out what is only work inside a submodule', () => {
    const inside = change('lib/sub', { submodule: { from: 'a', to: 'a', dirty: true } });
    const moved = change('lib/other', { submodule: { from: 'a', to: 'b', dirty: true } });
    expect(names(groupsOf([inside, moved]).changes)).toEqual(['lib/other']);
  });
});

describe('the refs (2.5)', () => {
  const prs = { list: null, loading: false, connected: false };

  it('list the branch of a repository without commits as the current one of Local', () => {
    const refs = refsView({ locals: [], tips: [] });
    const [local] = refGroups(refs, prs, '', 'main');
    expect(local?.rows).toEqual([{ kind: 'unborn', key: 'local main', label: 'main' }]);
    // Once it has a commit, it is a branch like any other.
    const born = refGroups(refsView(), prs, '', 'main')[0];
    expect(born?.rows.map((r) => r.kind)).toEqual(['local']);
  });
});

describe('names and addresses as they are typed', () => {
  it('takes what git takes as a name', () => {
    for (const good of ['main', 'feature/x', 'fix-1.2', 'a@b']) expect(validName(good), good).toBe(true);
    for (const bad of [
      '',
      '@',
      'HEAD',
      '-x',
      '/x',
      'x/',
      'x.',
      'a..b',
      'a//b',
      'a@{1}',
      'a b',
      'a~',
      'a^',
      'a:b',
      'a?',
      'a*',
      'a[',
      'a\\b',
      '.x',
      'x/.y',
      'x.lock',
      'x/y.lock/z',
    ])
      expect(validName(bad), bad).toBe(false);
    expect(dashed('fix the  rounding')).toBe('fix-the--rounding');
  });

  it('says what is wrong with an address, and never takes a password in it', () => {
    expect(addressProblem('')).toBeNull();
    expect(addressProblem('https://github.com/sreed/atlas.git')).toBeNull();
    expect(addressProblem('git@github.com:sreed/atlas.git')).toBeNull();
    expect(addressProblem('ssh://git@host/x')).toBeNull();
    expect(addressProblem('file:///C:/src/atlas')).toBeNull();
    expect(addressProblem('https://me:secret@github.com/sreed/atlas')).toBe('secret');
    expect(addressProblem('ext::sh -c touch% /tmp/x')).toBe('kind');
    expect(addressProblem('ftp://host/x')).toBe('kind');
    expect(addressProblem('-uhttps://x')).toBe('notAnAddress');
    expect(addressProblem('https://')).toBe('notAnAddress');
    expect(isPlainHttp(' http://host/x')).toBe(true);
    expect(isPlainHttp('https://host/x')).toBe(false);
    expect(cloneName('https://github.com/sreed/atlas.git/')).toBe('atlas');
    expect(cloneName('git@github.com:sreed/billing-sdk')).toBe('billing-sdk');
  });

  it('spells a path in a folder as the folder is spelt', () => {
    expect(pathIn('C:\\src\\atlas', 'crates/pty/src/lib.rs')).toBe(
      'C:\\src\\atlas\\crates\\pty\\src\\lib.rs',
    );
    expect(pathIn('C:\\', 'atlas')).toBe('C:\\atlas');
    expect(pathIn('/Users/<user>/src/atlas/', 'crates/pty/src/lib.rs')).toBe(
      '/Users/<user>/src/atlas/crates/pty/src/lib.rs',
    );
    expect(pathIn('/', 'atlas')).toBe('/atlas');
    expect(pathIn('/Users/<user>/src/atlas', '')).toBe('/Users/<user>/src/atlas');
  });
});

describe('the strip: one thing at a time, the most pressing first (2.9)', () => {
  const op: GitOp = { op: 'push' };
  const failure = { failure: fail('behind'), op };
  const run = { slow: true } as never;
  const busy: RepoDetail = repoDetail({
    op: {
      kind: 'rebase',
      branch: 'main',
      onto: 'origin/main',
      step: 1,
      total: 3,
      subject: null,
      conflicts: false,
      id: null,
    },
    submodulesBehind: ['proto'],
    brief: repoBrief({
      head: { kind: 'detached', label: 'v2.3.1', oid: 'a', branch: null } as RepoDetail['brief']['head'],
    }),
  });
  const facts = { failure: null, running: [], detail: null, note: null, closed: '' };

  it('takes them in order', () => {
    expect(stripOf({ ...facts, failure, running: [run], detail: busy })?.kind).toBe('failed');
    expect(stripOf({ ...facts, running: [run], detail: busy })?.kind).toBe('running');
    // An operation that is not slow yet is not told.
    expect(stripOf({ ...facts, running: [{ slow: false } as never], detail: busy })?.kind).toBe('unfinished');
    const calm = { ...busy, op: null };
    expect(stripOf({ ...facts, detail: calm, note: { kind: 'carryConflict' } })?.kind).toBe('waiting');
    expect(stripOf({ ...facts, detail: calm, note: { kind: 'keptOut', files: ['.env'] } })).toEqual({
      kind: 'keptOut',
      files: ['.env'],
    });
    expect(stripOf({ ...facts, detail: calm })).toEqual({ kind: 'submodules', paths: ['proto'] });
    expect(stripOf({ ...facts, detail: calm, closed: 'proto' })).toEqual({
      kind: 'detached',
      label: 'v2.3.1',
    });
    expect(stripOf({ ...facts, detail: repoDetail() })).toBeNull();
  });

  it('the card also says, before a detached HEAD and after the rest, what went well', () => {
    const done = { op, before: null };
    const calm = { ...busy, op: null };
    expect(stripOf({ ...facts, detail: calm, closed: 'proto', done })?.kind).toBe('detached');
    expect(stripOf({ ...facts, detail: calm, closed: 'proto', done }, true)?.kind).toBe('done');
    expect(stripOf({ ...facts, detail: calm, done }, true)?.kind).toBe('submodules');
    expect(stripOf({ ...facts, detail: busy, done }, true)?.kind).toBe('unfinished');
  });

  it('says what went well of the state it began in', () => {
    const before = (ahead: number, name = 'origin/main') =>
      repoDetail({
        push: { remote: 'origin', branch: 'main', name, ahead, rewritten: false } as RepoDetail['push'],
      });
    expect(doneText(op, before(2))).toBe('Pushed 2 commits to origin/main');
    expect(doneText(op, before(1))).toBe('Pushed 1 commit to origin/main');
    expect(doneText(op, before(3, 'fork/main'))).toBe('Pushed 3 commits to fork/main');
    // A new branch, or nothing it did not have: no count.
    expect(doneText(op, before(0))).toBe('Pushed to origin/main');
    expect(doneText({ op: 'fetch', remote: 'origin' }, null)).toBe('Fetched origin');
    expect(doneText({ op: 'squash', commits: ['a', 'b', 'c'], message: '' } as GitOp, null)).toBe(
      'Squashed 3 commits',
    );
    // An amend says so while it runs and once it went, a commit as a commit.
    const commit = (amend: boolean): GitOp => ({ op: 'commit', message: 'Fix', amend, skipHooks: false });
    expect([runText(commit(false), { detail: null }), doneText(commit(false), null)]).toEqual([
      'Committing',
      'Committed',
    ]);
    expect([runText(commit(true), { detail: null }), doneText(commit(true), null)]).toEqual([
      'Amending',
      'Amended',
    ]);
    // A rebase onto a commit names it by its first digits, onto a name by the name.
    const onto = (to: string): GitOp => ({ op: 'rebase', onto: to });
    const id = `abc1234${'0'.repeat(33)}`;
    expect([runText(onto(id), { detail: null }), doneText(onto(id), null)]).toEqual([
      'Rebasing onto abc1234',
      'Rebased onto abc1234',
    ]);
    expect(overwriteText(onto(id), { detail: null }, 2)).toBe(
      'Rebasing onto abc1234 would overwrite 2 files',
    );
    expect(doneText(onto('origin/main'), null)).toBe('Rebased onto origin/main');
  });

  it('names the local branch a remote one was checked out as, and what became of it', () => {
    const op: GitOp = { op: 'switch', to: { kind: 'remote', remote: 'origin', name: 'development' } };
    const note = (over: Partial<Extract<OpNote, { kind: 'tracking' }>> = {}): OpNote => ({
      kind: 'tracking',
      branch: 'development',
      switched: true,
      made: false,
      forwarded: false,
      ahead: 0,
      behind: 0,
      follows: null,
      ...over,
    });
    const said = (over: Partial<Extract<OpNote, { kind: 'tracking' }>>) => doneText(op, null, note(over));
    expect(said({ forwarded: true })).toBe(
      'Switched to development and fast-forwarded it to origin/development',
    );
    expect(said({ forwarded: true, switched: false })).toBe(
      'Fast-forwarded development to origin/development',
    );
    expect(said({ made: true })).toBe('Switched to development, a new branch tracking origin/development');
    expect(said({})).toBe('Switched to development, in sync with origin/development');
    expect(said({ switched: false })).toBe('development is in sync with origin/development');
    // Commits of its own: it stays where it is, and says how far apart the two are.
    expect(said({ ahead: 2 })).toBe('Switched to development, 2 to push to origin/development');
    expect(said({ ahead: 2, behind: 107 })).toBe(
      'Switched to development, 2 to push to origin/development, 107 to pull',
    );
    expect(said({ ahead: 1, behind: 3, switched: false })).toBe(
      'development has 1 to push to origin/development, 3 to pull',
    );
    expect(said({ behind: 5, follows: 'upstream/development' })).toBe(
      'Switched to development, which tracks upstream/development',
    );
    // Without the core's word, the local branch; never the remote one as if it were checked out.
    expect(doneText(op, null)).toBe('Switched to development');
    expect(doneText({ op: 'switch', to: { kind: 'local', name: 'main' } }, null, note())).toBe(
      'Switched to main',
    );
  });
});

describe('what the Git views keep (5.1)', () => {
  const memory = () => {
    const data = new Map<string, string>();
    return {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, v),
      data,
    };
  };

  it('writes once, after the last change, and reads it back', () => {
    vi.useFakeTimers();
    try {
      const store = memory();
      const kept = new GitStorage(store);
      kept.setPicked('p1', 'c:\\src\\atlas\\.git');
      kept.setDraft('c:\\src\\atlas\\.git', 'Update the README');
      expect(store.data.size).toBe(0);
      vi.advanceTimersByTime(SAVE_MS);
      expect(JSON.parse(store.data.get(GIT_KEY) ?? '{}').v).toBe(1);
      const again = new GitStorage(store);
      expect(again.picked('p1')).toBe('c:\\src\\atlas\\.git');
      expect(again.draft('c:\\src\\atlas\\.git')).toBe('Update the README');
      // An empty draft is forgotten.
      again.setDraft('c:\\src\\atlas\\.git', '');
      again.flush();
      expect(new GitStorage(store).draft('c:\\src\\atlas\\.git')).toBe('');
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps for each checkout whether its commit button pushes', () => {
    const store = memory();
    const kept = new GitStorage(store);
    kept.setPushes('atlas', true);
    kept.setPushes('other', true);
    kept.setPushes('other', false);
    kept.flush();
    const again = new GitStorage(store);
    expect([again.pushes('atlas'), again.pushes('other')]).toEqual([true, false]);
  });

  it('keeps whether the files of a commit are a tree', () => {
    const store = memory();
    const kept = new GitStorage(store);
    expect(kept.tree()).toBe(false);
    kept.setTree(true);
    kept.flush();
    expect([new GitStorage(store).tree(), new GitStorage(store).split()]).toEqual([true, false]);
  });

  it('keeps the last 500, and starts empty from anything else', () => {
    const store = memory();
    const kept = new GitStorage(store);
    for (let i = 0; i < 520; i++) kept.setDraft(`k${i}`, `m${i}`);
    kept.flush();
    const back = new GitStorage(store);
    expect(back.draft('k19')).toBe('');
    expect(back.draft('k20')).toBe('m20');
    expect(back.draft('k519')).toBe('m519');
    for (const text of ['not json', '{"v":2,"drafts":{"k":"m"}}', '[]']) {
      store.data.set(GIT_KEY, text);
      expect(new GitStorage(store).draft('k'), text).toBe('');
    }
    // A storage that throws is no storage.
    const broken = {
      getItem: () => {
        throw new Error('closed');
      },
      setItem: () => {
        throw new Error('closed');
      },
    };
    const none = new GitStorage(broken);
    none.setDraft('k', 'm');
    expect(() => none.flush()).not.toThrow();
    expect(none.draft('k')).toBe('m');
  });
});

describe('the words of Git (5.6)', () => {
  it('has a sentence for every failure the core reports', () => {
    const errors = readFileSync(
      new URL('../../../../../crates/monolith-git/src/errors.rs', import.meta.url),
      'utf8',
    );
    const codes = [...errors.matchAll(/FailureCode::\w+ => "(\w+)"/gu)].map((m) => m[1]);
    expect(codes.length).toBeGreaterThan(30);
    expect(Object.keys(FAILURES).sort()).toEqual([...new Set(codes)].sort());
    for (const code of Object.keys(FAILURES)) {
      const text = failureText(fail(code, { subject: 'x', line: 'fatal: x' }), { op: 'push' }, null);
      expect(text, code).not.toMatch(/\{|\}|^$/u);
    }
    expect(failureCode('gitBusy')).toBe('indexLocked');
    expect(failureCode('somethingNew')).toBe('failed');
    expect(failureText(fail('somethingNew', { line: 'fatal: odd' }), null, null)).toContain('fatal: odd');
    // The guard refused a file of a discard (a link on macOS): nothing was done, in its own words.
    expect(failureText(fail('denied', { line: 'denied' }), { op: 'discardAll' }, null)).toBe(
      'A link or a protected file is among them, so nothing was changed.',
    );
  });

  it('names what it does not know with a capital only where the sentence starts with it', () => {
    const repo = { detail: repoDetail({ identity: repoIdentity({ name: 'Sam Reed' }) }), view: repoView() };
    expect(failureText(fail('authNeeded'), { op: 'push' }, repo)).toBe(
      'This Git profile is not signed in to the host.',
    );
    expect(failureText(fail('hostUnreachable'), { op: 'fetch', remote: null }, repo)).toBe(
      'The host could not be reached.',
    );
    expect(failureText(fail('authDenied'), { op: 'push' }, null)).toBe(
      'The host did not accept the sign-in of this Git profile.',
    );
    expect(failureText(fail('readOnly'), null, null)).toBe('A file cannot be written.');
  });

  it('names the remote’s host where the failure does not', () => {
    const remote = { pushAddress: null, kind: null, hostId: null, web: null };
    const detail = repoDetail({
      remotes: [
        { ...remote, name: 'origin', address: 'https://git.corp.example/a.git', host: 'git.corp.example' },
      ],
    });
    expect(failureText(fail('authNeeded'), { op: 'push' }, { detail, view: repoView() })).toBe(
      'This Git profile is not signed in to git.corp.example.',
    );
    const origin = repoDetail({ remotes: [{ ...remote, name: 'origin', address: 'x', host: null }] });
    expect(failureText(fail('repoNotFound'), { op: 'push' }, { detail: origin, view: repoView() })).toMatch(
      /^origin /u,
    );
  });

  it('says why a rebase refuses a changed file with an AI sign-in', () => {
    const file = fail('protected', { files: ['cfg/.credentials.json'] });
    for (const op of [{ op: 'pull' }, { op: 'rebase', onto: 'main' }] as const)
      expect(failureText(file, op, null)).toBe(
        'cfg/.credentials.json holds an AI sign-in and has changes that Git would put in a stash.',
      );
    expect(failureText(file, { op: 'stashPush', message: null, paths: null, staged: true }, null)).toBe(
      'cfg/.credentials.json holds an AI sign-in and stays out.',
    );
  });

  it('names the Git profile a sign-in belongs to, not the author of its commits', () => {
    gitProfiles.profiles = [{ id: 'work', label: 'Work' } as GitProfileView];
    const identity = repoIdentity({ profileId: 'work', source: 'assigned', name: 'Sam Reed' });
    const repo = { detail: repoDetail({ identity }), view: repoView() };
    const host = { subject: 'github.work.example' };
    expect(failureText(fail('authNeeded', host), { op: 'push' }, repo)).toBe(
      'Work is not signed in to github.work.example.',
    );
    expect(failureText(fail('hostNotConnected', host), { op: 'push' }, repo)).toBe(
      'github.work.example is not connected to Work.',
    );
    gitProfiles.profiles = [];
    expect(failureText(fail('hostNotConnected', host), { op: 'push' }, repo)).toBe(
      'github.work.example is not connected to this Git profile.',
    );
  });

  it('says what a branch that is not checked out follows, not what HEAD’s does', () => {
    const remote = { pushAddress: null, kind: null, hostId: null, web: null, address: 'x', host: null };
    const detail = repoDetail({
      remotes: [
        { ...remote, name: 'origin' },
        { ...remote, name: 'my/fork' },
      ],
      push: { remote: 'origin', branch: 'main', name: 'origin/main', ahead: 1, rewritten: false, new: false },
    });
    const topic = { name: 'topic', oid: 'b'.repeat(40), current: false, ahead: 1, behind: 1, gone: false };
    const refs = refsView({ locals: [{ ...topic, upstream: 'my/fork/topic', worktree: null }] });
    const repo = { detail, view: repoView(), refs };
    expect(
      failureText(fail('diverged', { subject: 'my/fork/topic' }), { op: 'branchPull', name: 'topic' }, repo),
    ).toBe(
      'topic has commits my/fork/topic does not have, so it cannot go forward. Check it out to bring them together.',
    );
    expect(FAILURES.diverged.action).toBe('none');
    expect(failureText(fail('behind'), { op: 'branchPush', name: 'topic' }, repo)).toBe(
      'my/fork/topic has commits you do not have.',
    );
    expect(
      failureText(fail('refusedByRemote', { subject: 'locked' }), { op: 'branchPush', name: 'topic' }, repo),
    ).toBe('my/fork refused the push: locked.');
    expect(failureText(fail('behind'), { op: 'push' }, repo)).toBe(
      'origin/main has commits you do not have.',
    );
    expect(runText({ op: 'branchPull', name: 'topic' }, repo)).toBe('Pulling topic');
    expect(doneText({ op: 'branchPush', name: 'topic' }, detail)).toBe('Pushed topic');
  });

  it('says what runs for every operation, without a hole', () => {
    const bindings = readFileSync(new URL('../ipc/bindings.ts', import.meta.url), 'utf8');
    const line = /export type GitOp_Serialize = ([\s\S]*?);\r?\n/u.exec(bindings)?.[1] ?? '';
    const ops = [...new Set([...line.matchAll(/\{ op: "(\w+)"/gu)].map((m) => m[1]))];
    expect(ops.length).toBeGreaterThan(50);
    const repo = { detail: repoDetail() };
    const fields = {
      paths: ['a.rs'],
      files: [],
      name: 'main',
      onto: 'main',
      remote: 'origin',
      from: 'old',
      to: { kind: 'branch', name: 'main' },
      commit: 'abc1234',
      commits: ['abc1234', 'def5678'],
      message: 'm',
      path: 'C:/src/atlas-wt',
      source: { kind: 'work', path: 'a.rs', staged: false },
    };
    for (const op of ops) {
      const text = runText({ op, ...fields } as unknown as GitOp, repo);
      expect(typeof text, op).toBe('string');
      expect(text, op).not.toMatch(/^$|\{|\}/u);
    }
  });

  it('names what was tried where changes are in the way of what can take them along', () => {
    const upstream = { name: 'origin/main', remote: 'origin', branch: 'main', gone: false };
    const repo = { detail: repoDetail({ upstream } as Partial<RepoDetail>) };
    const said = (op: GitOp, count = 3) => overwriteText(op, repo, count);
    expect(said({ op: 'switch', to: { kind: 'local', name: 'main' } })).toBe(
      'Switching to main would overwrite 3 files',
    );
    expect(said({ op: 'switch', to: { kind: 'remote', remote: 'origin', name: 'fix' } }, 1)).toBe(
      'Switching to origin/fix would overwrite 1 file',
    );
    expect(said({ op: 'branchCreate', name: 'topic', start: null, switch: true })).toBe(
      'Switching to topic would overwrite 3 files',
    );
    expect(said({ op: 'pull' }, 1)).toBe('Pulling from origin/main would overwrite 1 file');
    expect(overwriteText({ op: 'pull' }, { detail: null }, 2)).toBe('Pulling would overwrite 2 files');
    expect(said({ op: 'merge', name: 'task/usage-ring' })).toBe(
      'Merging task/usage-ring would overwrite 3 files',
    );
    expect(said({ op: 'rebase', onto: 'main' })).toBe('Rebasing onto main would overwrite 3 files');
    expect(said({ op: 'branchForward', name: 'main' })).toBe('Fast-forwarding main would overwrite 3 files');
    expect(said({ op: 'cherryPickMany', commits: ['a', 'b'] })).toBe(
      'Picking 2 commits would overwrite 3 files',
    );
    expect(said({ op: 'stashPop', oid: 'abc' })).toBe('Bringing back the stash would overwrite 3 files');
    expect(said({ op: 'undo' })).toBe('Undoing would overwrite 3 files');
    expect(said({ op: 'fetch', remote: null })).toBe('This would overwrite 3 files');
  });

  it('names no AI vendor, product or account', () => {
    for (const [key, text] of Object.entries(strings.strings))
      expect(text, key).not.toMatch(/claude|anthropic|openai|codex|chatgpt|gpt-|gemini|copilot|\baccount/iu);
  });

  it('says an age in as few letters as a column has', () => {
    const now = Date.UTC(2026, 10, 25, 19, 30);
    const ago = (ms: number) => shortAge(now - ms, now);
    const [MIN, H, D] = [60_000, 3_600_000, 86_400_000];
    expect([
      ago(0),
      ago(-MIN),
      ago(12 * MIN),
      ago(3 * H),
      ago(3 * D),
      ago(13 * D),
      ago(5 * 7 * D),
      ago(120 * D),
      ago(800 * D),
    ]).toEqual(['now', 'now', '12 min', '3 h', '3 d', '13 d', '5 w', '3 mo', '2 y']);
    expect(longAge(now - 12 * MIN, now)).toBe(t('git.age.ago', { age: '12 min' }));
    expect(longAge(now, now)).toBe('now');
  });
});
