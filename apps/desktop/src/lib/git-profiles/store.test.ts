// The store of Git profiles over a fake core: one read that
// follows the core's changes, a pick that shows at once and goes back when it cannot be written, the
// dialogs of the page, and host checks that are not repeated within five minutes.

import { describe, expect, it, vi } from 'vitest';
import type {
  GitHostView,
  GitProfilesChanged,
  GitProfilesView,
  GitProfileView,
  HostsPort,
  IdentityChanged,
  RepoIdentity,
  Result,
} from './contract';
import type { GitProfilesPort } from './port';
import { GitProfilesStore, type RepoLike } from './store.svelte';

const ok = <T>(data: T): Promise<Result<T>> => Promise.resolve({ status: 'ok', data });
const no = <T>(code: string): Promise<Result<T>> =>
  Promise.resolve({ status: 'error', error: { kind: 'refused', code, message: `refused: ${code}` } });

const host = (over: Partial<GitHostView> = {}): GitHostView => ({
  id: 'h1',
  profileId: 'work',
  kind: 'github',
  address: 'github.com',
  method: 'credentialManager',
  machineSignIn: false,
  username: 'sreed',
  userId: '1',
  credentialUser: 'sreed',
  commitEmail: null,
  accountEmail: null,
  avatar: null,
  ssh: null,
  api: 'full',
  state: 'connected',
  checkedAt: null,
  position: 0,
  name: 'GitHub',
  commitEmails: [],
  picture: null,
  keysUrl: 'https://github.com/settings/ssh/new',
  ...over,
});

const profile = (id: string, label: string, email: string, hosts: GitHostView[] = []): GitProfileView => ({
  id,
  label,
  color: '#2f6fd0',
  authorName: 'Sam Reed',
  authorEmail: email,
  signing: { on: false, key: null },
  machine: false,
  position: 0,
  createdAt: 0,
  picture: { kind: 'auto' },
  initials: label.slice(0, 2),
  hosts,
  pending: [],
  usedBy: 0,
  photo: null,
});

const identity = (over: Partial<RepoIdentity> = {}): RepoIdentity => ({
  profileId: 'home',
  source: 'assigned',
  name: 'Sam Reed',
  email: 'sam@home.example',
  signing: false,
  drift: null,
  driftDetail: null,
  remote: null,
  signIn: null,
  ...over,
});

/** Host commands that answer nothing unless a test says what. */
const noHosts = (over: Partial<HostsPort> = {}): HostsPort => {
  const none = () => no<never>('unexpected');
  return {
    options: vi.fn(none),
    connect: vi.fn(none),
    again: vi.fn(none),
    answer: vi.fn(none),
    cancel: vi.fn(none),
    update: vi.fn(none),
    check: vi.fn(none),
    disconnectPlan: vi.fn(none),
    disconnect: vi.fn(none),
    signingKeys: vi.fn(none),
    setSigning: vi.fn(none),
    sshKeys: vi.fn(none),
    createSshKey: vi.fn(none),
    publicKey: vi.fn(none),
    ...over,
  };
};

function fake(over: Partial<GitProfilesPort> = {}) {
  let tell: (change: GitProfilesChanged) => void = () => {};
  const profiles = [
    profile('home', 'Personal', 'sam@home.example'),
    profile('work', 'Work', 's.reed@work.example', [host()]),
  ];
  const port: GitProfilesPort = {
    list: vi.fn(() =>
      ok({
        profiles,
        tools: { git: null, credentialManager: null, githubCli: null, gitlabCli: null, ssh: null, gpg: null },
        importing: false,
        problem: null,
      }),
    ),
    create: vi.fn((label: string, name: string, email: string) =>
      ok({ ...profile('new', label, email), authorName: name }),
    ),
    update: vi.fn((id: string) =>
      ok({ profile: profiles.find((p) => p.id === id) as GitProfileView, pending: [] }),
    ),
    readPictures: vi.fn(() => ok(null)),
    retry: vi.fn((id: string) =>
      ok({ profile: profiles.find((p) => p.id === id) as GitProfileView, pending: [] }),
    ),
    removePlan: vi.fn(() => ok({ repos: [{ name: 'infra', path: 'C:\\src\\infra' }], signOut: [] })),
    remove: vi.fn(() => ok({ kept: [] })),
    identity: vi.fn(() => ok(identity())),
    projectRepos: vi.fn(() => ok([])),
    setIdentity: vi.fn((_repo: string, choice) =>
      ok({
        identity: identity({ profileId: choice.kind === 'profile' ? choice.id : null }),
        also: [],
        kept: [],
      }),
    ),
    cloneProfile: vi.fn((_project: string, url: string) => ok(url.includes('work') ? 'work' : 'home')),
    listen: vi.fn(async (onchange: (change: GitProfilesChanged) => void) => {
      tell = onchange;
      return () => {};
    }),
    hosts: noHosts(),
    ...over,
  };
  return { port, tell: (change: GitProfilesChanged) => tell(change) };
}

const shell = () => ({ openSettings: vi.fn(), notice: vi.fn() });
const repo = (id = 'r1', identityNow: RepoIdentity = identity()): RepoLike => ({
  id,
  view: { identity: identityNow },
  detail: { identity: identityNow },
});

describe('GitProfilesStore', () => {
  it('reads once, follows the core’s changes, and reads again from a new port', async () => {
    const one = fake();
    let port = one.port;
    const store = new GitProfilesStore(() => port, shell());
    await Promise.all([store.ensure(), store.ensure()]);
    expect(one.port.list).toHaveBeenCalledTimes(1);
    expect(store.profiles.map((p) => p.label)).toEqual(['Personal', 'Work']);
    expect(store.loaded).toBe(true);
    one.tell({ profiles: true, repos: [] });
    await vi.waitFor(() => expect(one.port.list).toHaveBeenCalledTimes(2));
    const two = fake();
    port = two.port;
    await store.ensure();
    expect(two.port.list).toHaveBeenCalledTimes(1);
    // The old port's changes are not followed any more.
    one.tell({ profiles: true, repos: [] });
    await Promise.resolve();
    expect(one.port.list).toHaveBeenCalledTimes(2);
  });

  it('says why the profiles cannot be read, and reads again on the next call', async () => {
    const { port } = fake({ list: vi.fn(() => no<GitProfilesView>('databaseUnavailable')) });
    const store = new GitProfilesStore(() => port, shell());
    await store.ensure();
    expect(store.failed?.code).toBe('databaseUnavailable');
    await store.ensure();
    expect(port.list).toHaveBeenCalledTimes(2);
  });

  it('forgets what a port that was replaced said: nothing is known until the new one answers', async () => {
    const one = fake({ list: vi.fn(() => no<GitProfilesView>('noCore')) });
    let port = one.port;
    const store = new GitProfilesStore(() => port, shell());
    await store.ensure();
    expect([store.loaded, store.failed?.code]).toEqual([true, 'noCore']);
    let answer: (result: Result<GitProfilesView>) => void = () => {};
    const two = fake({ list: vi.fn(() => new Promise<Result<GitProfilesView>>((done) => (answer = done))) });
    port = two.port;
    const read = store.ensure();
    expect([store.loaded, store.failed]).toEqual([false, null]);
    answer({ status: 'error', error: { kind: 'refused', code: 'databaseUnavailable', message: 'no' } });
    await read;
    expect([store.loaded, store.failed?.code]).toEqual([true, 'databaseUnavailable']);
  });

  it('finds whose an address is', async () => {
    const { port } = fake();
    const store = new GitProfilesStore(() => port, shell());
    await store.ensure();
    expect(store.ofEmail('S.Reed@work.example')?.id).toBe('work');
    expect(store.ofEmail('kim@work.example')).toBeNull();
  });

  it('shows a pick at once and keeps what the core wrote', async () => {
    const { port } = fake();
    const store = new GitProfilesStore(() => port, shell());
    await store.ensure();
    const r = repo();
    const done = store.setIdentity(r, { kind: 'profile', id: 'work' });
    expect(store.identityOf(r)?.profileId).toBe('work');
    expect(store.identityOf(r)?.email).toBe('s.reed@work.example');
    expect(store.writing.has('r1')).toBe(true);
    expect(await done).toBe(true);
    expect(store.writing.has('r1')).toBe(false);
    expect(store.identityOf(r)?.profileId).toBe('work');
    expect(store.pickFailed.has('r1')).toBe(false);
    // A newer read of the Git view wins.
    const fresh: RepoLike = { ...r, detail: { identity: identity({ profileId: 'home' }) } };
    expect(store.identityOf(fresh)?.profileId).toBe('home');
  });

  it('puts the old profile back when a pick cannot be written, says why, and reads the repository again', async () => {
    const { port } = fake({ setIdentity: vi.fn(() => no<IdentityChanged>('configLocked')) });
    const store = new GitProfilesStore(() => port, shell());
    await store.ensure();
    const r = repo();
    expect(await store.setIdentity(r, { kind: 'profile', id: 'work' })).toBe(false);
    expect(store.identityOf(r)?.profileId).toBe('home');
    expect(store.pickFailed.get('r1')?.error).toMatchObject({ code: 'configLocked' });
    expect(port.identity).toHaveBeenCalledWith('r1');
    // "Try again" picks the same once more.
    await store.again(r);
    expect(port.setIdentity).toHaveBeenLastCalledWith('r1', { kind: 'profile', id: 'work' });
  });

  it('reads again every repository the window shows that the core says changed, and shows the answer', async () => {
    const { port, tell } = fake();
    const store = new GitProfilesStore(() => port, shell());
    await store.ensure();
    // Shown, never picked here: a profile's e-mail changed and the repository could not be written.
    const r = repo();
    expect(store.identityOf(r)?.drift).toBeNull();
    vi.mocked(port.identity).mockImplementation(() => ok(identity({ drift: 'notWritten' })));
    tell({ profiles: true, repos: ['r1', 'other'] });
    await vi.waitFor(() => expect(store.identityOf(r)?.drift).toBe('notWritten'));
    expect(port.identity).toHaveBeenCalledWith('r1');
    // One the window does not show is nobody's to read.
    expect(port.identity).not.toHaveBeenCalledWith('other');
    // A newer read of the Git view wins over it.
    const fresh: RepoLike = { ...r, detail: { identity: identity() } };
    expect(store.identityOf(fresh)?.drift).toBeNull();
  });

  it('keeps the newest answer about a repository', async () => {
    const answers: ((value: Result<RepoIdentity>) => void)[] = [];
    const { port, tell } = fake({
      identity: vi.fn(() => new Promise<Result<RepoIdentity>>((resolve) => answers.push(resolve))),
    });
    const store = new GitProfilesStore(() => port, shell());
    await store.ensure();
    const r = repo();
    store.identityOf(r);
    tell({ profiles: false, repos: ['r1'] });
    tell({ profiles: false, repos: ['r1'] });
    await vi.waitFor(() => expect(answers).toHaveLength(2));
    answers[1]?.({ status: 'ok', data: identity({ drift: 'changed' }) });
    answers[0]?.({ status: 'ok', data: identity({ drift: 'notWritten' }) });
    await vi.waitFor(() => expect(store.identityOf(r)?.drift).toBe('changed'));
    await Promise.resolve();
    expect(store.identityOf(r)?.drift).toBe('changed');
  });

  it('shows a pick with the e-mail of the new profile’s host the repository pushes to', async () => {
    const noReply = '1+sreed@users.noreply.github.com';
    const { port } = fake({
      list: vi.fn(() =>
        ok({
          profiles: [
            profile('home', 'Personal', 'sam@home.example'),
            profile('work', 'Work', 's.reed@work.example', [host({ commitEmail: noReply })]),
          ],
          tools: {
            git: null,
            credentialManager: null,
            githubCli: null,
            gitlabCli: null,
            ssh: null,
            gpg: null,
          },
          importing: false,
          problem: null,
        }),
      ),
      setIdentity: vi.fn(() => new Promise<Result<IdentityChanged>>(() => {})),
    });
    const store = new GitProfilesStore(() => port, shell());
    await store.ensure();
    const remote = {
      name: 'origin',
      protocol: 'https' as const,
      host: 'github.com',
      pushHost: null,
      rewritten: false,
      hostId: null,
    };
    const r = repo('r1', identity({ remote }));
    void store.setIdentity(r, { kind: 'profile', id: 'work' });
    expect(store.identityOf(r)).toMatchObject({
      profileId: 'work',
      email: noReply,
      remote: { hostId: 'h1' },
    });
  });

  it('shows a profile it made, and prefills New profile with the first author or the repository’s own', async () => {
    const { port } = fake();
    const store = new GitProfilesStore(() => port, shell());
    await store.ensure();
    store.openNew();
    expect(store.dialog).toEqual({ kind: 'new', name: 'Sam Reed', email: 'sam@home.example' });
    store.openNew({ name: 'Sam', email: 'sam@laptop.example' });
    expect(store.dialog).toEqual({ kind: 'new', name: 'Sam', email: 'sam@laptop.example' });
    expect(await store.create('Client', 'Sam Reed', 'sam@client.example')).toBeNull();
    expect(store.selected).toBe('new');
    expect(store.dialog).toBeNull();
    expect(store.profiles.at(-1)?.label).toBe('Client');
  });

  it('gives a profile made for Clone to Clone, which shows no Settings', async () => {
    const { port } = fake();
    const tell = shell();
    const store = new GitProfilesStore(() => port, tell);
    await store.ensure();
    const made: string[] = [];
    store.openNew(undefined, (id) => made.push(id));
    expect(store.dialog).toMatchObject({ kind: 'new', name: 'Sam Reed', email: 'sam@home.example' });
    expect(await store.create('Client', 'Sam Reed', 'sam@client.example')).toBeNull();
    expect(made).toEqual(['new']);
    expect(store.dialog).toBeNull();
    expect(tell.openSettings).not.toHaveBeenCalled();
  });

  it('asks the core which profile a clone of an address gets, and knows none when it cannot say', async () => {
    const { port } = fake();
    const store = new GitProfilesStore(() => port, shell());
    expect(await store.cloneProfile('p1', 'https://github.work.example/team/infra.git')).toBe('work');
    expect(port.cloneProfile).toHaveBeenCalledWith('p1', 'https://github.work.example/team/infra.git');
    const failing = new GitProfilesStore(
      () => fake({ cloneProfile: vi.fn(() => no<string | null>('noCore')) }).port,
      shell(),
    );
    expect(await failing.cloneProfile('p1', 'https://x.example/r.git')).toBeNull();
  });

  it('removes a profile with its plan, shows the next one, and says what stayed', async () => {
    const { port } = fake({
      remove: vi.fn(() => ok({ kept: [{ name: 'infra', path: 'x', keys: ['user.email'], code: null }] })),
    });
    const tell = shell();
    const store = new GitProfilesStore(() => port, tell);
    await store.ensure();
    store.selected = 'home';
    await store.askRemove('home');
    expect(store.dialog).toEqual({
      kind: 'remove',
      id: 'home',
      plan: { repos: [{ name: 'infra', path: 'C:\\src\\infra' }], signOut: [] },
      failed: null,
    });
    expect(await store.remove('home', false, (names) => `kept ${names.join()}`)).toBeNull();
    expect(store.profiles.map((p) => p.id)).toEqual(['work']);
    expect(store.selected).toBe('work');
    expect(tell.notice).toHaveBeenCalledWith('kept infra');
  });

  it('opens Settings at a profile with a dialog', async () => {
    const { port } = fake();
    const tell = shell();
    const store = new GitProfilesStore(() => port, tell);
    await store.ensure();
    store.openSettings('work', 'newGitProfile');
    expect(tell.openSettings).toHaveBeenCalledWith('work', 'newGitProfile');
    expect(store.selected).toBe('work');
  });

  it('opens a failure’s Sign in over the window: a host the profile has signs in again, another connects', async () => {
    const { port } = fake();
    const tell = shell();
    const store = new GitProfilesStore(() => port, tell);
    await store.ensure();
    store.signIn('home', { kind: 'gitlab', address: 'gitlab.com', repo: 'r1' });
    expect(tell.openSettings).not.toHaveBeenCalled();
    expect([store.flow.open, store.flow.againHost, store.flow.profileId]).toEqual([true, null, 'home']);
    expect([store.flow.kind, store.flow.address, store.flow.repo]).toEqual(['gitlab', 'gitlab.com', 'r1']);
    // The address of a remote may be written otherwise; a sign-in that cannot list pull requests
    // starts on an access token.
    store.signIn('work', { address: 'GitHub.com', method: 'token' });
    expect(store.flow.againHost?.id).toBe('h1');
    expect(store.flow.method).toBe('token');
  });

  it('signs in to a remote’s host as the core finds it, its key asked for over SSH', async () => {
    const { port } = fake();
    const store = new GitProfilesStore(() => port, shell());
    await store.ensure();
    // A remote over SSH on a server of an integration starts on a key.
    store.signIn('home', {
      kind: 'gitlab',
      address: 'git@gitlab.corp.example:team/app.git',
      repo: 'r1',
      step: 'hostKey',
    });
    expect([store.flow.kind, store.flow.address, store.flow.method]).toEqual([
      'gitlab',
      'gitlab.corp.example',
      'sshKey',
    ]);
    expect([store.flow.fixed, store.flow.readAddress]).toEqual([true, 'gitlab.corp.example']);
    // Over https the default way is the computer's.
    store.signIn('home', { address: 'https://gitlab.com/team/app.git', repo: 'r1' });
    expect([store.flow.kind, store.flow.address, store.flow.addressProblem, store.flow.method]).toEqual([
      'gitlab',
      'gitlab.com',
      null,
      null,
    ]);
    // A host the profile has, reached over SSH, signs in again and starts on a key; the sign-in it
    // has stays until a new one is made.
    store.signIn('work', { kind: 'github', address: 'git@github.com:org/repo.git', repo: 'r1' });
    expect([store.flow.againHost?.id, store.flow.method]).toEqual(['h1', 'sshKey']);
    // A way asked for wins (a sign-in that cannot list pull requests).
    store.signIn('work', { kind: 'github', address: 'git@github.com:org/repo.git', method: 'token' });
    expect(store.flow.method).toBe('token');
  });

  it('asks Disconnect with what the core says goes, and says why it cannot be said', async () => {
    const plan = vi.fn(() => ok('forget' as const));
    const { port } = fake({ hosts: noHosts({ disconnectPlan: plan }) });
    const store = new GitProfilesStore(() => port, shell());
    await store.ensure();
    const github = store.view('work')?.hosts[0] as GitHostView;
    const asked = store.askDisconnect(github);
    // The question waits for the plan.
    expect(store.dialog).toMatchObject({ kind: 'disconnect', host: github, plan: null, failed: null });
    await asked;
    expect(store.dialog).toMatchObject({ kind: 'disconnect', plan: 'forget', failed: null });
    plan.mockImplementationOnce(() => no('notFound'));
    await store.askDisconnect(github);
    expect(store.dialog).toMatchObject({ kind: 'disconnect', plan: null, failed: { code: 'notFound' } });
    // A dialog closed meanwhile stays closed.
    const late = store.askDisconnect(github);
    store.dialog = null;
    await late;
    expect(store.dialog).toBeNull();
  });

  it('checks a host when its row opens, at most every five minutes', async () => {
    let now = 1_000_000;
    const hosts = {
      check: vi.fn(() => ok({ ...host(), state: 'signedOut' as const })),
    } as unknown as HostsPort;
    const { port } = fake({ hosts });
    const store = new GitProfilesStore(
      () => port,
      shell(),
      () => now,
    );
    await store.ensure();
    const github = store.view('work')?.hosts[0] as GitHostView;
    await store.checkHost(github);
    expect(store.view('work')?.hosts[0]?.state).toBe('signedOut');
    now += 4 * 60_000;
    await store.checkHost(github);
    expect(hosts.check).toHaveBeenCalledTimes(1);
    now += 2 * 60_000;
    await store.checkHost(github);
    expect(hosts.check).toHaveBeenCalledTimes(2);
  });

  it('disconnects a host and checks it anew if it comes back', async () => {
    let now = 1_000_000;
    const work = profile('work', 'Work', 's.reed@work.example');
    const hosts = noHosts({
      check: vi.fn(() => ok(host())),
      disconnect: vi.fn(() => ok({ profile: work, pending: [] })),
    });
    const { port } = fake({ hosts });
    const store = new GitProfilesStore(
      () => port,
      shell(),
      () => now,
    );
    await store.ensure();
    const github = store.view('work')?.hosts[0] as GitHostView;
    await store.checkHost(github);
    await store.askDisconnect(github);
    expect(await store.disconnect(github)).toBeNull();
    expect([store.view('work')?.hosts, store.dialog]).toEqual([[], null]);
    now += 1000;
    await store.checkHost(github);
    expect(hosts.check).toHaveBeenCalledTimes(2);
  });

  it('makes an SSH key for the profile it is made from', async () => {
    const createSshKey = vi.fn(() => no<never>('keyExists'));
    const { port } = fake({ hosts: noHosts({ createSshKey }) });
    const store = new GitProfilesStore(() => port, shell());
    expect(await store.createSshKey('id_work', 'work')).toMatchObject({ status: 'error' });
    expect(createSshKey).toHaveBeenCalledWith('id_work', 'work');
  });
});
