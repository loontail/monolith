// What reaches a remote, as the views see it: what SSH
// asks waits in its own queue and goes to the core only on the user's answer, Publish opens Add a remote
// on New repository, and the pull requests' group says how they could not be listed.

import { describe, expect, it } from 'vitest';
import type { OpEvent, OpResult, PrList, RefsView } from './api';
import { freeName } from './addRemote';
import { fakeGitApi, ok, repoDetail, repoView } from './fake';
import { validRepoName } from './names';
import { GitOps } from './ops.svelte';
import { refGroups } from './refs';
import { RepoState } from './repo.svelte';
import { GitStorage } from './storage';

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const memory = () => new GitStorage({ getItem: () => null, setItem: () => {} });

/** A channel whose events the test sends. */
function channels() {
  const made: { onmessage: (event: OpEvent) => void }[] = [];
  const channel = () => {
    const c: { onmessage: (event: OpEvent) => void } = { onmessage: () => {} };
    made.push(c);
    return c as never;
  };
  return { made, channel };
}

describe('what SSH asks', () => {
  it('waits for the user and goes to the core with the answer only', async () => {
    const { made, channel } = channels();
    const answers: [number, string | null][] = [];
    let finish: (r: OpResult) => void = () => {};
    const api = fakeGitApi({
      gitOp: () => new Promise((resolve) => (finish = (r) => resolve({ status: 'ok', data: r }))),
      gitPromptAnswer: (id, answer) => {
        answers.push([id, answer]);
        return ok(null);
      },
    });
    const ops = new GitOps({ api, channel });
    const repo = new RepoState(repoView(), { api, ops, storage: memory() });
    const running = repo.act({ op: 'push' });
    await settle();
    const [events] = made;
    events?.onmessage({ kind: 'started', id: 7, cancellable: true });
    events?.onmessage({ kind: 'prompt', id: 3, prompt: { kind: 'passphrase', key: 'id_ed25519' } });
    events?.onmessage({
      kind: 'prompt',
      id: 4,
      prompt: { kind: 'hostKey', host: 'h.example', key: 'ED25519 SHA256:k' },
    });
    expect(ops.prompt).toEqual({ id: 3, prompt: { kind: 'passphrase', key: 'id_ed25519' } });
    expect(repo.running[0]?.id).toBe(7);
    expect(answers).toEqual([]);
    await ops.answerPrompt(3, 'correct horse');
    expect(answers).toEqual([[3, 'correct horse']]);
    expect(ops.prompt?.id, 'the next one waits behind it').toBe(4);
    // The core ended the question itself.
    events?.onmessage({ kind: 'promptEnded', id: 4 });
    expect(ops.prompt).toBeNull();
    finish({ kind: 'done', detail: repoDetail(), refsMoved: true, note: null });
    await running;
    expect(answers).toHaveLength(1);
  });

  it('is asked during a clone too, and Cancel is an answer of none', async () => {
    const { made, channel } = channels();
    const answers: (string | null)[] = [];
    const api = fakeGitApi({
      gitClone: () => new Promise(() => {}),
      gitPromptAnswer: (_, answer) => {
        answers.push(answer);
        return ok(null);
      },
    });
    const ops = new GitOps({ api, channel });
    const { Progress } = await import('./ops.svelte');
    void ops.clone('p1', 'git@h.example:o/r.git', new Progress());
    await settle();
    made[0]?.onmessage({
      kind: 'prompt',
      id: 9,
      prompt: { kind: 'hostKey', host: 'h.example', key: 'ED25519 SHA256:k' },
    });
    expect(ops.prompt?.id).toBe(9);
    await ops.answerPrompt(9, null);
    expect(answers).toEqual([null]);
    expect(ops.prompt).toBeNull();
  });

  it('clones as the Git profile that was chosen, or leaves the choice to the core', async () => {
    const asked: (string | null)[] = [];
    const api = fakeGitApi({
      gitClone: (_project, _url, profile) => {
        asked.push(profile);
        return ok({ kind: 'done', detail: repoDetail(), refsMoved: true, note: null });
      },
    });
    const ops = new GitOps({ api, channel: channels().channel });
    const { Progress } = await import('./ops.svelte');
    await ops.clone('p1', 'https://h.example/o/r.git', new Progress(), 'work');
    await ops.clone('p1', 'https://h.example/o/r.git', new Progress());
    expect(asked).toEqual(['work', null]);
  });
});

describe('publishing on a host', () => {
  it('opens Add a remote on New repository: Publish is no operation of its own', async () => {
    const asked: string[] = [];
    const ops = new GitOps({ api: fakeGitApi({}) });
    const repo = new RepoState(repoView(), {
      api: fakeGitApi({}),
      ops,
      storage: memory(),
      askPublish: (r) => asked.push(r.id),
    });
    repo.publish();
    await settle();
    expect(asked).toEqual([repo.id]);
    expect(ops.ask).toBeNull();
  });

  it('offers the next name where the host has one', () => {
    expect(freeName('atlas')).toBe('atlas-2');
    expect(freeName('atlas-2')).toBe('atlas-3');
    expect(freeName('atlas-v2.0')).toBe('atlas-v2.0-2');
    expect(freeName('x'.repeat(100))).toHaveLength(100);
  });
  it('takes the names the hosts take', () => {
    for (const name of ['atlas', 'atlas-2.0_x', 'a']) expect(validRepoName(name), name).toBe(true);
    for (const name of ['', '.x', '-x', 'a b', 'a/b', 'x.git', 'x'.repeat(101)])
      expect(validRepoName(name), name).toBe(false);
  });
});

describe('the group of pull requests', () => {
  const refs: RefsView = {
    locals: [],
    remotes: [{ name: 'origin', head: 'main', branches: [] }],
    tags: [],
    tagsMore: false,
    worktrees: [],
    stashes: [],
    defaultBranch: 'main',
    recent: [],
    tips: [],
  };
  const list = (state: PrList['state']): PrList => ({
    state,
    label: 'pullRequests',
    hostId: null,
    items: [],
  });
  const prs = (state: PrList['state'], connected = true) =>
    refGroups(refs, { list: list(state), loading: false, connected }, '').find((g) => g.id === 'prs')?.rows ??
    [];

  it('says Sign in, and that a sign-in may not list them', () => {
    expect(prs({ kind: 'signIn', host: 'GitHub' }, false)).toEqual([
      { kind: 'prsSignIn', key: 'prsSignIn', label: '', host: 'GitHub', scope: false },
    ]);
    expect(prs({ kind: 'scope', host: 'GitLab' })[0]).toMatchObject({ kind: 'prsSignIn', scope: true });
  });

  it('is left out when there are none, the host is unknown or there is no remote', () => {
    expect(prs({ kind: 'none' })).toEqual([]);
    expect(prs({ kind: 'ok' })).toEqual([]);
  });

  it('says upstream on the rows of the second remote only, whatever the first is called', () => {
    const pr = (remote: string, second: boolean): PrList['items'][number] => ({
      number: 5,
      title: 'Fix',
      url: 'https://github.com/o/r/pull/5',
      author: 'sam',
      state: 'review',
      branch: 'fix',
      sameRepository: false,
      remote,
      second,
      canCheckOut: true,
      updated: 0,
    });
    const rows = (items: PrList['items']) =>
      refGroups(refs, { list: { ...list({ kind: 'ok' }), items }, loading: false, connected: true }, '')
        .find((g) => g.id === 'prs')
        ?.rows.map((r) => (r.kind === 'pr' ? [r.key, r.upstream] : null));
    // The branch follows `upstream`: its list is the first one.
    expect(rows([pr('upstream', false)])).toEqual([['pr upstream 5', false]]);
    expect(rows([pr('origin', false), pr('upstream', true)])).toEqual([
      ['pr origin 5', false],
      ['pr upstream 5', true],
    ]);
  });
});
