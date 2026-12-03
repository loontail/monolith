// Add a remote's model: how addresses are told apart, the name a new remote gets, what each place
// lists, the fork's parent first, what a host could not list, and a cut list's search on the host,
// as the user types.

import { describe, expect, it, vi } from 'vitest';
import type { HostedRepoView, HostRepos, RemoteHostView } from './api';
import { addressKey, addressOf, matches, suggestName } from './addRemote';
import { AddRemote, SEARCH_DELAY_MS } from './addRemote.svelte';
import { fakeGitApi, ok, refused } from './fake';

const repo = (full: string, over: Partial<HostedRepoView> = {}): HostedRepoView => {
  const cut = full.lastIndexOf('/');
  return {
    owner: full.slice(0, cut),
    name: full.slice(cut + 1),
    description: '',
    visibility: 'private',
    fork: false,
    parent: null,
    https: `https://github.com/${full}.git`,
    ssh: `git@github.com:${full}.git`,
    pushed: 0,
    push: true,
    ...over,
  };
};

const host = (hostId: string, over: Partial<RemoteHostView> = {}): RemoteHostView => ({
  hostId,
  kind: 'github',
  name: 'GitHub',
  address: 'github.com',
  login: 'sreed',
  access: 'ready',
  canCreate: true,
  visibilities: ['private', 'public'],
  ssh: false,
  picture: null,
  ...over,
});

const list = (hostId: string, repos: HostedRepoView[], over: Partial<HostRepos> = {}): HostRepos => ({
  hostId,
  owners: ['sreed', 'atlas-dev'],
  repos,
  truncated: false,
  picture: null,
  ...over,
});

describe('addresses', () => {
  it('are the same repository over SSH and https, with or without a user, a port or .git', () => {
    const key = 'github.com/sreed/atlas';
    for (const a of [
      'git@github.com:sreed/atlas.git',
      'https://github.com/sreed/atlas',
      'https://sam@GitHub.com/Sreed/Atlas.git/',
      'ssh://git@github.com:22/sreed/atlas.git',
    ])
      expect(addressKey(a), a).toBe(key);
    expect(addressKey('git@gitlab.com:sreed/atlas.git')).not.toBe(key);
    expect(addressKey('C:/src/atlas')).not.toBe(key);
  });

  it('of a remote are SSH where asked and there is one, else https', () => {
    const r = repo('sreed/atlas');
    expect(addressOf(r, true)).toBe('git@github.com:sreed/atlas.git');
    expect(addressOf(r, false)).toBe('https://github.com/sreed/atlas.git');
    expect(addressOf({ ...r, ssh: null }, true)).toBe('https://github.com/sreed/atlas.git');
    expect(addressOf({ ...r, ssh: null, https: null }, true)).toBeNull();
  });
});

describe('a new remote’s name', () => {
  it('is origin while there is none, upstream for a fork’s parent, else the owner’s', () => {
    expect(suggestName([], 'atlas-dev', false)).toEqual({ name: 'origin', why: null });
    expect(suggestName(['origin'], 'atlas-dev', true)).toEqual({ name: 'upstream', why: 'parentTaken' });
    expect(suggestName([], 'atlas-dev', true)).toEqual({ name: 'upstream', why: 'parent' });
    expect(suggestName(['origin'], 'atlas-dev/platform', false)).toEqual({ name: 'platform', why: 'owner' });
    expect(suggestName(['origin', 'upstream'], 'atlas-dev', true)).toEqual({
      name: 'atlas-dev',
      why: 'owner',
    });
    expect(suggestName(['origin', 'sam.reed', 'sam.reed-2'], 'sam.reed', false).name).toBe('sam.reed-3');
    expect(suggestName(['origin'], 'My Org!', false).name).toBe('My-Org');
    expect(suggestName(['origin'], null, false).name).toBe('remote');
  });
});

describe('what is typed', () => {
  it('finds every word in the owner, the name or the description', () => {
    const r = repo('atlas-dev/atlas-docs', { description: 'Docs site for atlas' });
    expect(matches(r, '')).toBe(true);
    expect(matches(r, 'ATLAS docs')).toBe(true);
    expect(matches(r, 'site dev')).toBe(true);
    expect(matches(r, 'runtime')).toBe(false);
  });
});

describe('the lists', () => {
  async function opened(over: Parameters<typeof fakeGitApi>[0] = {}) {
    const api = fakeGitApi({
      gitRemoteHosts: () =>
        ok({
          profileId: 'p1',
          profile: 'Personal',
          hosts: [
            host('gh'),
            host('gl', { kind: 'gitlab', name: 'GitLab', address: 'gitlab.com', login: 'sam.reed' }),
            host('own', {
              kind: 'gitlab',
              name: 'GitLab',
              address: 'gitlab.example.com',
              access: 'signedOut',
            }),
          ],
        }),
      gitRemoteRepos: (_repo, hostId) =>
        hostId === 'gh'
          ? ok(
              list('gh', [
                repo('sreed/atlas', { pushed: 300, fork: true }),
                repo('atlas-dev/atlas', { pushed: 200 }),
                repo('atlas-dev/brand', { pushed: 100 }),
              ]),
            )
          : ok(list('gl', [repo('sam.reed/atlas', { pushed: 250 })], { owners: ['sam.reed'] })),
      gitRemoteParent: () =>
        ok({
          hostId: 'gh',
          remote: 'origin',
          fork: 'sreed/atlas',
          repo: repo('atlas-dev/atlas', { pushed: 200 }),
        }),
      ...over,
    });
    const asked = vi.spyOn(api, 'gitRemoteRepos');
    const model = new AddRemote('r1', api);
    await model.open();
    await vi.waitFor(() => expect(model.parent).not.toBeNull());
    return { model, asked, api };
  }

  it('ask every host that can list once, and none whose sign-in ended', async () => {
    const { model, asked } = await opened();
    expect(asked.mock.calls.map(([, hostId, refresh]) => [hostId, refresh])).toEqual([
      ['gh', false],
      ['gl', false],
    ]);
    expect(model.all().map((l) => `${l.host.hostId}:${l.repo.name}`)).toEqual([
      'gh:atlas',
      'gl:atlas',
      'gh:atlas',
      'gh:brand',
    ]);
    expect(model.skipped({ kind: 'all' }).map((s) => s.host.hostId)).toEqual(['own']);
  });

  it('show a host and an owner of it, and count each owner’s', async () => {
    const { model } = await opened();
    const of = (hostId: string, owner: string | null, text = '') =>
      model.shown({ kind: 'host', hostId, owner }, text).map((l) => `${l.repo.owner}/${l.repo.name}`);
    expect(of('gh', 'atlas-dev')).toEqual(['atlas-dev/atlas', 'atlas-dev/brand']);
    expect(of('gh', null, 'brand')).toEqual(['atlas-dev/brand']);
    expect(model.counts('gh')).toEqual({ sreed: 1, 'atlas-dev': 2 });
    expect(model.owners(model.host('gh') as RemoteHostView)).toEqual(['sreed', 'atlas-dev']);
  });

  it('suggest the fork’s parent where its host and owner are shown and it matches', async () => {
    const { model } = await opened();
    expect(model.suggested({ kind: 'all' }, '')?.repo.name).toBe('atlas');
    expect(model.suggested({ kind: 'host', hostId: 'gl', owner: null }, '')).toBeNull();
    expect(model.suggested({ kind: 'host', hostId: 'gh', owner: 'sreed' }, '')).toBeNull();
    expect(model.suggested({ kind: 'all' }, 'brand')).toBeNull();
    expect(model.suggested({ kind: 'address' }, '')).toBeNull();
  });

  it('say what failed, ask again on Refresh, and search a cut list on the host', async () => {
    let fail = true;
    const { model, asked, api } = await opened({
      gitRemoteRepos: (_repo, hostId) =>
        hostId === 'gl' && fail
          ? refused('hostUnreachable', 'gitlab.com could not be reached')
          : ok(list(hostId, [repo('sreed/atlas')], { truncated: hostId === 'gh' })),
      gitRemoteSearch: (_repo, hostId, text) => ok(list(hostId, [repo(`sreed/${text}-old`)])),
    });
    expect(model.skipped({ kind: 'all' }).map((s) => [s.host.hostId, s.list?.state])).toEqual([
      ['gl', 'failed'],
      ['own', undefined],
    ]);
    fail = false;
    await model.load('gl', true);
    expect(asked.mock.calls.at(-1)).toEqual(['r1', 'gl', true]);
    expect(model.skipped({ kind: 'all' }).map((s) => s.host.hostId)).toEqual(['own']);
    expect(model.cut({ kind: 'all' }).map((h) => h.hostId)).toEqual(['gh']);
    const searched = vi.spyOn(api, 'gitRemoteSearch');
    await model.search('gh', 'atlas');
    expect(searched).toHaveBeenCalledWith('r1', 'gh', 'atlas');
    const names = (text: string) =>
      model.shown({ kind: 'host', hostId: 'gh', owner: null }, text).map((l) => l.repo.name);
    expect(names('atlas')).toEqual(['atlas', 'atlas-old']);
    // What was found is of what was typed then.
    expect(names('')).toEqual(['atlas']);
  });

  it('keep a list that is read again on Refresh until its new answer comes', async () => {
    let names = ['sreed/atlas'];
    let answer: () => void = () => {};
    const { model } = await opened({
      gitRemoteRepos: (_repo, hostId, refresh) =>
        refresh
          ? new Promise(
              (done) =>
                (answer = () =>
                  done(
                    ok(
                      list(
                        hostId,
                        names.map((n) => repo(n)),
                      ),
                    ),
                  )),
            )
          : ok(
              list(
                hostId,
                names.map((n) => repo(n)),
              ),
            ),
    });
    const gh = { kind: 'host', hostId: 'gh', owner: null } as const;
    const shown = () => model.shown(gh, '').map((l) => l.repo.name);
    expect(shown()).toEqual(['atlas']);
    names = ['sreed/atlas', 'sreed/brand'];
    const again = model.load('gh', true);
    // The list as it was, and the host said to be read.
    expect([shown(), model.reading(gh).map((h) => h.hostId)]).toEqual([['atlas'], ['gh']]);
    answer();
    await again;
    expect([shown(), model.reading(gh)]).toEqual([['atlas', 'brand'], []]);
  });

  it('search a cut list on its host for what is typed, once typing rests', async () => {
    const { model, api } = await opened({
      gitRemoteRepos: (_repo, hostId) =>
        ok(list(hostId, [repo('sreed/atlas')], { truncated: hostId === 'gh' })),
      gitRemoteSearch: (_repo, hostId, text) => ok(list(hostId, [repo(`sreed/${text}-old`)])),
    });
    const searched = vi.spyOn(api, 'gitRemoteSearch');
    vi.useFakeTimers();
    try {
      const all = { kind: 'all' } as const;
      for (const typed of ['a', 'at', 'atl', 'atlas ']) model.typed(all, typed);
      await vi.advanceTimersByTimeAsync(SEARCH_DELAY_MS - 1);
      expect(searched).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      // Only the host whose list was cut, only for what typing ended on.
      expect(searched.mock.calls).toEqual([['r1', 'gh', 'atlas']]);
      expect(model.shown(all, 'atlas').map((l) => l.repo.name)).toEqual(['atlas', 'atlas-old', 'atlas']);
      // The same words again, an empty field, or more than a host takes: nothing more is asked.
      model.typed(all, 'atlas');
      model.typed(all, '  ');
      model.typed(all, 'x'.repeat(101));
      await vi.advanceTimersByTimeAsync(SEARCH_DELAY_MS * 2);
      expect(searched).toHaveBeenCalledOnce();
      // Closed while typing rests: nothing is asked.
      model.typed(all, 'brand');
      model.close();
      await vi.advanceTimersByTimeAsync(SEARCH_DELAY_MS * 2);
      expect(searched).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it('drop what arrives after the dialog closed', async () => {
    let answer: (value: unknown) => void = () => {};
    const api = fakeGitApi({
      gitRemoteHosts: () => new Promise((resolve) => (answer = resolve)) as never,
    });
    const model = new AddRemote('r1', api);
    const opening = model.open();
    model.close();
    answer({ status: 'ok', data: { profileId: 'p1', profile: 'Personal', hosts: [host('gh')] } });
    await opening;
    expect(model.hosts).toBeNull();
  });

  it('list a profile of its own, before there is a repository, without a fork’s parent', async () => {
    const api = fakeGitApi({
      gitProfileHosts: (profile) =>
        ok({ profileId: profile, profile: 'Work', hosts: [host('gh'), host('own', { access: 'gitOnly' })] }),
      gitProfileRepos: (_profile, hostId) => ok(list(hostId, [repo('orbit/billing-api')])),
      gitProfileSearch: (_profile, hostId, text) => ok(list(hostId, [repo(`orbit/${text}`)])),
    });
    const asked = [
      vi.spyOn(api, 'gitRemoteHosts'),
      vi.spyOn(api, 'gitRemoteRepos'),
      vi.spyOn(api, 'gitRemoteParent'),
    ];
    const repos = vi.spyOn(api, 'gitProfileRepos');
    const model = new AddRemote({ profile: 'work' }, api);
    expect(model.profileId).toBe('work');
    await model.open();
    expect(repos.mock.calls).toEqual([['work', 'gh', false]]);
    expect(model.all().map((l) => l.repo.name)).toEqual(['billing-api']);
    const searched = vi.spyOn(api, 'gitProfileSearch');
    await model.search('gh', 'ledger');
    expect(searched).toHaveBeenCalledWith('work', 'gh', 'ledger');
    for (const spy of asked) expect(spy).not.toHaveBeenCalled();
    expect(model.parent).toBeNull();
    expect(new AddRemote('r1', api).profileId).toBeNull();
  });
});
