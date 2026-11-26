// The W4-04 view on the contract of docs/design/redesign/git.md 6.15, until GT-2 replaces that
// view: its shapes (a list with statuses, a log, a commit's details), made from the new reads.

import { i18n } from '$lib/i18n/index.svelte';
import type { RootRefusal } from '$lib/ipc/bindings';
import {
  gitApi,
  gitChannel,
  type ChangeEntry,
  type CommitView,
  type ConflictKind,
  type GitApi,
  type GitEvent,
  type GitResult,
  type GraphChunk,
  type GraphRow,
  type RefsView,
  type RepoDetail,
  type RepoKind,
  type RepoList as Listed,
  type RepoProblem,
  type WorktreeFacts,
} from './api';

/** A changed file with git's two letters (index, work tree), `??` when untracked. */
export interface StatusFile {
  path: string;
  from: string | null;
  code: string;
}

export interface RepoStatus {
  /** Null when HEAD is detached. */
  branch: string | null;
  /** Null before the first commit. */
  head: string | null;
  upstream: string | null;
  ahead: number;
  behind: number;
  files: StatusFile[];
  /** All changed files (`files` stops at 5000). */
  total: number;
  staged: number;
  unstaged: number;
  untracked: number;
  conflicted: number;
}

export interface Repo {
  id: string;
  path: string;
  name: string;
  rel: string;
  kind: RepoKind;
  parent: string | null;
  worktree: WorktreeFacts | null;
  status: RepoStatus | null;
  /** Why its state could not be read. */
  error: string | null;
  errorDetail: string | null;
}

export interface RepoList {
  /** Why nothing of the project folder is listed: the workspace guard refuses it. */
  refused: RootRefusal | null;
  /** The repositories the guard refuses in a folder it allows. */
  refusedRepos: { path: string; rel: string; reason: RootRefusal }[];
  repos: Repo[];
  /** The folder walk stopped early. */
  partial: boolean;
  /** Why nothing can be listed, in words. */
  problem: string | null;
}

export interface Commit {
  id: string;
  parents: string[];
  author: string;
  /** Seconds since 1970. */
  time: number;
  subject: string;
}

export type RefKind = 'branch' | 'remote' | 'tag';

export interface GitRef {
  name: string;
  short: string;
  kind: RefKind;
  commit: string;
  /** The branch checked out in this repository's folder. */
  head: boolean;
  upstream: string | null;
  ahead: number;
  behind: number;
  gone: boolean;
  /** The worktree folder this branch is checked out in. */
  worktree: string | null;
}

export interface GitLog {
  commits: Commit[];
  refs: GitRef[];
  head: string | null;
  branch: string | null;
  more: boolean;
}

export type GitLogScope = 'all' | 'local' | 'head';

export interface CommitDetails {
  id: string;
  parents: string[];
  author: string;
  authorEmail: string;
  authorTime: number;
  committer: string;
  committerEmail: string;
  committerTime: number;
  message: string;
  files: {
    path: string;
    from: string | null;
    status: string;
    added: number | null;
    removed: number | null;
  }[];
  filesTruncated: boolean;
}

/**
 * A read of something that stays open while its view is hidden: the core ends what it reads with
 * the last view that looks, so it is asked once more.
 */
export async function readAgain<T>(
  read: () => Promise<GitResult<T>>,
  gone: () => boolean,
): Promise<GitResult<T>> {
  const r = await read();
  return r.status === 'error' && r.error.code === 'cancelled' && !gone() ? read() : r;
}

/** Repositories read at once. */
const AT_ONCE = 4;
/** The longest the look through a folder is waited for. */
export const LOOK_MS = 60_000;

const CONFLICT: Record<ConflictKind, string> = {
  bothChanged: 'UU',
  bothAdded: 'AA',
  bothDeleted: 'DD',
  deletedByUs: 'DU',
  deletedByThem: 'UD',
  addedByUs: 'AU',
  addedByThem: 'UA',
};

/** The two letters of a file in conflict. */
export const CONFLICT_CODES: ReadonlySet<string> = new Set(Object.values(CONFLICT));

/**
 * A checkout's changes as one entry per file, by path; an untracked file is one of its own (it may
 * be staged as deleted too).
 */
function statusFiles(entries: readonly ChangeEntry[]): StatusFile[] {
  // A map: the names are the repository's, and `__proto__` is a file like any other.
  const files = new Map<
    string,
    { path: string; from: string | null; x: string; y: string; code: string | null }
  >();
  for (const c of entries) {
    const key = `${c.untracked ? '?' : ' '}${c.path}`;
    const f = files.get(key) ?? { path: c.path, from: null, x: '.', y: '.', code: null };
    files.set(key, f);
    if (c.conflict) f.code = CONFLICT[c.conflict];
    else if (c.untracked) f.code = '??';
    else if (c.group === 'staged') {
      f.x = c.letter;
      f.from = c.from ?? f.from;
    } else {
      f.y = c.letter;
      f.from ??= c.from ?? null;
    }
  }
  return [...files.values()].map((f) => ({ path: f.path, from: f.from, code: f.code ?? `${f.x}${f.y}` }));
}

/** Nothing but work inside a submodule: that repository's own row shows it. */
const inSubmodule = ({ submodule: s }: ChangeEntry): boolean => !!s?.dirty && s.from === s.to;

export function statusOf(d: RepoDetail): RepoStatus {
  const entries = d.files.filter((c) => !inSubmodule(c));
  const files = statusFiles(entries);
  const n = (is: (c: ChangeEntry) => boolean) => entries.filter(is).length;
  return {
    branch: d.brief.head.branch,
    head: d.brief.head.oid,
    upstream: d.upstream?.name ?? null,
    ahead: d.brief.ahead,
    behind: d.brief.behind,
    files,
    total: d.truncated ? d.total : files.length,
    staged: n((c) => c.group === 'staged'),
    unstaged: n((c) => c.group === 'unstaged' && !c.untracked),
    untracked: n((c) => c.untracked),
    conflicted: n((c) => c.group === 'conflict'),
  };
}

/** Why a folder's or a repository's state cannot be read, in words. */
function problemText(
  p:
    Exclude<RepoProblem, { kind: 'refused' }> | { kind: 'gitMissing' } | { kind: 'gitTooOld'; found: string },
): string {
  switch (p.kind) {
    case 'notTrusted':
      return i18n.t('git.problem.notTrusted', { path: p.path });
    case 'missing':
      return i18n.t('git.problem.missing');
    case 'bare':
      return i18n.t('git.problem.bare');
    case 'broken':
      return i18n.t('git.problem.broken', { detail: p.detail });
    case 'gitMissing':
      return i18n.t('git.problem.gitMissing');
    case 'gitTooOld':
      return i18n.t('git.problem.gitTooOld', { found: p.found });
  }
}

/** `run` of each item, a few at a time, in their order. */
async function inTurns<T, R>(items: readonly T[], run: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const at = next++;
      out[at] = await run(items[at] as T);
    }
  };
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, items.length) }, worker));
  return out;
}

/** The list as the view shows it: each repository with its status. */
export async function listOf(api: GitApi, list: Listed): Promise<RepoList> {
  const out: RepoList = { refused: null, refusedRepos: [], repos: [], partial: list.partial, problem: null };
  const f = list.folder;
  if (f.state === 'refused') out.refused = f.reason;
  else if (f.state === 'missing') out.refused = 'unavailable';
  // A folder's own repository that cannot be opened is in the list with its reason.
  else if (list.repos.length === 0) {
    if (f.state === 'gitMissing') out.problem = problemText({ kind: 'gitMissing' });
    else if (f.state === 'gitTooOld') out.problem = problemText({ kind: 'gitTooOld', found: f.found });
    else if (f.state === 'bare') out.problem = problemText({ kind: 'bare' });
    else if (f.state === 'notTrusted') out.problem = problemText({ kind: 'notTrusted', path: f.path });
    else if (f.state === 'broken')
      out.problem = problemText({ kind: 'broken', code: f.code, detail: f.detail });
  }
  const repos = await inTurns(list.repos, async (r): Promise<Repo | null> => {
    const base = {
      id: r.id,
      path: r.path,
      name: r.name,
      rel: r.rel,
      kind: r.kind,
      parent: r.parent,
      worktree: r.worktree,
      status: null,
      error: null,
      errorDetail: null,
    };
    const p = r.problem;
    if (p?.kind === 'refused') {
      out.refusedRepos.push({ path: r.path, rel: r.rel, reason: p.reason });
      return null;
    }
    if (p) return { ...base, error: p.kind, errorDetail: problemText(p) };
    const read = await api.gitRepo(r.id, 'files');
    return read.status === 'ok'
      ? { ...base, status: statusOf(read.data) }
      : { ...base, error: read.error.code ?? 'gitFailed', errorDetail: read.error.message };
  });
  out.repos = repos.filter((r): r is Repo => r !== null);
  return out;
}

/** Looks through a project's folder and reads each repository's status. */
export async function listRepos(
  api: GitApi,
  projectId: string,
  channel: () => ReturnType<typeof gitChannel<GitEvent>> = gitChannel,
): Promise<GitResult<RepoList>> {
  const heard = channel();
  let took: (list: Listed) => void = () => {};
  const looked = new Promise<Listed>((resolve) => (took = resolve));
  heard.onmessage = (e) => {
    if (e.kind === 'repos' && !e.list.scanning) took(e.list as Listed);
  };
  // The look goes on behind the first answer; its result comes as an event.
  const watch = await api.gitWatch(projectId, heard);
  if (watch.status !== 'ok') return watch;
  try {
    const first = await api.gitRepos(projectId, true);
    if (first.status !== 'ok') return first;
    let list: Listed = first.data;
    if (list.scanning) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<Listed>((resolve) => (timer = setTimeout(resolve, LOOK_MS, list)));
      list = await Promise.race([looked, late]);
      clearTimeout(timer);
    }
    return { status: 'ok', data: await listOf(api, list) };
  } finally {
    void api.gitUnwatch(watch.data);
  }
}

/** The refs as one list: local branches, remote branches, tags. */
export function refList(refs: RefsView): GitRef[] {
  const plain = { head: false, upstream: null, ahead: 0, behind: 0, gone: false, worktree: null };
  const head = refs.worktrees.find((w) => w.shown)?.path ?? null;
  return [
    ...refs.locals.map((b): GitRef => ({
      name: `refs/heads/${b.name}`,
      short: b.name,
      kind: 'branch',
      commit: b.oid,
      head: b.current,
      upstream: b.upstream,
      ahead: b.ahead ?? 0,
      behind: b.behind ?? 0,
      gone: b.gone,
      worktree: b.current ? head : b.worktree,
    })),
    ...refs.remotes.flatMap((g) =>
      g.branches.map((b): GitRef => ({
        ...plain,
        name: b.full,
        short: `${g.name}/${b.name}`,
        kind: 'remote',
        commit: b.oid,
      })),
    ),
    ...refs.tags.map((t): GitRef => ({
      ...plain,
      name: `refs/tags/${t.name}`,
      short: t.name,
      kind: 'tag',
      commit: t.oid,
    })),
  ];
}

/** The commits a scope starts from. */
export function tipsOf(refs: RefsView, scope: GitLogScope): string[] {
  const kinds = {
    all: ['head', 'local', 'worktree', 'remote', 'tag'],
    local: ['head', 'local', 'worktree'],
    head: ['head'],
  }[scope];
  return [...new Set(refs.tips.filter((t) => kinds.includes(t.kind)).map((t) => t.oid))];
}

/** A checkout's history: up to `max` commits from the scope's refs. */
export async function readLog(
  repo: string,
  scope: GitLogScope,
  max: number,
  api: GitApi = gitApi,
  channel: () => ReturnType<typeof gitChannel<GraphChunk>> = gitChannel,
): Promise<GitResult<GitLog>> {
  const refs = await api.gitRefs(repo);
  if (refs.status !== 'ok') return refs;
  const rows: GraphRow[] = [];
  const authors: string[] = [];
  let check: () => void = () => {};
  const chunks = channel();
  chunks.onmessage = (chunk) => {
    authors.push(...chunk.authors.map((a) => a.name));
    rows.push(...chunk.rows);
    check();
  };
  const end = await api.gitGraph(repo, tipsOf(refs.data, scope), 0, max, chunks);
  if (end.status !== 'ok') return end;
  // The last chunks may still be on their way.
  const { total, more } = end.data;
  if (rows.length < total)
    await new Promise<void>((resolve) => {
      check = () => {
        if (rows.length >= total) resolve();
      };
    });
  const head = refs.data.tips.find((t) => t.kind === 'head');
  return {
    status: 'ok',
    data: {
      commits: rows.map((r) => ({
        id: r.id,
        parents: r.parents,
        author: authors[r.author] ?? '',
        time: Math.floor(r.at / 1000),
        subject: r.subject,
      })),
      refs: refList(refs.data),
      head: head?.oid ?? null,
      branch: refs.data.locals.find((b) => b.current)?.name ?? null,
      more,
    },
  };
}

export function detailsOf(c: CommitView): CommitDetails {
  const committer = c.committer ?? c.author;
  return {
    id: c.id,
    parents: c.parents.map((p) => p.id),
    author: c.author.name,
    authorEmail: c.author.email,
    authorTime: Math.floor(c.at / 1000),
    committer: committer.name,
    committerEmail: committer.email,
    committerTime: Math.floor(c.committedAt / 1000),
    message: c.body ? `${c.subject}\n\n${c.body}` : c.subject,
    files: c.files.map((f) => ({
      path: f.path,
      from: f.from,
      status: f.letter,
      added: f.added,
      removed: f.removed,
    })),
    filesTruncated: c.filesTruncated,
  };
}
