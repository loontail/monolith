// The Connect dialog's state (docs/design/redesign/git-profiles.md 2.2) over a fake core: where it
// starts, what a tile and an address change, every step a sign-in can be in, the answers, a failure,
// Cancel, and that a token is handed over once.

import { describe, expect, it, vi } from 'vitest';
import type {
  AgainRequest,
  ConnectRequest,
  GitHostView,
  GitProfileView,
  HostsPort,
  Result,
  SignInEvent,
} from './contract';
import { HostFlow } from './signin.svelte';

const ok = <T>(data: T): Promise<Result<T>> => Promise.resolve({ status: 'ok', data });

const host = (over: Partial<GitHostView> = {}): GitHostView => ({
  id: 'h1',
  profileId: 'p1',
  kind: 'github',
  flavour: null,
  address: 'github.com',
  method: 'credentialManager',
  machineSignIn: false,
  username: 'sreed',
  userId: '1',
  credentialUser: 'sreed',
  commitEmail: null,
  accountEmail: null,
  ssh: null,
  api: 'full',
  state: 'signedOut',
  checkedAt: null,
  position: 0,
  name: 'GitHub',
  commitEmails: [],
  ...over,
});

const profile = (hosts: GitHostView[] = []): GitProfileView => ({
  id: 'p1',
  label: 'Work',
  color: '#2f6fd0',
  authorName: 'Sam Reed',
  authorEmail: 's.reed@work.example',
  signing: { on: false, key: null },
  machine: false,
  position: 0,
  createdAt: 0,
  initials: 'Wo',
  hosts,
  pending: [],
  usedBy: 0,
});

function setup() {
  let say: (event: SignInEvent) => void = () => {};
  const port = {
    options: vi.fn((_profile: string, _kind: string, address: string) =>
      ok({
        address,
        methods: ['credentialManager', 'sshKey', 'token'] as const,
        defaultMethod: 'credentialManager',
        accounts: [],
        tokenUrl: 'https://x',
        keysUrl: null,
      }),
    ),
    connect: vi.fn((_profile: string, _request: ConnectRequest, onEvent: (event: SignInEvent) => void) => {
      say = onEvent;
      return ok(1);
    }),
    again: vi.fn((_host: string, _request: AgainRequest, onEvent: (event: SignInEvent) => void) => {
      say = onEvent;
      return ok(2);
    }),
    answer: vi.fn(() => ok(null)),
    cancel: vi.fn(() => ok(null)),
  } as unknown as HostsPort;
  const done = vi.fn();
  const flow = new HostFlow(() => port, done);
  return { flow, port, done, say: (event: SignInEvent) => say(event) };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('HostFlow', () => {
  it('starts at the first kind the profile has not connected, with its address', async () => {
    const { flow, port } = setup();
    flow.connect(profile([host(), host({ id: 'h2', kind: 'gitlab', address: 'gitlab.com' })]));
    expect(flow.open).toBe(true);
    expect([flow.kind, flow.address]).toEqual(['bitbucket', 'bitbucket.org']);
    await settle();
    expect(port.options).toHaveBeenCalledWith('p1', 'bitbucket', 'bitbucket.org');
    expect(flow.primary).toBe('signIn');
  });

  it('takes a repository’s host as it is given, and its kind from a known address', () => {
    const { flow } = setup();
    flow.connect(profile(), { address: 'gitlab.com', repo: 'r1' });
    expect([flow.kind, flow.address, flow.repo]).toEqual(['gitlab', 'gitlab.com', 'r1']);
  });

  it('changes the address with the tile unless the user typed one', () => {
    const { flow } = setup();
    flow.connect(profile());
    flow.choose('gitlab');
    expect(flow.address).toBe('gitlab.com');
    flow.choose('gitea');
    expect(flow.address).toBe('');
    flow.address = 'git.example.com';
    flow.choose('ssh');
    expect(flow.address).toBe('git.example.com');
  });

  it('says what is wrong with an address, and is not ready without one', () => {
    const { flow } = setup();
    flow.connect(profile());
    flow.choose('gitea');
    expect(flow.ready).toBe(false);
    flow.address = 'http://git.example.com';
    expect(flow.addressProblem).toBe('httpsOnly');
    flow.address = 'git.example.com';
    expect(flow.addressProblem).toBeNull();
  });

  it('asks for a token with the method, hands it over once and forgets it', async () => {
    const { flow, port } = setup();
    flow.connect(profile());
    await settle();
    flow.use('token');
    expect(flow.primary).toBe('connect');
    expect(flow.ready).toBe(false);
    flow.token = 'ghp_secret';
    expect(flow.ready).toBe(true);
    await flow.submit();
    expect(port.connect).toHaveBeenCalledWith(
      'p1',
      expect.objectContaining({
        kind: 'github',
        address: 'github.com',
        method: 'token',
        token: 'ghp_secret',
      }),
      expect.any(Function),
    );
    expect(flow.token).toBe('');
  });

  it('walks the steps the core says and closes when it is done', async () => {
    const { flow, done, say } = setup();
    flow.connect(profile());
    await settle();
    await flow.submit();
    expect(flow.running).toBe(true);
    say({ kind: 'browser' });
    expect(flow.step.kind).toBe('browser');
    say({ kind: 'window' });
    expect(flow.step.kind).toBe('window');
    say({ kind: 'code', code: 'C0DE', url: 'https://github.com/login/device' });
    expect(flow.step).toEqual({ kind: 'code', code: 'C0DE', url: 'https://github.com/login/device' });
    say({ kind: 'checking' });
    const made = host({ state: 'connected' });
    say({ kind: 'done', host: made });
    expect(flow.open).toBe(false);
    expect(flow.done).toBe(made);
    expect(done).toHaveBeenCalledWith(made);
  });

  it('sends the user’s answers: the account, the host key, the other account', async () => {
    const { flow, port, say } = setup();
    flow.connect(profile());
    await settle();
    await flow.submit();
    say({ kind: 'chooseAccount', accounts: ['sreed', 'sreed-work'] });
    expect([flow.primary, flow.chosen]).toEqual(['continue', 'sreed']);
    flow.chosen = 'sreed-work';
    await flow.submit();
    expect(port.answer).toHaveBeenLastCalledWith(1, { kind: 'account', account: 'sreed-work' });
    say({ kind: 'hostKey', algorithm: 'ED25519', fingerprint: 'SHA256:x', published: true });
    expect(flow.primary).toBe('trust');
    await flow.submit();
    expect(port.answer).toHaveBeenLastCalledWith(1, { kind: 'trustHostKey' });
    say({ kind: 'otherAccount', expected: 'sreed', actual: 'sam' });
    expect(flow.primary).toBe('use');
    await flow.submit();
    expect(port.answer).toHaveBeenLastCalledWith(1, { kind: 'useActual' });
  });

  it('says a failure and offers another try, and a code after a browser that failed', async () => {
    const { flow, port, say } = setup();
    flow.connect(profile());
    await settle();
    await flow.submit();
    say({ kind: 'browser' });
    say({ kind: 'failed', code: 'signInRefused', message: 'refused' });
    expect(flow.step.kind).toBe('form');
    expect(flow.failure).toEqual({ code: 'signInRefused', message: 'refused' });
    expect(flow.primary).toBe('tryAgain');
    expect(flow.offersCode).toBe(true);
    flow.useCode();
    expect(flow.failure).toBeNull();
    await flow.submit();
    expect(port.connect).toHaveBeenLastCalledWith(
      'p1',
      expect.objectContaining({ device: true }),
      expect.any(Function),
    );
  });

  it('shows nothing for a cancelled sign-in, and Cancel ends a running one', async () => {
    const { flow, port, say } = setup();
    flow.connect(profile());
    await settle();
    await flow.submit();
    say({ kind: 'failed', code: 'cancelled', message: '' });
    expect(flow.failure).toBeNull();
    await flow.submit();
    say({ kind: 'browser' });
    await flow.cancel();
    expect(port.cancel).toHaveBeenCalledWith(1);
    expect(flow.open).toBe(false);
    // What comes after Cancel is not heard.
    say({ kind: 'checking' });
    expect(flow.step.kind).toBe('browser');
  });

  it('signs in again to a host without the grid, the way it has', async () => {
    const { flow, port } = setup();
    const github = host();
    flow.again(profile([github]), github);
    expect([flow.againHost, flow.kind, flow.readAddress]).toEqual([github, 'github', 'github.com']);
    await settle();
    expect(flow.primary).toBe('signIn');
    await flow.submit();
    expect(port.again).toHaveBeenCalledWith(
      'h1',
      { token: null, user: null, method: null, sshKeyId: null, device: false },
      expect.any(Function),
    );
  });

  it('signs in again another way, with a token and the user the host has', async () => {
    const { flow, port } = setup();
    const forgejo = host({ kind: 'https', address: 'git.example.com', name: 'HTTPS' });
    // A sign-in that cannot list pull requests starts on an access token.
    flow.again(profile([forgejo]), forgejo, { method: 'token' });
    await settle();
    expect(flow.primary).toBe('connect');
    expect(flow.ready).toBe(false);
    flow.token = 'tok_secret';
    // The user of the token is the one the host has unless another is typed.
    expect(flow.ready).toBe(true);
    await flow.submit();
    expect(port.again).toHaveBeenCalledWith(
      'h1',
      { token: 'tok_secret', user: null, method: 'token', sshKeyId: null, device: false },
      expect.any(Function),
    );
    expect(flow.token).toBe('');
  });

  it('keeps the key an SSH host has when it signs in again', async () => {
    const { flow, port } = setup();
    const key = { path: 'C:/Users/<user>/.ssh/id_ed25519', fingerprint: 'SHA256:k' };
    const ssh = host({
      kind: 'ssh',
      address: 'git@git.example.com',
      method: 'sshKey',
      ssh: { user: 'git', port: null, key },
    });
    flow.again(profile([ssh]), ssh);
    expect(flow.sshKeyId).toBe('SHA256:k');
    await settle();
    await flow.submit();
    expect(port.again).toHaveBeenCalledWith(
      'h1',
      expect.objectContaining({ method: null, sshKeyId: 'SHA256:k' }),
      expect.any(Function),
    );
  });

  it('starts at the host key: an unknown one of a new SSH host is checked at once', async () => {
    const { flow, port, say } = setup();
    flow.connect(profile(), { kind: 'ssh', address: 'git@git.example.com', repo: 'r1', step: 'hostKey' });
    await settle();
    expect(port.connect).toHaveBeenCalledWith(
      'p1',
      expect.objectContaining({ kind: 'ssh', address: 'git@git.example.com', method: 'sshKey', repo: 'r1' }),
      expect.any(Function),
    );
    say({ kind: 'hostKey', algorithm: 'ED25519', fingerprint: 'SHA256:x', published: false });
    expect(flow.primary).toBe('trust');
  });

  it('starts at the host key of a host that signs in with a key, and only offers the key to another', async () => {
    const { flow, port } = setup();
    const key = { path: 'C:/Users/<user>/.ssh/id_ed25519', fingerprint: 'SHA256:k' };
    const ssh = host({
      kind: 'ssh',
      address: 'git@git.example.com',
      method: 'sshKey',
      ssh: { user: 'git', port: null, key },
    });
    flow.again(profile([ssh]), ssh, { step: 'hostKey' });
    await settle();
    expect(port.again).toHaveBeenCalledTimes(1);
    const github = host();
    flow.again(profile([github]), github, { step: 'hostKey' });
    await settle();
    expect(port.again).toHaveBeenCalledTimes(1);
    expect([flow.chosenMethod, flow.primary, flow.running]).toEqual(['sshKey', 'connect', false]);
  });

  it('starts on the way this computer signs in with by default', async () => {
    const { flow, port } = setup();
    vi.mocked(port.options).mockImplementation((_p, _k, address) =>
      ok({
        address,
        methods: ['credentialManager', 'token'],
        defaultMethod: 'token',
        accounts: [],
        tokenUrl: null,
        keysUrl: null,
      }),
    );
    flow.connect(profile());
    await settle();
    expect([flow.chosenMethod, flow.primary]).toEqual(['token', 'connect']);
  });

  it('reads the ways to sign in once the typing of an address pauses, and says why they cannot be', async () => {
    vi.useFakeTimers();
    try {
      const { flow, port } = setup();
      flow.connect(profile());
      await vi.advanceTimersByTimeAsync(0);
      vi.mocked(port.options).mockClear();
      vi.mocked(port.options).mockImplementation(() =>
        Promise.resolve({
          status: 'error',
          error: { kind: 'refused', code: 'bannedHost', message: 'banned' },
        }),
      );
      for (const typed of ['g', 'gi', 'git.example.com']) {
        flow.address = typed;
        flow.edited();
        await vi.advanceTimersByTimeAsync(100);
      }
      expect(port.options).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(300);
      expect(port.options).toHaveBeenCalledTimes(1);
      expect(port.options).toHaveBeenCalledWith('p1', 'github', 'git.example.com');
      expect(flow.optionsFailed).toEqual({ kind: 'refused', code: 'bannedHost', message: 'banned' });
      expect(flow.methods).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });
});
