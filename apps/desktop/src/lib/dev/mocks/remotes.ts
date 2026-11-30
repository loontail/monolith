// DEV ONLY. Add a remote in the dev mocks: the Git profile Personal with five integrations, as the
// core answers for them (`git_remote_hosts`, `git_remote_repos`, `git_remote_search`,
// `git_remote_parent`, `git_check_access`): GitHub sreed (sreed, atlas-dev, loontail-labs), a second
// GitHub sam-work on a server of its own (sam-work, orbit-works), GitLab sam.reed (sam.reed, the
// group atlas-dev/platform), a GitLab of loontail's own whose sign-in has expired, and Bitbucket
// sreed (the workspaces sreed and loontail). atlas has origin = sreed/atlas, a fork of
// atlas-dev/atlas. Names, addresses and pictures are made up.
//
// Clone a repository asks the same of a profile by its id (`git_profile_*`): Personal has these,
// Open source the GitHub sreed alone, Work none.
//
// `git-remotes:none`: the profile has no integration; `git-remotes:failed`: GitLab's list fails;
// `git-remotes:cut`: GitHub sreed has more than were listed; `git-remotes:slow`: the lists take a
// while. `git-error:cannotCreate` and `git-error:repoExists` are what the host says of Create and add.

import type {
  AccessCheck,
  ForkParent,
  GitApi,
  HostedRepoView,
  HostRepos,
  RemoteHosts,
  RemoteHostView,
} from '$lib/git/api';
import { ok, refused } from '$lib/git/fake';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** A drawn picture of an account, as the core hands it out (a `data:` address). */
const picture = (ground: string, hair: string) =>
  `data:image/svg+xml;base64,${btoa(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="${ground}"/>` +
      `<path d="M8 64c2-15 12-22 24-22s22 7 24 22z" fill="#e3e9ee"/><circle cx="32" cy="27" r="12" fill="#e9bf98"/>` +
      `<path d="M19 26c0-10 6-15 13-15s13 5 13 14c-4-4-8-5-13-5s-9 2-13 6z" fill="${hair}"/></svg>`,
  )}`;

const SREED = picture('#3d6b8f', '#4a2f1e');
const SAM_REED = picture('#8a5a3c', '#4a2f1e');
const WORK = `data:image/svg+xml;base64,${btoa(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="#108178"/>' +
    '<g fill="#9fe3d6"><rect x="12" y="12" width="12" height="12"/><rect x="40" y="12" width="12" height="12"/>' +
    '<rect x="26" y="20" width="12" height="12"/><rect x="12" y="34" width="12" height="12"/>' +
    '<rect x="40" y="34" width="12" height="12"/></g></svg>',
)}`;

const host = (
  over: Partial<RemoteHostView> & Pick<RemoteHostView, 'hostId' | 'kind' | 'name' | 'address' | 'login'>,
) =>
  ({
    access: 'ready',
    canCreate: true,
    visibilities: ['private', 'public'],
    ssh: false,
    picture: null,
    ...over,
  }) satisfies RemoteHostView;

export const PERSONAL_HOSTS: readonly RemoteHostView[] = [
  host({
    hostId: 'h-personal-github',
    kind: 'github',
    name: 'GitHub',
    address: 'github.com',
    login: 'sreed',
    visibilities: ['private', 'public', 'internal'],
  }),
  host({
    hostId: 'h-work-github',
    kind: 'github',
    name: 'GitHub',
    address: 'code.orbit.example',
    login: 'sam-work',
    visibilities: ['private', 'public', 'internal'],
    picture: WORK,
  }),
  host({
    hostId: 'h-personal-gitlab',
    kind: 'gitlab',
    name: 'GitLab',
    address: 'gitlab.com',
    login: 'sam.reed',
    visibilities: ['private', 'internal', 'public'],
  }),
  host({
    hostId: 'h-loontail-gitlab',
    kind: 'gitlab',
    name: 'GitLab',
    address: 'gitlab.loontail.dev',
    login: 'sam',
    access: 'signedOut',
    canCreate: false,
    visibilities: ['private', 'internal', 'public'],
  }),
  host({
    hostId: 'h-personal-bitbucket',
    kind: 'bitbucket',
    name: 'Bitbucket',
    address: 'bitbucket.org',
    login: 'sreed',
  }),
];

/** A repository as the core lists it, `ago` ms before `now`. */
function repo(
  at: string,
  full: string,
  ago: number,
  now: number,
  over: Partial<HostedRepoView> = {},
): HostedRepoView {
  const cut = full.lastIndexOf('/');
  const [owner, name] = [full.slice(0, cut), full.slice(cut + 1)];
  return {
    owner,
    name,
    description: '',
    visibility: 'private',
    fork: false,
    parent: null,
    https: `https://${at}/${full}.git`,
    ssh: `git@${at}:${full}.git`,
    pushed: now - ago,
    push: true,
    ...over,
  };
}

/** Repositories of an owner that make the counts of a busy account. */
const filler = (at: string, owner: string, names: readonly string[], now: number, from: number) =>
  names.map((name, i) =>
    repo(at, `${owner}/${name}`, (from + i * 3) * DAY, now, {
      visibility: i % 3 === 0 ? 'public' : 'private',
    }),
  );

/** The parent of atlas's origin. */
const parentOf = (now: number) =>
  repo('github.com', 'atlas-dev/atlas', 5 * HOUR, now, {
    visibility: 'public',
    description: 'Desktop cockpit for agent sessions',
    push: false,
  });

function lists(now: number, cut: boolean): Readonly<Record<string, HostRepos>> {
  const gh = 'github.com';
  const github = [
    repo(gh, 'sreed/atlas', 2 * HOUR, now, { fork: true, parent: 'atlas-dev/atlas' }),
    repo(gh, 'atlas-dev/atlas-docs', 3 * DAY, now, {
      visibility: 'public',
      description: 'Docs site for atlas',
    }),
    parentOf(now),
    ...filler(
      gh,
      'sreed',
      ['dotfiles', 'notes', 'keyboard-layouts', 'advent-2025', 'scratch', 'blog'],
      now,
      6,
    ),
    ...filler(gh, 'atlas-dev', ['runtime-tests', 'brand', 'release-tools'], now, 2),
    ...filler(gh, 'loontail-labs', ['launcher', 'billing-sdk', 'design-tokens', 'status-page'], now, 4),
  ];
  const work = 'code.orbit.example';
  return {
    'h-personal-github': {
      hostId: 'h-personal-github',
      owners: ['sreed', 'atlas-dev', 'loontail-labs'],
      repos: github,
      truncated: cut,
      picture: SREED,
    },
    'h-work-github': {
      hostId: 'h-work-github',
      owners: ['sam-work', 'orbit-works'],
      repos: [
        repo(work, 'orbit-works/atlas-mirror', 14 * DAY, now),
        repo(work, 'orbit-works/billing-api', 9 * DAY, now, { description: 'Invoices and the ledger' }),
        repo(work, 'sam-work/onboarding', 40 * DAY, now),
      ],
      truncated: false,
      picture: WORK,
    },
    'h-personal-gitlab': {
      hostId: 'h-personal-gitlab',
      owners: ['sam.reed', 'atlas-dev/platform'],
      repos: [
        repo('gitlab.com', 'atlas-dev/platform/atlas-runtime', 4 * DAY, now, { visibility: 'internal' }),
        repo('gitlab.com', 'sam.reed/atlas', 31 * DAY, now),
      ],
      truncated: false,
      picture: SAM_REED,
    },
    // Bitbucket names no owners: they are the workspaces of what it lists.
    'h-personal-bitbucket': {
      hostId: 'h-personal-bitbucket',
      owners: ['sreed', 'loontail'],
      repos: [
        repo('bitbucket.org', 'sreed/atlas-archive', 240 * DAY, now, { push: null }),
        repo('bitbucket.org', 'loontail/launcher-assets', 60 * DAY, now, { push: null }),
      ],
      truncated: false,
      picture: SREED,
    },
  };
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The answers of Add a remote's commands, by `git-remotes:<state>`; `forked`: the repository has a
 * remote, the fork sreed/atlas.
 */
export function remoteApi(
  state: () => string,
  now: number,
  forked: (repo: string) => boolean,
): Pick<
  GitApi,
  | 'gitRemoteHosts'
  | 'gitRemoteRepos'
  | 'gitRemoteSearch'
  | 'gitRemoteParent'
  | 'gitProfileHosts'
  | 'gitProfileRepos'
  | 'gitProfileSearch'
  | 'gitCheckAccess'
> {
  const pause = () => wait(state() === 'slow' ? 60_000 : 80);
  const PROFILES: Readonly<Record<string, readonly RemoteHostView[]>> = {
    personal: PERSONAL_HOSTS,
    oss: PERSONAL_HOSTS.slice(0, 1),
  };
  const LABELS: Readonly<Record<string, string>> = { personal: 'Personal', oss: 'Open source', work: 'Work' };
  const listOf = async (hostId: string) => {
    await pause();
    if (state() === 'failed' && hostId === 'h-personal-gitlab')
      return refused('hostUnreachable', 'gitlab.com could not be reached');
    const found = lists(now, state() === 'cut')[hostId];
    return found ? ok(found) : refused('authNeeded', 'sign in to the host');
  };
  const searchOf = async (hostId: string, text: string) => {
    await wait(120);
    const all = lists(now, false)[hostId];
    if (!all) return refused('authNeeded', 'sign in to the host');
    const extra = repo('github.com', `loontail-labs/${text.trim().toLowerCase()}-legacy`, 400 * DAY, now);
    return ok<HostRepos>({ ...all, repos: [extra], truncated: false });
  };
  return {
    gitRemoteHosts: async () => {
      await wait(30);
      const none = state() === 'none';
      return ok<RemoteHosts>({
        profileId: 'personal',
        profile: 'Personal',
        hosts: none ? [] : [...PERSONAL_HOSTS],
      });
    },
    gitRemoteRepos: (_repo, hostId) => listOf(hostId),
    gitRemoteSearch: (_repo, hostId, text) => searchOf(hostId, text),
    gitProfileHosts: async (profile) => {
      await wait(30);
      const hosts = state() === 'none' ? [] : (PROFILES[profile] ?? []);
      return ok<RemoteHosts>({ profileId: profile, profile: LABELS[profile] ?? profile, hosts: [...hosts] });
    },
    gitProfileRepos: (_profile, hostId) => listOf(hostId),
    gitProfileSearch: (_profile, hostId, text) => searchOf(hostId, text),
    gitRemoteParent: async (id) => {
      await wait(50);
      return ok<ForkParent | null>(
        state() === 'none' || !forked(id)
          ? null
          : { hostId: 'h-personal-github', remote: 'origin', fork: 'sreed/atlas', repo: parentOf(now) },
      );
    },
    gitCheckAccess: async (_repo, address, channel) => {
      channel.onmessage({ kind: 'started', id: 9001, cancellable: true });
      await wait(300);
      const check: AccessCheck = address.includes('example.org')
        ? {
            kind: 'failed',
            failure: {
              code: 'sshDenied',
              subject: 'git.example.org',
              files: [],
              line: 'git@git.example.org: Permission denied (publickey).',
              output: false,
              op: 9001,
            },
          }
        : { kind: 'reachable', branches: 4, head: 'main' };
      return ok(check);
    },
  };
}
