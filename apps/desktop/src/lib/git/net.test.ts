// What reaches a remote, as the views see it (docs/design/redesign/git.md 2.5, 2.9, 6.13; plan R7a): what SSH
// asks waits in its own queue and goes to the core only on the user's answer, a name the host has asks the
// Publish dialog again with what was chosen, and the pull requests' group says how they could not be listed.

import { describe, expect, it } from 'vitest';
import type { GitApi, OpEvent, OpResult, PrList, RefsView } from './api';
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
    void ops.clone('p1', 'git@h.example:o/r.git', null, new Progress());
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
});

describe('a clone', () => {
  it('is made as the profile the dialog shows, or as the core picks without one', async () => {
    const asked: (string | null)[] = [];
    const api = fakeGitApi({
      gitClone: (_project, _url, profile) => {
        asked.push(profile);
        return ok<OpResult>({ kind: 'done', detail: repoDetail(), refsMoved: true, note: null });
      },
    });
    const ops = new GitOps({ api, channel: channels().channel });
    const { Progress } = await import('./ops.svelte');
    await ops.clone('p1', 'https://h.example/o/r.git', 'work', new Progress());
    await ops.clone('p1', 'https://h.example/o/r.git', null, new Progress());
    expect(asked).toEqual(['work', null]);
  });
});

describe('publishing on a host', () => {
  it('asks again with the choice when the host has the name, and the strip stays quiet', async () => {
    const sent: (string | null)[] = [];
    const api: Partial<GitApi> = {
      gitOp: (_, __, answer) => {
        sent.push(answer?.kind ?? null);
        if (answer === null) return ok<OpResult>({ kind: 'need', need: { kind: 'publish' } });
        return ok<OpResult>({
          kind: 'failed',
          failure: { code: 'repoExists', subject: null, files: [], line: 'taken', output: false, op: 1 },
          detail: null,
        });
      },
    };
    const full = fakeGitApi(api);
    const ops = new GitOps({ api: full });
    const repo = new RepoState(repoView(), { api: full, ops, storage: memory() });
    void repo.act({ op: 'publish' });
    await settle();
    expect(ops.ask?.need.kind).toBe('publish');
    expect(ops.ask?.tried ?? null).toBeNull();
    const to = { kind: 'host' as const, hostId: 'h-1', owner: 'sreed', name: 'atlas', private: true };
    ops.answer({ kind: 'publish', to });
    await settle();
    await settle();
    expect(ops.ask?.tried).toEqual({ to, problem: 'repoExists' });
    expect(repo.failure).toBeNull();
    expect(sent).toEqual([null, 'publish', null]);
    ops.dismiss();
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
    tips: [],
  };
  const list = (state: PrList['state']): PrList => ({
    state,
    label: 'pullRequests',
    hostId: null,
    items: [],
  });
  const prs = (state: PrList['state'], connected = true) =>
    refGroups(refs, { list: list(state), loading: false, connected }, '', new Set()).find(
      (g) => g.id === 'prs',
    )?.rows ?? [];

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
      refGroups(
        refs,
        { list: { ...list({ kind: 'ok' }), items }, loading: false, connected: true },
        '',
        new Set(),
      )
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
