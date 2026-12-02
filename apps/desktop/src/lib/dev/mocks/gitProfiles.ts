// DEV ONLY. Git profiles in the dev mocks: the profiles
// of the approved pictures (Personal, the machine's, with GitHub, GitLab and Bitbucket; Work with its
// own sign-ins on two hosts of the company; Open source with GitHub), in memory. Every control
// works: profiles are made, changed and removed, hosts connect through a sign-in that walks its
// steps, and a pick in a repository changes the Git mock's repository (git.ts). Nothing signs in
// anywhere and nothing is read from a disk; names and addresses are made up.
//
// Flags put the page into each state; `git-host-<step>` stops a sign-in at that step, and an answer
// goes on to its end.

import type {
  AgainRequest,
  ConnectRequest,
  GitHostView,
  GitProfilesChanged,
  GitProfileView,
  GitToolsView,
  HostKind,
  HostOptions,
  HostSignOut,
  HostsPort,
  IdentityChoice,
  PendingRepo,
  ProfileSaved,
  RepoIdentity,
  Result,
  SignInEvent,
  SignInMethod,
  SigningKeyView,
  SshKeyView,
} from '$lib/git-profiles/contract';
import {
  commitEmail,
  emailProblem,
  labelProblem,
  nameProblem,
  pictureHost,
  profileLetters,
  pushHostOf,
  readAddress,
  remoteHost,
  sshKeyDetail,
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
};

let hostIds = 0;

/** A made-up account picture: a head and shoulders on a ground, as a `data:` SVG. */
function portrait(ground: string, skin: string, hair: string): string {
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="${ground}"/>` +
    `<path d="M8 64c2-15 12-22 24-22s22 7 24 22z" fill="#e3e9ee"/><circle cx="32" cy="27" r="12" fill="${skin}"/>` +
    `<path d="M19 26c0-10 6-15 13-15s13 5 13 14c-4-4-8-5-13-5s-9 2-13 6z" fill="${hair}"/></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

/** The pictures of the accounts of the pictures' profiles. */
const PORTRAITS = {
  samReed: portrait('#3d6b8f', '#e9bf98', '#4a2f1e'),
  samreed: portrait('#a8743f', '#e9bf98', '#2b2b2b'),
};

/** The picture that stands for a profile, as the core resolves it (`ProfilePicture::host`). */
const withPhoto = (p: GitProfileView): GitProfileView => ({ ...p, photo: pictureHost(p)?.picture ?? null });

/** The addresses a host gives an account, as the core works them out. */
function commitEmailsOf(
  host: Pick<GitHostView, 'kind' | 'address' | 'username' | 'userId' | 'accountEmail'>,
): string[] {
  const all = host.accountEmail ? [host.accountEmail] : [];
  const server = host.address.split(/[/:]/u)[0] ?? host.address;
  if (host.username && host.userId && host.kind === 'github')
    all.push(`${host.userId}+${host.username}@users.noreply.${server}`);
  if (host.username && host.userId && host.kind === 'gitlab')
    all.push(`${host.userId}-${host.username}@users.noreply.${server}`);
  return all;
}

function host(
  profileId: string,
  kind: HostKind,
  address: string,
  username: string | null,
  over: Partial<GitHostView> = {},
): GitHostView {
  const made: GitHostView = {
    id: `h${++hostIds}`,
    profileId,
    kind,
    address,
    method: 'credentialManager',
    machineSignIn: false,
    username,
    userId: username ? String(4000 + hostIds) : null,
    credentialUser: username,
    commitEmail: null,
    accountEmail: null,
    avatar: null,
    ssh: null,
    api: 'full',
    state: 'connected',
    checkedAt: null,
    position: hostIds,
    name: NAMES[kind],
    commitEmails: [],
    picture: null,
    keysUrl: KEY_PAGES[kind](address),
    ...over,
  };
  return { ...made, commitEmails: over.commitEmails ?? commitEmailsOf(made) };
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
    picture: { kind: 'auto' },
    initials: profileLetters(label),
    hosts: [],
    pending: [],
    usedBy: 0,
    photo: null,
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
    host('personal', 'github', 'github.com', 'sam-reed', { machineSignIn: true, picture: PORTRAITS.samReed }),
    host('personal', 'gitlab', 'gitlab.com', 'samreed', {
      machineSignIn: true,
      api: 'gitOnly',
      picture: PORTRAITS.samreed,
    }),
    host('personal', 'bitbucket', 'bitbucket.org', 'sreed', { api: 'gitOnly' }),
  ];
  const work = profile('work', 'Work', '#2f6fd0', 'Sam Reed', 's.reed@work.example', false, now - 60 * DAY);
  work.hosts = [
    host('work', 'gitlab', 'gitlab.work.example', 's.reed', { method: 'token', name: 'GitLab' }),
    host('work', 'github', 'github.work.example', 'sreed-work'),
  ];
  const oss = profile('oss', 'Open source', '#12877d', 'sreed', 'sreed@oss.example', false, now - 30 * DAY);
  oss.hosts = [host('oss', 'github', 'github.com', 'sreed')];
  return [personal, work, oss].map((p, i) => withPhoto({ ...p, position: i, usedBy: i === 2 ? 0 : 2 }));
}

/** An SSH key of the pretend computer's `.ssh` folder: its fingerprint is its id. */
function sshKey(name: string, fingerprint: string, comment: string): SshKeyView {
  const path = `C:\\Users\\<user>\\.ssh\\${name}`;
  return { id: fingerprint, name, kind: 'Ed25519', fingerprint, comment, path, inAgent: false };
}

const SSH_KEYS: readonly SshKeyView[] = [
  sshKey('id_ed25519', 'SHA256:q3Vb9tYdJ0m1rXo2w8VfE4cTnL6kPzA7sHgUi5yB0Dk', 'sam@home.example'),
  sshKey('id_ed25519_work', 'SHA256:Lm7pW2cZ8kA4eRt1yU9iO3pQs5dF6gH7jK8lZ0xC2vB', 'work laptop'),
];

/** A key to sign with that is not an SSH key of the folder: the GPG key, the user's own setting. */
interface OtherKey {
  readonly id: string;
  readonly format: SigningKeyView['format'];
  readonly label: string;
  readonly detail: string;
  readonly settings: boolean;
  /** The e-mail it is for (a GPG key's). */
  readonly email: string | null;
}

const OTHER_KEYS: readonly OtherKey[] = [
  {
    id: 'AAAA000011112222333344445555666677778888',
    format: 'openpgp',
    label: 'Sam Reed (home) 4444555566667777',
    detail: 'Sam Reed (home), expires 2027-03-01',
    settings: false,
    email: 'sam@home.example',
  },
  {
    id: 'settings',
    format: 'ssh',
    label: 'From your Git settings',
    detail: '~/.ssh/id_ed25519.pub',
    settings: true,
    email: null,
  },
];
/** The hosts whose SSH keys the core pins (monolith-git `ssh.rs`). */
const PUBLISHING = ['github.com', 'gitlab.com', 'bitbucket.org'];

/** The addresses Monolith's own browser sign-in reaches (`monolith_hosts::oauth`). */
const CLOUD: Readonly<Record<HostKind, string>> = {
  github: 'github.com',
  gitlab: 'gitlab.com',
  bitbucket: 'bitbucket.org',
};

/**
 * What a kind signs in with on this pretend computer. `oauth`: the build has Monolith's apps
 * (flag `git-oauth`), so the cloud hosts offer the browser sign-in first.
 */
function methodsOf(kind: HostKind, address: string, oauth: boolean): SignInMethod[] {
  const browser: SignInMethod[] = oauth && address === CLOUD[kind] ? ['browser'] : [];
  switch (kind) {
    case 'github':
      return [...browser, 'credentialManager', 'githubCli', 'sshKey', 'token'];
    case 'gitlab':
      return address === 'gitlab.com'
        ? [...browser, 'credentialManager', 'sshKey', 'token']
        : ['token', 'sshKey'];
    case 'bitbucket':
      return address === 'bitbucket.org'
        ? [...browser, 'credentialManager', 'sshKey', 'token']
        : ['token', 'sshKey'];
  }
}

const TOKEN_PAGES: Readonly<Record<HostKind, (address: string) => string>> = {
  github: (a) => `https://${a}/settings/tokens/new?scopes=repo,workflow&description=Monolith`,
  gitlab: (a) =>
    `https://${a}/-/user_settings/personal_access_tokens?name=Monolith&scopes=read_api,read_user,read_repository,write_repository`,
  bitbucket: (a) =>
    a === 'bitbucket.org'
      ? 'https://id.atlassian.com/manage-profile/security/api-tokens'
      : `https://${a}/plugins/servlet/access-tokens/manage`,
};

const KEY_PAGES: Readonly<Record<HostKind, (address: string) => string>> = {
  github: (a) => `https://${a}/settings/ssh/new`,
  gitlab: (a) => `https://${a}/-/user_settings/ssh_keys`,
  bitbucket: (a) =>
    a === 'bitbucket.org'
      ? 'https://bitbucket.org/account/settings/ssh-keys/'
      : `https://${a}/plugins/servlet/ssh/account/keys`,
};

/** A sign-in the pretend core runs. */
interface MockFlow {
  readonly profileId: string;
  /** Connect: what was asked. */
  readonly request: ConnectRequest | null;
  /** Sign in again: the host and how. */
  readonly host: GitHostView | null;
  readonly again: AgainRequest | null;
  stop: boolean;
  readonly events: (e: SignInEvent) => void;
}

class MockProfiles {
  profiles: GitProfileView[];
  readonly tools: GitToolsView;
  importing: boolean;
  readonly #flags: Set<string>;
  readonly #now: number;
  readonly #listeners = new Set<(change: GitProfilesChanged) => void>();
  #flows = new Map<number, MockFlow>();
  #flowIds = 0;
  #keys = [...SSH_KEYS];

  constructor(world: MockWorld) {
    this.#flags = world.flags;
    this.#now = world.now;
    const on = (flag: string) => world.flags.has(flag);
    hostIds = 0;
    this.profiles = on('git-profiles-empty') || on('git-profiles-import') ? [] : pictured(this.#now);
    this.importing = on('git-profiles-import');
    // The pretend computer has the keys made on it only.
    if (on('git-keys-none')) this.#keys = [];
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
            : h.kind === 'bitbucket'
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
    this.profiles = this.profiles.map((p) => (p.id === id ? (edited = withPhoto(change(p))) : p));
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
        if (patch.color !== undefined && !RING_COLORS.includes(patch.color)) return refused('colorInvalid');
        this.#edit(id, (p) => ({
          ...p,
          ...(patch.label !== undefined ? { label: patch.label, initials: profileLetters(patch.label) } : {}),
          ...(patch.authorName !== undefined ? { authorName: patch.authorName } : {}),
          ...(patch.authorEmail !== undefined ? { authorEmail: patch.authorEmail } : {}),
          ...(patch.color !== undefined ? { color: patch.color } : {}),
          ...(patch.picture !== undefined ? { picture: patch.picture } : {}),
        }));
        return this.#saved(id);
      },
      readPictures: async () => {
        await wait(60);
        return ok(null);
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
        // The sign-ins the profile keeps on its own; the machine's are the user's other tools'.
        const profile = this.profiles.find((p) => p.id === id);
        const signOut =
          profile && !profile.machine
            ? profile.hosts.filter((h) => !h.machineSignIn && h.method !== 'sshKey').map((h) => h.address)
            : [];
        return ok({ repos, signOut });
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
      cloneProfile: async (projectId, url) => {
        await wait(40);
        return ok(this.#cloneProfile(projectId, url));
      },
      listen: async (onchange) => {
        this.#listeners.add(onchange);
        return () => this.#listeners.delete(onchange);
      },
      hosts: this.#hosts(),
    };
  }

  /**
   * As the core's `for_new_repo`: the only profile connected to the address's host, else the one of
   * the project's repositories, else the first.
   */
  #cloneProfile(projectId: string, url: string): string | null {
    const only = (ids: readonly string[]): string | null => (ids.length === 1 ? (ids[0] ?? null) : null);
    const server = (address: string) => address.toLowerCase().split(/[/:]/u)[0] ?? '';
    const to = remoteHost(url);
    const ofHost = to
      ? this.profiles.filter((p) => p.hosts.some((h) => server(h.address) === server(to.address)))
      : [];
    const ofProject = new Set(
      mockProjectRepos(projectId).flatMap((r) => (r.identity?.profileId ? [r.identity.profileId] : [])),
    );
    return (
      only(ofHost.map((p) => p.id)) ??
      only([...ofProject].filter((id) => this.profiles.some((p) => p.id === id))) ??
      this.profiles[0]?.id ??
      null
    );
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
    // The new profile's host the repository pushes to, as the core finds it.
    const pushed = before.remote ? { profileId: null, remote: before.remote } : null;
    const host = pushHostOf(profile, pushed);
    return {
      ...before,
      profileId: profile.id,
      source: 'assigned',
      name: profile.authorName,
      email: commitEmail(profile, pushed),
      signing: profile.signing.on,
      drift: null,
      driftDetail: null,
      remote: before.remote ? { ...before.remote, hostId: host?.id ?? null } : null,
      signIn: null,
    };
  }

  #host(hostId: string): GitHostView | undefined {
    return this.profiles.flatMap((p) => p.hosts).find((h) => h.id === hostId);
  }

  /** The keys a profile can sign with, as the core lists them. */
  #signingKeys(profile: GitProfileView): SigningKeyView[] {
    const email = profile.authorEmail.trim().toLowerCase();
    const all = [
      ...this.#keys.map((k) => ({
        id: k.id,
        format: 'ssh' as const,
        label: k.name,
        detail: sshKeyDetail(k),
        settings: false,
        email: k.comment.toLowerCase(),
      })),
      ...(this.#flags.has('git-keys-none') ? [] : OTHER_KEYS),
    ];
    // The one picked without a question: the user's own setting on the machine's profile, else the
    // one GPG key, then the one SSH key, of the profile's e-mail, else the one SSH key there is.
    const one = <T>(found: T[]): T | undefined => (found.length === 1 ? found[0] : undefined);
    const of = (format: SigningKeyView['format']) => all.filter((k) => !k.settings && k.format === format);
    const obvious =
      (profile.machine ? all.find((k) => k.settings) : undefined) ??
      one(of('openpgp').filter((k) => k.email === email)) ??
      one(of('ssh').filter((k) => k.email === email)) ??
      one(of('ssh'));
    const current = profile.signing.key;
    return all.map((key) => ({
      id: key.id,
      format: key.format,
      label: key.label,
      detail: key.detail,
      settings: key.settings,
      current: current !== null && current.format === key.format && current.value === key.id,
      obvious: key.id === obvious?.id,
    }));
  }

  #hosts(): HostsPort {
    const flags = this.#flags;
    const stopAt = [...flags].find((f) => f.startsWith('git-host-'))?.slice('git-host-'.length) ?? null;
    const run = async (id: number): Promise<void> => {
      const flow = this.#flows.get(id);
      if (!flow) return;
      const say = (event: SignInEvent): void => {
        if (!flow.stop) flow.events(event);
      };
      await wait(250);
      const method = flow.request?.method ?? flow.again?.method ?? flow.host?.method;
      if (stopAt === 'failed') return say({ kind: 'failed', code: 'signInRefused', message: 'refused' });
      if (stopAt === 'changed')
        return say({
          kind: 'failed',
          code: 'hostKeyChanged',
          message: 'REMOTE HOST IDENTIFICATION HAS CHANGED',
        });
      if (stopAt === 'hostkey') {
        // The core knows the keys a few hosts publish themselves, whatever tile reached them.
        const address = flow.request?.address ?? flow.host?.address ?? '';
        return say({
          kind: 'hostKey',
          algorithm: 'ED25519',
          fingerprint: 'SHA256:+DiY3wvvV6TuJJhbpZisF/zLDA0zPMSvHdkr4UvCOqU',
          published: PUBLISHING.includes(address.toLowerCase()),
        });
      }
      if (stopAt === 'account')
        return say({ kind: 'chooseAccount', accounts: ['sam-reed', 'sam-reed-work'] });
      if (stopAt === 'other')
        return say({ kind: 'otherAccount', expected: 'sam-reed', actual: 'sam-reed-old' });
      if (stopAt === 'code' || flow.request?.device || flow.again?.device)
        return say({ kind: 'code', code: 'C0DE-7F3A', url: 'https://github.com/login/device' });
      if (method === 'token' || method === 'sshKey') say({ kind: 'checking' });
      else say({ kind: stopAt === 'window' ? 'window' : 'browser' });
      if (stopAt === 'browser' || stopAt === 'window') return;
      await wait(900);
      return this.#finish(id);
    };
    const start = (flow: MockFlow): Promise<Result<number>> => {
      const id = ++this.#flowIds;
      this.#flows.set(id, flow);
      void run(id);
      return ok(id);
    };
    return {
      options: async (profileId, kind, typed) => {
        await wait(60);
        const profile = this.profiles.find((p) => p.id === profileId);
        if (!profile) return refused('notFound');
        const read = readAddress(typed);
        if (!('kept' in read)) return refused(read.problem);
        const address = read.kept;
        const accounts = kind === 'github' && profile.machine ? ['sam-reed', 'sam-reed-old'] : [];
        const methods = methodsOf(kind, address, this.#flags.has('git-oauth'));
        const options: HostOptions = {
          address,
          methods,
          defaultMethod: methods[0] ?? null,
          accounts,
          tokenUrl: TOKEN_PAGES[kind](address),
          keysUrl: KEY_PAGES[kind](address),
        };
        return ok(options);
      },
      connect: async (profileId, request, onEvent) => {
        await wait(80);
        const profile = this.profiles.find((p) => p.id === profileId);
        if (!profile) return refused('profileGone');
        // The address as the core keeps it.
        const read = readAddress(request.address);
        if (!('kept' in read)) return refused(read.problem);
        const address = read.kept;
        if (profile.hosts.some((h) => h.address.toLowerCase() === address && h.kind === request.kind))
          return refused('hostExists', `${address} is already connected`);
        if (profile.hosts.length >= 20) return refused('tooManyHosts');
        return start({
          profileId,
          request: { ...request, address },
          host: null,
          again: null,
          stop: false,
          events: onEvent,
        });
      },
      again: async (hostId, request, onEvent) => {
        await wait(80);
        const found = this.#host(hostId);
        if (!found) return refused('notFound');
        return start({
          profileId: found.profileId,
          request: null,
          host: found,
          again: request,
          stop: false,
          events: onEvent,
        });
      },
      answer: async (flowId) => {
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
        let key: SshKeyView | null = null;
        if (patch.keyId) {
          key = this.#keys.find((k) => k.id === patch.keyId) ?? null;
          if (!key) return refused('notFound');
        }
        this.#edit(owner.id, (p) => ({
          ...p,
          hosts: p.hosts.map((h) => {
            if (h.id !== hostId) return h;
            const ssh =
              patch.keyId === undefined || patch.keyId === null
                ? h.ssh
                : {
                    user: h.ssh?.user ?? 'git',
                    port: h.ssh?.port ?? null,
                    key: key && key.path ? { path: key.path, fingerprint: key.fingerprint } : null,
                  };
            // Another way, as the core does it: the sign-in before ends, the host is signed out.
            const switched =
              patch.method && patch.method !== h.method
                ? { method: patch.method, state: 'signedOut' as const, checkedAt: null }
                : {};
            return {
              ...h,
              ssh,
              ...switched,
              ...(patch.account ? { username: patch.account, credentialUser: patch.account } : {}),
              // Empty: the profile's own address.
              ...(patch.commitEmail !== undefined && patch.commitEmail !== null
                ? { commitEmail: patch.commitEmail === '' ? null : patch.commitEmail }
                : {}),
            };
          }),
        }));
        return this.#saved(owner.id);
      },
      check: async (hostId) => {
        await wait(flags.has('git-profiles-checking') ? 60_000 : 300);
        const found = this.#host(hostId);
        return found ? ok({ ...found, checkedAt: Date.now() }) : refused('notFound');
      },
      disconnectPlan: async (hostId) => {
        await wait(60);
        const found = this.#host(hostId);
        if (!found) return refused('notFound');
        const plan: HostSignOut =
          found.method === 'sshKey' ? 'keyStays' : found.machineSignIn ? 'forget' : 'signOut';
        return ok(plan);
      },
      disconnect: async (hostId) => {
        await wait(200);
        const owner = this.profiles.find((p) => p.hosts.some((h) => h.id === hostId));
        if (!owner) return refused('notFound');
        // The picture of an account that went is no choice any more.
        this.#edit(owner.id, (p) => ({
          ...p,
          hosts: p.hosts.filter((h) => h.id !== hostId),
          picture: p.picture.kind === 'host' && p.picture.host === hostId ? { kind: 'auto' } : p.picture,
        }));
        return this.#saved(owner.id);
      },
      signingKeys: async (profileId) => {
        await wait(120);
        const profile = this.profiles.find((p) => p.id === profileId);
        return profile ? ok(this.#signingKeys(profile)) : refused('notFound');
      },
      setSigning: async (profileId, on, keyId) => {
        await wait(300);
        const profile = this.profiles.find((p) => p.id === profileId);
        if (!profile) return refused('notFound');
        let chosen: SigningKeyView | undefined;
        if (on) {
          const all = this.#signingKeys(profile);
          chosen =
            keyId !== null
              ? all.find((k) => k.id === keyId)
              : (all.find((k) => k.current) ?? all.find((k) => k.obvious));
          if (!chosen) return refused('keyNeeded', 'choose a key to sign with');
          if (flags.has('git-sign-failed'))
            return refused(
              'signProbeFailed',
              'error: Load key "C:/Users/<user>/.ssh/id_ed25519": incorrect passphrase supplied',
            );
        }
        this.#edit(profileId, (p) => ({
          ...p,
          signing: {
            on,
            key: chosen ? { format: chosen.format, value: chosen.id, label: chosen.label } : p.signing.key,
          },
        }));
        return this.#saved(profileId);
      },
      sshKeys: async () => {
        await wait(100);
        return ok([...this.#keys]);
      },
      createSshKey: async (name, profileId) => {
        await wait(300);
        if (!/^[A-Za-z0-9._-]+$/u.test(name) || name.endsWith('.') || name === 'config')
          return refused('keyNameInvalid');
        if (this.#keys.some((k) => k.name === name)) return refused('keyExists');
        const comment = this.profiles.find((p) => p.id === profileId)?.authorEmail ?? '';
        const made = sshKey(name, `SHA256:Nw4o0Q1fXy2Tb${this.#keys.length}${name}`, comment);
        this.#keys = [...this.#keys, made];
        return ok(made);
      },
      publicKey: async (keyId) => {
        const key = this.#keys.find((k) => k.id === keyId);
        return key
          ? ok(`ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI${key.name} ${key.comment}`.trim())
          : refused('notFound');
      },
    };
  }

  #finish(flowId: number): void {
    const flow = this.#flows.get(flowId);
    this.#flows.delete(flowId);
    if (!flow || flow.stop) return;
    let done: GitHostView;
    if (flow.host) {
      // Signed in again, maybe another way.
      const method = flow.again?.method ?? flow.host.method;
      done = { ...flow.host, method, state: 'connected', checkedAt: Date.now() };
      this.#edit(flow.profileId, (p) => ({ ...p, hosts: p.hosts.map((h) => (h.id === done.id ? done : h)) }));
    } else {
      const request = flow.request as ConnectRequest;
      const name = NAMES[request.kind];
      const key = this.#keys.find((k) => k.id === request.sshKeyId);
      const ssh =
        request.method === 'sshKey'
          ? {
              user: 'git',
              port: null,
              key: key?.path ? { path: key.path, fingerprint: key.fingerprint } : null,
            }
          : null;
      done = host(flow.profileId, request.kind, request.address, request.account ?? 'sam-reed', {
        method: request.method,
        name,
        ssh,
        machineSignIn: request.account !== null && request.account !== undefined,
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
    'git-pick-failed': 'a pick in a repository cannot be written',
    'git-project-slow': 'the repositories of a project are looked for and never found',
    'git-project-failed': 'the repositories of a project cannot be listed',
    'git-project-unreadable': 'git cannot read the second repository of the project',
    'git-sign-failed': 'signing with the chosen key fails',
    'git-keys-none': 'this computer has no SSH or GPG key until one is made',
    'git-oauth':
      'the build has Monolith’s OAuth apps: github.com, gitlab.com and bitbucket.org sign in in the browser',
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
