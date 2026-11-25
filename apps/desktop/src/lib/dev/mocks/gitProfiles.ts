// DEV ONLY. Git profiles in the dev mocks (docs/design/redesign/git-profiles.md 5.3): the profiles
// of the approved pictures (Personal, the machine's, with GitHub, GitLab and Forgejo; Work with its
// own sign-ins on two hosts of the company; Open source with GitHub), in memory. Every control
// works: profiles are made, changed and removed, hosts connect through a sign-in that walks its
// steps, and a pick in a repository changes the Git mock's repository (git.ts). Nothing signs in
// anywhere and nothing is read from a disk; names and addresses are made up.
//
// Flags put the page into each state; `git-host-<step>` stops a sign-in at that step, and an answer
// goes on to its end.

import type {
  ConnectRequest,
  GitHostView,
  GitProfilesChanged,
  GitProfileView,
  GitToolsView,
  HostKind,
  HostOptions,
  HostsPort,
  IdentityChoice,
  PendingRepo,
  ProfileSaved,
  RepoIdentity,
  Result,
  SignInEvent,
  SignInMethod,
  SigningFormat,
  SigningKeyView,
  SshKeyView,
} from '$lib/git-profiles/contract';
import {
  commitEmail,
  emailProblem,
  labelProblem,
  nameProblem,
  profileLetters,
} from '$lib/git-profiles/model';
import { useGitProfilesPort, type GitProfilesPort } from '$lib/git-profiles/port';
import { RING_COLORS } from '$lib/identity';
import { mockProjectRepos, mockRepoIdentity, setMockRepoIdentity } from './git';
import { wait, type MockArea } from './registry';
import type { MockWorld } from './world';

const DAY = 24 * 60 * 60_000;

const ok = <T>(data: T): Promise<Result<T>> => Promise.resolve({ status: 'ok', data });
const refused = <T>(code: string, message = code): Promise<Result<T>> =>
  Promise.resolve({ status: 'error', error: { kind: 'refused', code, message } });

const NAMES: Readonly<Record<HostKind, string>> = {
  github: 'GitHub',
  gitlab: 'GitLab',
  bitbucket: 'Bitbucket',
  gitea: 'Gitea',
  azureDevops: 'Azure DevOps',
  ssh: 'SSH',
  https: 'HTTPS',
};

let hostIds = 0;

function host(
  profileId: string,
  kind: HostKind,
  address: string,
  username: string | null,
  over: Partial<GitHostView> = {},
): GitHostView {
  return {
    id: `h${++hostIds}`,
    profileId,
    kind,
    flavour: null,
    address,
    method: kind === 'ssh' ? 'sshKey' : 'credentialManager',
    machineSignIn: false,
    username,
    userId: username ? String(4000 + hostIds) : null,
    credentialUser: username,
    commitEmail: null,
    ssh: null,
    api: 'full',
    state: 'connected',
    checkedAt: null,
    position: hostIds,
    name: NAMES[kind],
    ...over,
  };
}

function profile(
  id: string,
  label: string,
  color: string,
  authorName: string,
  authorEmail: string,
  machine: boolean,
  at: number,
): GitProfileView {
  return {
    id,
    label,
    color,
    authorName,
    authorEmail,
    signing: { on: false, key: null },
    machine,
    position: 0,
    createdAt: at,
    initials: profileLetters(label),
    hosts: [],
    pending: [],
    usedBy: 0,
  };
}

/** The profiles of the pictures. */
function pictured(now: number): GitProfileView[] {
  const personal = profile(
    'personal',
    'Personal',
    '#8457c9',
    'Sam Reed',
    'sam@home.example',
    true,
    now - 90 * DAY,
  );
  personal.signing = { on: true, key: null };
  personal.hosts = [
    host('personal', 'github', 'github.com', 'sam-reed', { machineSignIn: true }),
    host('personal', 'gitlab', 'gitlab.com', 'samreed', { machineSignIn: true, api: 'gitOnly' }),
    host('personal', 'gitea', 'git.home.example', 'sam', { flavour: 'Forgejo', name: 'Forgejo' }),
  ];
  const work = profile('work', 'Work', '#2f6fd0', 'Sam Reed', 's.reed@work.example', false, now - 60 * DAY);
  work.hosts = [
    host('work', 'gitlab', 'gitlab.work.example', 's.reed', { method: 'token', name: 'GitLab' }),
    host('work', 'github', 'github.work.example', 'sreed-work', { name: 'GitHub Enterprise' }),
  ];
  const oss = profile('oss', 'Open source', '#12877d', 'sreed', 'sreed@oss.example', false, now - 30 * DAY);
  oss.hosts = [host('oss', 'github', 'github.com', 'sreed')];
  return [personal, work, oss].map((p, i) => ({ ...p, position: i, usedBy: i === 2 ? 0 : 2 }));
}

const SIGNING_KEYS: readonly SigningKeyView[] = [
  { id: 'key-home', format: 'ssh', name: 'id_ed25519', detail: 'Ed25519, SHA256:q3Vb9tYdJ0m1rX…' },
  { id: 'key-work', format: 'ssh', name: 'id_ed25519_work', detail: 'Ed25519, SHA256:Lm7pW2cZ8kA4e…' },
  {
    id: 'key-gpg',
    format: 'openpgp',
    name: 'Sam Reed (home)',
    detail: 'sam@home.example, expires 2027-03-01',
  },
];

const SSH_KEYS: readonly SshKeyView[] = SIGNING_KEYS.filter((k) => k.format === 'ssh').map((k) => ({
  id: k.id,
  name: k.name,
  detail: k.detail,
}));

/** What a kind signs in with on this pretend computer (6.9). */
function methodsOf(kind: HostKind, address: string): SignInMethod[] {
  switch (kind) {
    case 'github':
      return ['credentialManager', 'githubCli', 'sshKey', 'token'];
    case 'gitlab':
      return address === 'gitlab.com' ? ['credentialManager', 'sshKey', 'token'] : ['token', 'sshKey'];
    case 'ssh':
      return ['sshKey'];
    case 'https':
      return ['credentialManager', 'token'];
    default:
      return ['credentialManager', 'sshKey', 'token'];
  }
}

const TOKEN_PAGES: Partial<Record<HostKind, (address: string) => string>> = {
  github: (a) => `https://${a}/settings/tokens/new?scopes=repo,workflow&description=Monolith`,
  gitlab: (a) =>
    `https://${a}/-/user_settings/personal_access_tokens?name=Monolith&scopes=read_api,read_user,read_repository,write_repository`,
  gitea: (a) => `https://${a}/user/settings/applications`,
};

class MockProfiles {
  profiles: GitProfileView[];
  readonly tools: GitToolsView;
  importing: boolean;
  readonly #flags: Set<string>;
  readonly #now: number;
  readonly #listeners = new Set<(change: GitProfilesChanged) => void>();
  #flows = new Map<
    string,
    {
      profileId: string;
      request: ConnectRequest | null;
      host: GitHostView | null;
      stop: boolean;
      events: (e: SignInEvent) => void;
    }
  >();
  #flowIds = 0;
  #keys = [...SSH_KEYS];

  constructor(world: MockWorld) {
    this.#flags = world.flags;
    this.#now = world.now;
    const on = (flag: string) => world.flags.has(flag);
    hostIds = 0;
    this.profiles = on('git-profiles-empty') || on('git-profiles-import') ? [] : pictured(this.#now);
    this.importing = on('git-profiles-import');
    const tool = (path: string, version: string) => ({ path, version, usable: true });
    this.tools = {
      git: on('git-profiles-nogit') ? null : tool('C:\\Program Files\\Git\\cmd\\git.exe', '2.51.0'),
      credentialManager: tool('C:\\Program Files\\Git\\mingw64\\bin\\git-credential-manager.exe', '2.6.1'),
      githubCli: null,
      gitlabCli: null,
      ssh: tool('C:\\Program Files\\Git\\usr\\bin\\ssh.exe', '10.0p2'),
      gpg: tool('C:\\Program Files\\Git\\usr\\bin\\gpg.exe', '2.4.7'),
    };
    if (on('git-profiles-pending')) {
      const pending: PendingRepo[] = [
        { name: 'infra', path: 'C:\\src\\atlas\\infra', code: 'configLocked' },
        { name: 'web', path: 'C:\\src\\atlas\\apps\\web', code: 'configReadOnly' },
      ];
      this.#edit('work', (p) => ({ ...p, pending }));
    }
    if (on('git-profiles-signedout')) {
      this.#edit('personal', (p) => ({
        ...p,
        hosts: p.hosts.map((h) =>
          h.kind === 'gitlab'
            ? { ...h, state: 'signedOut' as const }
            : h.kind === 'gitea'
              ? { ...h, state: 'unreachable' as const }
              : h,
        ),
      }));
    }
    if (on('git-profiles-full'))
      this.profiles = Array.from({ length: 20 }, (_, i) =>
        i < this.profiles.length
          ? (this.profiles[i] as GitProfileView)
          : {
              ...profile(
                `p${i}`,
                `Client ${i}`,
                RING_COLORS[i % RING_COLORS.length] ?? '#8457c9',
                'Sam Reed',
                `sam@client${i}.example`,
                false,
                this.#now,
              ),
              position: i,
            },
      );
  }

  #edit(id: string, change: (p: GitProfileView) => GitProfileView): GitProfileView | null {
    let edited: GitProfileView | null = null;
    this.profiles = this.profiles.map((p) => (p.id === id ? (edited = change(p)) : p));
    return edited;
  }

  #tell(change: GitProfilesChanged): void {
    for (const listener of this.#listeners) listener(change);
  }

  #saved(id: string): Promise<Result<ProfileSaved>> {
    const profile = this.profiles.find((p) => p.id === id);
    if (!profile) return refused('notFound');
    this.#tell({ profiles: true, repos: [] });
    return ok({ profile, pending: profile.pending });
  }

  port(): GitProfilesPort {
    return {
      list: async () => {
        await wait(this.#flags.has('git-profiles-slow') ? 60_000 : 60);
        if (this.#flags.has('git-profiles-failed'))
          return refused('databaseUnavailable', 'The database is not open');
        const importing = this.importing;
        return ok({ profiles: this.profiles, tools: this.tools, importing, problem: null });
      },
      create: async (label, authorName, authorEmail) => {
        await wait(150);
        if (
          labelProblem(
            label,
            this.profiles.map((p) => p.label),
          )
        )
          return refused('labelTaken');
        if (nameProblem(authorName)) return refused('nameInvalid');
        if (emailProblem(authorEmail)) return refused('emailInvalid');
        if (this.profiles.length >= 20) return refused('tooManyProfiles');
        const used = new Set(this.profiles.map((p) => p.color));
        const color = RING_COLORS.find((c) => !used.has(c)) ?? RING_COLORS[0] ?? '#8457c9';
        const made = {
          ...profile(`p${Date.now()}`, label, color, authorName, authorEmail, false, Date.now()),
          position: this.profiles.length,
        };
        this.profiles = [...this.profiles, made];
        this.#tell({ profiles: true, repos: [] });
        return ok(made);
      },
      update: async (id, patch) => {
        await wait(250);
        if (patch.label !== undefined) {
          const others = this.profiles.filter((p) => p.id !== id).map((p) => p.label);
          if (labelProblem(patch.label, others)) return refused('labelTaken');
        }
        if (patch.authorEmail !== undefined && emailProblem(patch.authorEmail))
          return refused('emailInvalid');
        if (patch.authorName !== undefined && nameProblem(patch.authorName)) return refused('nameInvalid');
        this.#edit(id, (p) => ({
          ...p,
          ...(patch.label !== undefined ? { label: patch.label, initials: profileLetters(patch.label) } : {}),
          ...(patch.authorName !== undefined ? { authorName: patch.authorName } : {}),
          ...(patch.authorEmail !== undefined ? { authorEmail: patch.authorEmail } : {}),
        }));
        return this.#saved(id);
      },
      retry: async (id) => {
        await wait(400);
        this.#edit(id, (p) => ({ ...p, pending: [] }));
        return this.#saved(id);
      },
      removePlan: async (id) => {
        await wait(120);
        const names = ['atlas', 'web', 'billing-sdk', 'docs-site', 'proto', 'infra'];
        const repos = names
          .map((name, i) => ({ name, id: ['atlas', 'web', 'billing', 'docs', 'proto', 'infra'][i] ?? name }))
          .filter((r) => mockRepoIdentity(r.id)?.profileId === id)
          .map((r) => ({ name: r.name, path: `C:\\src\\atlas\\${r.name}` }));
        return ok({ repos });
      },
      remove: async (id) => {
        await wait(250);
        this.profiles = this.profiles.filter((p) => p.id !== id);
        this.#tell({ profiles: true, repos: [] });
        return ok({ kept: [] });
      },
      identity: async (repoId) => {
        const identity = mockRepoIdentity(repoId);
        return identity ? ok(identity) : refused('repoUnknown');
      },
      projectRepos: async (projectId) => {
        if (this.#flags.has('git-project-slow')) return new Promise(() => {});
        await wait(120);
        if (this.#flags.has('git-project-failed'))
          return refused('gitMissing', 'Git is not installed on this computer');
        const repos = mockProjectRepos(projectId);
        // The second one belongs to another Windows user: git does not read it.
        if (this.#flags.has('git-project-unreadable') && repos[1])
          repos[1] = {
            ...repos[1],
            identity: null,
            error: {
              kind: 'refused',
              code: 'notTrusted',
              message: 'the folder belongs to another Windows user',
            },
          };
        return ok(repos);
      },
      setIdentity: async (repoId, choice) => {
        await wait(400);
        if (this.#flags.has('git-pick-failed'))
          return refused('configLocked', 'Another program is changing the repository’s settings');
        const before = mockRepoIdentity(repoId);
        if (!before) return refused('repoUnknown');
        const identity = this.#identity(before, choice);
        setMockRepoIdentity(repoId, identity);
        this.#tell({ profiles: false, repos: [repoId] });
        return ok({ identity, also: [], kept: [] });
      },
      listen: async (onchange) => {
        this.#listeners.add(onchange);
        return () => this.#listeners.delete(onchange);
      },
      hosts: this.#flags.has('git-profiles-nohosts') ? null : this.#hosts(),
    };
  }

  #identity(before: RepoIdentity, choice: IdentityChoice): RepoIdentity {
    if (choice.kind === 'own')
      return {
        ...before,
        profileId: null,
        source: 'own',
        name: 'Sam Reed',
        email: 'sam@laptop.example',
        drift: null,
      };
    const profile = this.profiles.find((p) => p.id === choice.id);
    if (!profile) return before;
    return {
      ...before,
      profileId: profile.id,
      source: 'assigned',
      name: profile.authorName,
      email: commitEmail(profile, before.remote?.hostId ?? null),
      signing: profile.signing.on,
      drift: null,
      driftDetail: null,
      signIn: null,
    };
  }

  #hosts(): HostsPort {
    const flags = this.#flags;
    const stopAt = [...flags].find((f) => f.startsWith('git-host-'))?.slice('git-host-'.length) ?? null;
    const run = async (id: string): Promise<void> => {
      const flow = this.#flows.get(id);
      if (!flow) return;
      const say = (event: SignInEvent): void => {
        if (!flow.stop) flow.events(event);
      };
      await wait(250);
      const kind = flow.request?.kind ?? flow.host?.kind ?? 'github';
      if (stopAt === 'failed') return say({ kind: 'failed', code: 'signInRefused', message: 'refused' });
      if (stopAt === 'changed')
        return say({
          kind: 'failed',
          code: 'hostKeyChanged',
          message: 'REMOTE HOST IDENTIFICATION HAS CHANGED',
        });
      if (stopAt === 'hostkey' || (kind === 'ssh' && !stopAt))
        return say({
          kind: 'hostKey',
          algorithm: 'ED25519',
          fingerprint: 'SHA256:+DiY3wvvV6TuJJhbpZisF/zLDA0zPMSvHdkr4UvCOqU',
          published: kind !== 'ssh',
        });
      if (stopAt === 'account')
        return say({ kind: 'chooseAccount', accounts: ['sam-reed', 'sam-reed-work'] });
      if (stopAt === 'other')
        return say({ kind: 'otherAccount', expected: 'sam-reed', actual: 'sam-reed-old' });
      if (stopAt === 'code')
        return say({ kind: 'code', code: 'C0DE-7F3A', url: 'https://github.com/login/device' });
      if (flow.request?.method === 'token') say({ kind: 'checking' });
      else say({ kind: stopAt === 'window' ? 'window' : 'browser' });
      if (stopAt === 'browser' || stopAt === 'window') return;
      await wait(900);
      return this.#finish(id);
    };
    return {
      options: async (profileId, kind, address) => {
        await wait(60);
        const profile = this.profiles.find((p) => p.id === profileId);
        const accounts = kind === 'github' && profile?.machine ? ['sam-reed', 'sam-reed-old'] : [];
        const options: HostOptions = {
          methods: methodsOf(kind, address),
          accounts,
          tokenUrl: TOKEN_PAGES[kind]?.(address) ?? null,
        };
        return ok(options);
      },
      connect: async (profileId, request, onEvent) => {
        await wait(80);
        const profile = this.profiles.find((p) => p.id === profileId);
        if (!profile) return refused('notFound');
        if (profile.hosts.some((h) => h.address === request.address && h.kind === request.kind))
          return refused('hostExists', `${request.address} is already connected`);
        const id = `flow${++this.#flowIds}`;
        this.#flows.set(id, { profileId, request, host: null, stop: false, events: onEvent });
        void run(id);
        return ok(id);
      },
      again: async (hostId, onEvent) => {
        await wait(80);
        const found = this.profiles.flatMap((p) => p.hosts).find((h) => h.id === hostId);
        if (!found) return refused('notFound');
        const id = `flow${++this.#flowIds}`;
        this.#flows.set(id, {
          profileId: found.profileId,
          request: null,
          host: found,
          stop: false,
          events: onEvent,
        });
        void run(id);
        return ok(id);
      },
      answer: async (flowId: string) => {
        await wait(120);
        if (!this.#flows.has(flowId)) return refused('notFound');
        void wait(500).then(() => this.#finish(flowId));
        return ok(null);
      },
      cancel: async (flowId) => {
        const flow = this.#flows.get(flowId);
        if (flow) flow.stop = true;
        this.#flows.delete(flowId);
        return ok(null);
      },
      update: async (hostId, patch) => {
        await wait(200);
        const owner = this.profiles.find((p) => p.hosts.some((h) => h.id === hostId));
        if (!owner) return refused('notFound');
        this.#edit(owner.id, (p) => ({
          ...p,
          hosts: p.hosts.map((h) =>
            h.id !== hostId
              ? h
              : {
                  ...h,
                  ...(patch.method ? { method: patch.method } : {}),
                  ...(patch.account ? { username: patch.account } : {}),
                  ...(patch.commitEmail !== undefined ? { commitEmail: patch.commitEmail } : {}),
                },
          ),
        }));
        return this.#saved(owner.id);
      },
      check: async (hostId) => {
        await wait(flags.has('git-profiles-checking') ? 60_000 : 300);
        const found = this.profiles.flatMap((p) => p.hosts).find((h) => h.id === hostId);
        return found ? ok({ ...found, checkedAt: Date.now() }) : refused('notFound');
      },
      disconnect: async (hostId) => {
        await wait(200);
        const owner = this.profiles.find((p) => p.hosts.some((h) => h.id === hostId));
        if (!owner) return refused('notFound');
        this.#edit(owner.id, (p) => ({ ...p, hosts: p.hosts.filter((h) => h.id !== hostId) }));
        return this.#saved(owner.id);
      },
      signingKeys: async () => {
        await wait(120);
        return ok([
          ...SIGNING_KEYS,
          ...this.#keys
            .filter((k) => !SIGNING_KEYS.some((s) => s.id === k.id))
            .map((k) => ({ ...k, format: 'ssh' as const })),
        ]);
      },
      setSigning: async (profileId, on, keyId) => {
        await wait(300);
        if (on && flags.has('git-sign-failed'))
          return refused(
            'signProbeFailed',
            'error: Load key "C:/Users/<user>/.ssh/id_ed25519": incorrect passphrase supplied',
          );
        const key: { id: string; name: string } | undefined =
          SIGNING_KEYS.find((k) => k.id === keyId) ?? this.#keys.find((k) => k.id === keyId);
        const format: SigningFormat = SIGNING_KEYS.find((k) => k.id === keyId)?.format ?? 'ssh';
        this.#edit(profileId, (p) => ({
          ...p,
          signing: {
            on,
            key: on && key ? { format, value: key.id, label: key.name } : p.signing.key,
          },
        }));
        return this.#saved(profileId);
      },
      sshKeys: async () => {
        await wait(100);
        return ok([...this.#keys]);
      },
      createSshKey: async (name) => {
        await wait(300);
        if (this.#keys.some((k) => k.name === name)) return refused('keyExists');
        const made: SshKeyView = { id: `key-${name}`, name, detail: 'Ed25519, SHA256:Nw4o0Q1fXy2Tb…' };
        this.#keys = [...this.#keys, made];
        return ok(made);
      },
      publicKey: async (keyId) => ok(`ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI${keyId} sam@home.example`),
    };
  }

  #finish(flowId: string): void {
    const flow = this.#flows.get(flowId);
    this.#flows.delete(flowId);
    if (!flow || flow.stop) return;
    let done: GitHostView;
    if (flow.host) {
      done = { ...flow.host, state: 'connected', checkedAt: Date.now() };
      this.#edit(flow.profileId, (p) => ({ ...p, hosts: p.hosts.map((h) => (h.id === done.id ? done : h)) }));
    } else {
      const request = flow.request as ConnectRequest;
      const name = request.kind === 'gitea' ? 'Forgejo' : NAMES[request.kind];
      done = host(flow.profileId, request.kind, request.address, 'sam-reed', {
        method: request.method,
        name,
        ...(request.kind === 'gitea' ? { flavour: 'Forgejo' } : {}),
      });
      this.#edit(flow.profileId, (p) => ({ ...p, hosts: [...p.hosts, done] }));
    }
    flow.events({ kind: 'done', host: done });
    this.#tell({ profiles: true, repos: [] });
  }
}

export const gitProfilesMocks: MockArea = {
  flags: {
    'git-profiles-empty': 'no Git profile',
    'git-profiles-import': 'the user’s own Git identity is being read',
    'git-profiles-slow': 'the Git profiles take long to read',
    'git-profiles-failed': 'the Git profiles cannot be read',
    'git-profiles-nogit': 'Git is not installed',
    'git-profiles-pending': 'Work is not written into two repositories',
    'git-profiles-signedout': 'a host of Personal is signed out, another could not be reached',
    'git-profiles-full': 'twenty profiles: no more can be made',
    'git-profiles-nohosts': 'the core has no host commands (before GP-2)',
    'git-pick-failed': 'a pick in a repository cannot be written',
    'git-project-slow': 'the repositories of a project are looked for and never found',
    'git-project-failed': 'the repositories of a project cannot be listed',
    'git-project-unreadable': 'git cannot read the second repository of the project',
    'git-sign-failed': 'signing with the chosen key fails',
    'git-host-browser': 'a sign-in waits for the browser',
    'git-host-window': 'a sign-in waits for a window of Git Credential Manager',
    'git-host-code': 'a sign-in shows a code',
    'git-host-account': 'a sign-in asks which account',
    'git-host-hostkey': 'a new host key is to be trusted',
    'git-host-changed': 'the host key changed',
    'git-host-other': 'the sign-in was made with another account',
    'git-host-failed': 'the host refuses the sign-in',
    'git-profiles-checking': 'checking a host’s sign-in takes long',
  },
  init: (world) => useGitProfilesPort(new MockProfiles(world).port()),
};
