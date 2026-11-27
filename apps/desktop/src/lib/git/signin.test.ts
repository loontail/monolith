// "Sign in" from the Git area opens GP's Connect dialog for the repository's profile and the host it
// is about (docs/design/redesign/git.md 2.9, 2.12): from a failed push, from the pull requests' row, and
// "Connect a host" of Publish. It never opens anything else and starts nothing by itself.

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RemoteView, RepoDetail } from './api';
import { repoDetail, repoIdentity, repoView } from './fake';

const asked: [string | null, unknown][] = [];
vi.mock('$lib/git-profiles', () => ({
  gitProfiles: {
    identityOf: (repo: { detail: RepoDetail | null }) => repo.detail?.identity ?? null,
    signIn: (profileId: string | null, prefill: unknown) => asked.push([profileId, prefill]),
  },
}));

const { connectHost, listRemote, pushRemote, signIn } = await import('./signin');

const remote = (name: string, address: string, over: Partial<RemoteView> = {}): RemoteView => ({
  name,
  address,
  pushAddress: null,
  host: null,
  kind: null,
  hostId: null,
  web: null,
  ...over,
});

const repoWith = (over: Partial<RepoDetail>) =>
  ({ id: 'r1', view: repoView(), detail: repoDetail(over) }) as unknown as Parameters<typeof signIn>[0];

beforeEach(() => {
  asked.length = 0;
});

describe('the remote it is about', () => {
  const remotes = [
    remote('fork', 'https://github.com/sam/atlas.git'),
    remote('origin', 'https://github.com/team/atlas.git'),
  ];

  it('is the push target for a push, the upstream for the pull requests', () => {
    const repo = repoWith({
      remotes,
      upstream: { name: 'origin/main', remote: 'origin', branch: 'main', gone: false },
      push: { remote: 'fork', branch: 'main', name: 'fork/main', ahead: 1, rewritten: false, new: false },
    });
    expect(pushRemote(repo)?.name).toBe('fork');
    expect(listRemote(repo)?.name).toBe('origin');
  });

  it('is origin without an upstream, else the only one, else none for the list', () => {
    expect(listRemote(repoWith({ remotes }))?.name).toBe('origin');
    expect(listRemote(repoWith({ remotes: [remotes[0]!] }))?.name).toBe('fork');
    expect(listRemote(repoWith({ remotes: [remotes[0]!, remote('up', 'x')] }))).toBeUndefined();
    expect(pushRemote(repoWith({ remotes }))?.name, 'a push without a target: the first').toBe('fork');
  });
});

describe('Sign in', () => {
  it('asks for the repository’s profile with the remote’s kind and address', () => {
    const repo = repoWith({ identity: repoIdentity({ profileId: 'p-work' }) });
    signIn(repo, remote('origin', 'git@gitlab.com:team/atlas.git', { kind: 'gitlab' }));
    expect(asked).toEqual([
      ['p-work', { kind: 'gitlab', address: 'git@gitlab.com:team/atlas.git', repo: 'r1' }],
    ]);
  });

  it('takes the push address over the fetch address, and the failed sign-in over both', () => {
    const repo = repoWith({ identity: repoIdentity({ profileId: 'p1' }) });
    signIn(repo, remote('origin', 'https://a.example/x.git', { pushAddress: 'https://b.example/x.git' }));
    expect(asked.at(-1)?.[1]).toMatchObject({ address: 'https://b.example/x.git' });
    const failed = repoWith({
      identity: repoIdentity({
        profileId: 'p1',
        signIn: { kind: 'github', address: 'github.com', hostName: 'GitHub' },
      }),
    });
    signIn(failed, remote('origin', 'https://a.example/x.git'));
    expect(asked.at(-1)?.[1]).toEqual({ kind: 'github', address: 'github.com', name: 'GitHub', repo: 'r1' });
  });

  it('starts on an access token for a list it may not read, and at the host key for Connect', () => {
    const repo = repoWith({ identity: repoIdentity({ profileId: 'p1' }) });
    signIn(repo, remote('origin', 'https://gitlab.com/t/a.git', { kind: 'gitlab' }), { method: 'token' });
    expect(asked.at(-1)?.[1]).toMatchObject({ method: 'token' });
    signIn(repo, remote('origin', 'git@h.example:a.git'), { step: 'hostKey' });
    expect(asked.at(-1)?.[1]).toMatchObject({ step: 'hostKey' });
  });

  it('Connect a host opens the profile’s grid without a host', () => {
    connectHost(repoWith({ identity: repoIdentity({ profileId: 'p1' }) }));
    expect(asked).toEqual([['p1', {}]]);
  });
});
