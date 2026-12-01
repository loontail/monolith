// A stand-in for the core's git: every command of the contract
// with a small, valid answer, for `useGitApi` in tests and dev mocks. One repository, `r1`, on
// `main` with one commit and no changes. An operation and a clone are done and change nothing; what
// else they do is the caller's to say.

import type {
  ChangeEntry,
  CommitView,
  ConflictView,
  FileDiff,
  GitApi,
  GitError,
  OpResult,
  RefsView,
  RepoBrief,
  RepoDetail,
  RepoIdentity,
  RepoList,
  RepoView,
} from './api';

export const REPO_ID = '0123456789abcdef';
export const OID = 'a'.repeat(40);

/** A command's answer. */
export const ok = <T>(data: T) => Promise.resolve({ status: 'ok' as const, data });

/** A command's refusal. */
export const refused = (code: string, message = code) =>
  Promise.resolve({ status: 'error' as const, error: { kind: 'refused', code, message } satisfies GitError });

export const repoBrief = (over: Partial<RepoBrief> = {}): RepoBrief => ({
  head: { kind: 'branch', branch: 'main', oid: OID, label: 'main' },
  ahead: 0,
  behind: 0,
  changed: false,
  conflicts: false,
  upstream: false,
  remotes: false,
  ...over,
});

export const repoIdentity = (over: Partial<RepoIdentity> = {}): RepoIdentity => ({
  profileId: null,
  source: 'own',
  name: 'Pe',
  email: 'pe@example.invalid',
  signing: false,
  drift: null,
  driftDetail: null,
  remote: null,
  signIn: null,
  ...over,
});

export const repoView = (over: Partial<RepoView> = {}): RepoView => ({
  id: REPO_ID,
  key: 'c:\\src\\atlas\\.git',
  name: 'atlas',
  rel: '',
  path: 'C:\\src\\atlas',
  kind: 'root',
  parent: null,
  worktree: null,
  identity: repoIdentity(),
  brief: null,
  problem: null,
  ...over,
});

export const repoList = (over: Partial<RepoList> = {}): RepoList => ({
  folder: { state: 'ok' },
  repos: [repoView()],
  scanning: false,
  partial: false,
  ...over,
});

export const change = (path: string, over: Partial<ChangeEntry> = {}): ChangeEntry => ({
  path,
  from: null,
  group: 'unstaged',
  letter: 'M',
  untracked: false,
  folder: false,
  added: 1,
  removed: 1,
  binary: false,
  submodule: null,
  conflict: null,
  ...over,
});

export const repoDetail = (over: Partial<RepoDetail> = {}): RepoDetail => {
  const files = over.files ?? [];
  return {
    brief: repoBrief({ changed: files.length > 0 }),
    upstream: null,
    push: null,
    remotes: [],
    total: files.length,
    truncated: false,
    keptOut: [],
    op: null,
    stashes: 0,
    identity: repoIdentity(),
    undo: null,
    undoOff: 'nothing',
    redo: null,
    redoOff: 'nothing',
    pushedHead: false,
    headMessage: 'init',
    pendingMessage: null,
    submodulesBehind: [],
    fetchedAt: null,
    marked: [],
    sides: null,
    ...over,
    files,
  };
};

export const refsView = (over: Partial<RefsView> = {}): RefsView => ({
  locals: [
    {
      name: 'main',
      oid: OID,
      current: true,
      upstream: null,
      ahead: null,
      behind: null,
      gone: false,
      worktree: null,
    },
  ],
  remotes: [],
  tags: [],
  tagsMore: false,
  worktrees: [],
  stashes: [],
  defaultBranch: 'main',
  tips: [{ oid: OID, kind: 'head', name: 'main', full: 'refs/heads/main' }],
  ...over,
});

export const commitView = (over: Partial<CommitView> = {}): CommitView => ({
  id: OID,
  parents: [],
  subject: 'init',
  body: '',
  author: { name: 'Pe', email: 'pe@example.invalid' },
  coAuthors: [],
  at: 0,
  committer: null,
  committedAt: 0,
  files: [],
  filesTruncated: false,
  broughtIn: null,
  inHead: true,
  pushed: false,
  refs: ['refs/heads/main'],
  ...over,
});

export const fileDiff = (over: Partial<FileDiff> = {}): FileDiff => ({
  path: 'README.md',
  from: null,
  what: 'empty',
  rev: 'r',
  hunks: [],
  truncated: false,
  oldMode: null,
  newMode: null,
  oldSize: null,
  newSize: null,
  submodule: null,
  image: false,
  ...over,
});

export const conflictView = (over: Partial<ConflictView> = {}): ConflictView => ({
  path: 'README.md',
  kind: 'bothChanged',
  current: { label: 'main', exists: true, binary: false, size: 1 },
  incoming: { label: 'side', exists: true, binary: false, size: 1 },
  base: null,
  merge: null,
  tooLarge: false,
  version: null,
  encoding: null,
  markers: false,
  ...over,
});

/** Every command; `over` replaces what the caller is about. */
export function fakeGitApi(over: Partial<GitApi> = {}): GitApi {
  let watches = 0;
  return {
    gitRepos: () => ok(repoList()),
    gitRepo: () => ok(repoDetail()),
    gitRefs: () => ok(refsView()),
    gitGraph: (_repo, tips, skip, _limit, onChunk) => {
      const rows = skip === 0 && tips.includes(OID);
      if (rows)
        onChunk.onmessage({
          authors: [{ name: 'Pe', email: 'pe@example.invalid' }],
          rows: [{ id: OID, parents: [], author: 0, at: 0, subject: 'init' }],
        });
      return ok({ total: rows ? 1 : 0, more: false, ordered: true });
    },
    gitFilter: () => ok({ matched: 0, total: 0, more: false, authors: [], days: [], barDays: 1 }),
    gitSearchChanges: () => ok({ done: 0, total: 0, found: 0, more: false, stopped: false }),
    gitSearchStop: () => ok(null),
    gitCommitView: (_repo, id) => (id === OID ? ok(commitView()) : refused('gone')),
    gitRangeView: (_repo, oldest, newest) =>
      oldest === OID && newest === OID
        ? ok({ oldest, newest, files: [], filesTruncated: false })
        : refused('gone'),
    gitDiff: (_repo, source) => ok(fileDiff({ path: source.path })),
    gitBlob: () => refused('gone'),
    gitBlame: () => refused('notTracked'),
    gitFileHistory: () => ok({ rows: [], more: false }),
    gitInHead: () => ok(true),
    gitConflict: () => refused('gone'),
    gitLocate: (_root, path) => ok({ kind: 'found', repo: REPO_ID, path }),
    gitPrs: () => ok({ state: { kind: 'none' }, label: 'pullRequests', hostId: null, items: [] }),
    gitRemoteHosts: () => ok({ profileId: null, profile: null, hosts: [] }),
    gitRemoteRepos: (_repo, hostId) => ok({ hostId, owners: [], repos: [], truncated: false, picture: null }),
    gitRemoteSearch: (_repo, hostId) =>
      ok({ hostId, owners: [], repos: [], truncated: false, picture: null }),
    gitRemoteParent: () => ok(null),
    gitProfileHosts: (profile) => ok({ profileId: profile, profile: null, hosts: [] }),
    gitProfileRepos: (_profile, hostId) =>
      ok({ hostId, owners: [], repos: [], truncated: false, picture: null }),
    gitProfileSearch: (_profile, hostId) =>
      ok({ hostId, owners: [], repos: [], truncated: false, picture: null }),
    gitCheckAccess: () => ok({ kind: 'reachable' as const, branches: 1, head: 'main' }),
    gitAvatars: (_repo, asks) => ok(asks.map((a) => ({ email: a.email, image: null }))),
    gitOp: () => ok<OpResult>({ kind: 'done', detail: repoDetail(), refsMoved: false, note: null }),
    gitOpCancel: () => ok(null),
    gitOutput: () => refused('gone'),
    gitPromptAnswer: () => ok(null),
    gitFirstBranch: () => ok({ name: 'main', configured: false }),
    gitInit: () => ok(repoList()),
    gitClone: () => ok<OpResult>({ kind: 'done', detail: repoDetail(), refsMoved: true, note: null }),
    gitTrustFolder: () => ok(repoList()),
    gitUntrustFolder: () => ok(repoList()),
    gitTrustedFolders: () => ok([]),
    gitWatch: () => ok(++watches),
    gitUnwatch: () => ok(null),
    gitWorktreeCheck: (_repo, path) =>
      ok({
        path,
        branch: null,
        worktree: null,
        checks: [],
        canRemove: true,
        needsConfirm: [],
        cliWorktrees: [],
      }),
    ...over,
  };
}
