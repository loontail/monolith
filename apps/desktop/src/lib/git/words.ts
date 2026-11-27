// What the core's codes are in words (docs/design/redesign/git.md 2.9, 2.12, 5.1): failures with their
// one action, what runs, what Undo takes back, what a tool will do and why it cannot.

import type { FileStatus } from '$lib/components/ui';
import { i18n, type MessageKey, type Params } from '$lib/i18n/index.svelte';
import type {
  ConflictKind,
  GitFailure,
  GitOp,
  HostKind,
  InProgress,
  PrItemState,
  RemoteView,
  RepoIdentity,
  RootRefusal,
  UndoOff,
  UndoView,
} from './api';
import type { RepoState } from './repo.svelte';

const t = (key: MessageKey, params?: Params): string => i18n.t(key, params);

// ---- Failures ----

/** What the one button of a failure does. */
export type FailureAction =
  | 'signIn'
  | 'connect'
  | 'output'
  | 'editAddress'
  | 'retry'
  | 'pull'
  | 'fetch'
  | 'removeLock'
  | 'choose'
  | 'openWorktree'
  | 'skip'
  | 'showConflicts'
  | 'longPaths'
  | 'installLfs'
  | 'download'
  | 'trust'
  | 'refresh'
  | 'none';

interface FailureWords {
  readonly text: MessageKey;
  readonly action: FailureAction;
}

/** The core's failure codes (`crates/monolith-git/src/errors.rs`). */
export const FAILURES = {
  authNeeded: { text: 'git.fail.authNeeded', action: 'signIn' },
  authDenied: { text: 'git.fail.authDenied', action: 'signIn' },
  hostNotConnected: { text: 'git.fail.hostNotConnected', action: 'signIn' },
  sshDenied: { text: 'git.fail.sshDenied', action: 'signIn' },
  hostKeyUnknown: { text: 'git.fail.hostKeyUnknown', action: 'connect' },
  hostKeyChanged: { text: 'git.fail.hostKeyChanged', action: 'output' },
  repoNotFound: { text: 'git.fail.repoNotFound', action: 'editAddress' },
  hostUnreachable: { text: 'git.fail.hostUnreachable', action: 'retry' },
  tlsFailed: { text: 'git.fail.tlsFailed', action: 'retry' },
  behind: { text: 'git.fail.behind', action: 'pull' },
  refusedByRemote: { text: 'git.fail.refusedByRemote', action: 'output' },
  staleLease: { text: 'git.fail.staleLease', action: 'fetch' },
  indexLocked: { text: 'git.fail.indexLocked', action: 'retry' },
  lockLeft: { text: 'git.fail.lockLeft', action: 'removeLock' },
  configLocked: { text: 'git.fail.configLocked', action: 'retry' },
  noIdentity: { text: 'git.fail.noIdentity', action: 'choose' },
  signFailed: { text: 'git.fail.signFailed', action: 'output' },
  hookFailed: { text: 'git.fail.hookFailed', action: 'output' },
  checkedOutElsewhere: { text: 'git.fail.checkedOutElsewhere', action: 'openWorktree' },
  emptyPick: { text: 'git.fail.emptyPick', action: 'skip' },
  unrelated: { text: 'git.fail.unrelated', action: 'output' },
  conflictsLeft: { text: 'git.fail.conflictsLeft', action: 'showConflicts' },
  longPath: { text: 'git.fail.longPath', action: 'longPaths' },
  badPath: { text: 'git.fail.badPath', action: 'output' },
  lfsMissing: { text: 'git.fail.lfsMissing', action: 'installLfs' },
  notDownloaded: { text: 'git.fail.notDownloaded', action: 'download' },
  diskFull: { text: 'git.fail.diskFull', action: 'retry' },
  readOnly: { text: 'git.fail.readOnly', action: 'retry' },
  damaged: { text: 'git.fail.damaged', action: 'output' },
  notTrusted: { text: 'git.fail.notTrusted', action: 'trust' },
  timeout: { text: 'git.fail.timeout', action: 'retry' },
  tooMuchOutput: { text: 'git.fail.tooMuchOutput', action: 'retry' },
  gone: { text: 'git.fail.gone', action: 'refresh' },
  protected: { text: 'git.fail.protected', action: 'none' },
  failed: { text: 'git.fail.failed', action: 'output' },
} as const satisfies Record<string, FailureWords>;

export type FailureCode = keyof typeof FAILURES;

/** A code this build does not know is said in git's own line. */
export function failureCode(code: string): FailureCode {
  if (Object.hasOwn(FAILURES, code)) return code as FailureCode;
  // The refusals of a command, where they mean the same.
  if (code === 'gitBusy') return 'indexLocked';
  if (code === 'gitTimeout') return 'timeout';
  return 'failed';
}

/** The button of a failure: what it does, and the words on it. */
export const ACTION_WORDS: Readonly<Record<Exclude<FailureAction, 'none'>, MessageKey>> = {
  signIn: 'git.do.signIn',
  connect: 'git.do.connect',
  output: 'git.strip.output',
  editAddress: 'git.do.editAddress',
  retry: 'git.tryAgain',
  pull: 'git.do.pull',
  fetch: 'git.do.fetch',
  removeLock: 'git.do.removeLock',
  choose: 'git.do.choose',
  openWorktree: 'git.do.open',
  skip: 'git.do.skip',
  showConflicts: 'git.do.show',
  longPaths: 'git.do.longPaths',
  installLfs: 'git.do.install',
  download: 'git.do.download',
  trust: 'git.do.trust',
  refresh: 'git.do.refresh',
};

/** The last part of a path, whatever its separators. */
const last = (path: string): string => path.split(/[\\/]/u).filter(Boolean).at(-1) ?? path;

/** The branch an operation is about, where it names one. */
function branchOf(op: GitOp | null): string | null {
  if (op?.op === 'switch') return 'name' in op.to ? op.to.name : null;
  if (op?.op === 'branchCreate' || op?.op === 'branchDelete' || op?.op === 'branchForward') return op.name;
  return null;
}

/** Refusals of the core's own (6.15) that a line operation meets, in words of their own. */
const REFUSALS: Readonly<Record<string, MessageKey>> = {
  stale: 'git.fail.stale',
  filtered: 'git.fail.filtered',
};

/** The Git profiles a failure may name: by their label. */
export type NamedProfile = { readonly id: string; readonly label: string };

/**
 * A failure in one sentence, with what the checkout knows of it. `{profile}` is the Git profile the
 * checkout commits and signs in as, by its label (one of `profiles`); only a checkout that commits as
 * Git says, without a profile, is named by its name.
 */
export function failureText(
  failure: GitFailure,
  op: GitOp | null,
  repo: Pick<RepoState, 'detail' | 'view'> | null,
  profiles: readonly NamedProfile[] = [],
): string {
  const own = REFUSALS[failure.code];
  if (own) return t(own);
  const code = failureCode(failure.code);
  const { subject, files, line } = failure;
  const detail = repo?.detail ?? null;
  // What is not known has words of its own, in lower case: a sentence that starts with one gets its
  // capital at the end.
  const used = new Set<string>();
  const standIn = (key: MessageKey): string => {
    const word = t(key);
    used.add(word);
    return word;
  };
  const branch = branchOf(op) ?? detail?.brief.head.branch ?? standIn('git.fail.theBranch');
  const merged = op?.op === 'merge' ? op.name : op?.op === 'rebase' ? op.onto : null;
  if (code === 'failed')
    return line.trim() === '' ? t('git.fail.failed.silent') : t('git.fail.failed', { line });
  if (code === 'hookFailed' && !subject) return t('git.fail.hookFailed.unnamed');
  const remote = detail?.remotes.find((r) => r.name === (detail.push?.remote ?? detail.upstream?.remote));
  // A rebase can neither leave a changed file with an AI sign-in where it is nor put it in a stash.
  const rebases = op?.op === 'pull' || op?.op === 'rebase';
  const key = code === 'protected' && rebases ? 'git.fail.protected.changed' : FAILURES[code].text;
  const text = t(key, {
    profile: profileName(detail?.identity ?? null, profiles) || standIn('git.fail.thisProfile'),
    host:
      subject ??
      detail?.identity.remote?.host ??
      remote?.host ??
      detail?.remotes[0]?.host ??
      standIn('git.fail.theHost'),
    remote:
      detail?.push?.remote ??
      detail?.upstream?.remote ??
      detail?.remotes[0]?.name ??
      standIn('git.fail.theRemote'),
    upstream: detail?.push?.name ?? detail?.upstream?.name ?? standIn('git.fail.theRemote'),
    reason: subject ?? line,
    repo: repo?.view.name ?? '',
    hook: subject ?? '',
    branch,
    name: subject ? last(subject) : '',
    file: files[0] ?? subject ?? standIn('git.fail.aFile'),
    a: branch,
    b: merged ?? detail?.upstream?.name ?? standIn('git.fail.theBranch'),
  });
  return [...used].some((word) => text.startsWith(word))
    ? text.charAt(0).toLocaleUpperCase('en') + text.slice(1)
    : text;
}

function profileName(
  identity: Pick<RepoIdentity, 'profileId' | 'name'> | null,
  profiles: readonly NamedProfile[],
): string {
  if (!identity) return '';
  if (identity.profileId === null) return identity.name;
  return profiles.find((p) => p.id === identity.profileId)?.label ?? '';
}

// ---- What runs ----

/** What the strip says of an operation that takes its time. */
export function runText(op: GitOp, repo: Pick<RepoState, 'detail'>): string {
  const { detail } = repo;
  const upstream = detail?.upstream?.name ?? detail?.push?.name ?? '';
  const to = detail?.push?.name ?? '';
  switch (op.op) {
    case 'stage':
    case 'stageAll':
    case 'stageLines':
      return t('git.run.stage');
    case 'unstage':
    case 'unstageAll':
    case 'unstageLines':
      return t('git.run.unstage');
    case 'discard':
    case 'discardAll':
    case 'discardLines':
    case 'restoreFrom':
      return t('git.run.discard');
    case 'commit':
      return t('git.run.commit');
    case 'fetch':
      return op.remote ? t('git.run.fetchOf', { remote: op.remote }) : t('git.run.fetch');
    case 'prune':
      return t('git.run.prune', { remote: op.remote });
    case 'pull':
      return t('git.run.pull', { upstream });
    case 'push':
    case 'forcePush':
      return t('git.run.push', { to });
    case 'tagPush':
      return t('git.run.push', { to: op.remote });
    case 'publish':
      return t('git.run.publish');
    case 'switch':
      return t('git.run.switch', { to: switchName(op.to) });
    case 'branchCreate':
    case 'branchRename':
    case 'branchForward':
      return t('git.run.branch');
    case 'branchDelete':
    case 'tagDelete':
    case 'remoteBranchDelete':
    case 'remoteTagDelete':
      return t('git.run.delete', { name: op.name });
    case 'tagCreate':
      return t('git.run.tag');
    case 'remoteAdd':
    case 'remoteAddress':
    case 'remoteRename':
    case 'remoteRemove':
      return t('git.run.remote');
    case 'merge':
      return t('git.run.merge', { name: op.name });
    case 'rebase':
      return t('git.run.rebase', { onto: op.onto });
    case 'cherryPick':
      return t('git.run.cherryPick');
    case 'revert':
      return t('git.run.revert');
    case 'reset':
      return t('git.run.reset');
    case 'proceed':
    case 'skip':
      return t('git.run.continue');
    case 'abort':
      return t('git.run.abort');
    case 'resolve':
    case 'resolveReset':
    case 'resolveAll':
    case 'markResolved':
      return t('git.run.resolve');
    case 'stashPush':
      return t('git.run.stash');
    case 'stashPop':
    case 'stashApply':
    case 'stashBranch':
      return t('git.run.pop');
    case 'worktreeLock':
    case 'worktreeUnlock':
    case 'worktreeRemove':
    case 'worktreeForget':
      return t('git.run.worktree');
    case 'submoduleUpdate':
      return t('git.run.submodules');
    case 'download':
      return t('git.run.download');
    case 'undo':
      return t('git.run.undo');
    case 'redo':
      return t('git.run.redo');
    case 'stashDrop':
    case 'stashRename':
    case 'ignore':
    case 'removeLock':
    case 'allowLongPaths':
      return t('git.run.other');
  }
}

function switchName(to: Extract<GitOp, { op: 'switch' }>['to']): string {
  if (to.kind === 'commit') return to.id.slice(0, 7);
  if (to.kind === 'pr') return `#${to.number}`;
  return to.kind === 'remote' ? `${to.remote}/${to.name}` : to.name;
}

// ---- What is unfinished ----

const UNFINISHED: Readonly<Record<InProgress['kind'], MessageKey>> = {
  merge: 'git.op.merge',
  rebase: 'git.op.rebase',
  cherryPick: 'git.op.cherryPick',
  revert: 'git.op.revert',
  am: 'git.op.am',
  bisect: 'git.op.bisect',
};

/** "Finish the merge first". */
export const unfinishedWhy = (op: InProgress): string =>
  t('git.why.unfinished', { what: t(UNFINISHED[op.kind]) });

const CONTINUES: Readonly<Partial<Record<InProgress['kind'], MessageKey>>> = {
  rebase: 'git.commit.unfinished.rebase',
  cherryPick: 'git.commit.unfinished.cherryPick',
  revert: 'git.commit.unfinished.revert',
  am: 'git.commit.unfinished.am',
};

/** Why Commit is off while something is unfinished that Continue ends. */
export function continueWhy(op: InProgress): string | undefined {
  const key = CONTINUES[op.kind];
  return key ? t(key) : undefined;
}

// ---- Undo and Redo ----

const UNDO: Readonly<Record<string, MessageKey>> = {
  commit: 'git.undo.commit',
  amend: 'git.undo.amend',
  switch: 'git.undo.switch',
  branchCreate: 'git.undo.branchCreate',
  branchDelete: 'git.undo.branchDelete',
  branchRename: 'git.undo.branchRename',
  branchForward: 'git.undo.branchForward',
  tagCreate: 'git.undo.tagCreate',
  tagDelete: 'git.undo.tagDelete',
  merge: 'git.undo.merge',
  pull: 'git.undo.pull',
  rebase: 'git.undo.rebase',
  cherryPick: 'git.undo.cherryPick',
  revert: 'git.undo.revert',
  reset: 'git.undo.reset',
  stashPush: 'git.undo.stashPush',
  stashPop: 'git.undo.stashPop',
  stashApply: 'git.undo.stashApply',
  stashDrop: 'git.undo.stashDrop',
  stashRename: 'git.undo.stashRename',
  discard: 'git.undo.discard',
  discardAll: 'git.undo.discard',
  discardLines: 'git.undo.discard',
  restoreFrom: 'git.undo.restore',
  ignore: 'git.undo.ignore',
};

/** "commit “Add a resize test”". */
export function undoWhat({ kind, label }: UndoView): string {
  const key = Object.hasOwn(UNDO, kind) ? UNDO[kind] : undefined;
  return t(key ?? 'git.undo.other', { label });
}

/** Why Undo or Redo is off. */
export function undoWhy(off: UndoOff | null, what: 'undo' | 'redo', op: InProgress | null): string {
  if (op) return unfinishedWhy(op);
  if (off === 'pushed') return t('git.why.pushed');
  if (off === 'changed') return t('git.why.changed');
  return t(what === 'undo' ? 'git.why.nothingToUndo' : 'git.why.nothingToRedo');
}

// ---- Files ----

const STATES: Readonly<Record<FileStatus, MessageKey>> = {
  M: 'git.files.state.M',
  T: 'git.files.state.T',
  A: 'git.files.state.A',
  D: 'git.files.state.D',
  R: 'git.files.state.R',
  C: 'git.files.state.C',
  '?': 'git.files.state.A',
  '!': 'git.files.state.conflict',
};
const CONFLICTS: Readonly<Record<ConflictKind, MessageKey>> = {
  bothChanged: 'git.conflict.bothChanged',
  bothAdded: 'git.conflict.bothAdded',
  bothDeleted: 'git.conflict.bothDeleted',
  deletedByUs: 'git.conflict.deletedByUs',
  deletedByThem: 'git.conflict.deletedByThem',
  addedByUs: 'git.conflict.addedByUs',
  addedByThem: 'git.conflict.addedByThem',
};

export const conflictText = (kind: ConflictKind): string => t(CONFLICTS[kind]);

/** A file's row for a screen reader: "session.rs, crates/runtime/src, modified, 42 added, 7 removed". */
export function fileLabel(file: {
  name: string;
  folder: string;
  letter: FileStatus;
  conflict: ConflictKind | null;
  added: number | null;
  removed: number | null;
}): string {
  return [
    file.name,
    file.folder,
    file.conflict ? conflictText(file.conflict) : t(STATES[file.letter]),
    file.added ? t('git.files.added', { n: file.added }) : '',
    file.removed ? t('git.files.removed', { n: file.removed }) : '',
  ]
    .filter(Boolean)
    .join(', ');
}

// ---- Folders, hosts, pull requests ----

const REFUSED: Readonly<Record<RootRefusal, MessageKey>> = {
  dataRoot: 'git.state.refused.dataRoot',
  denied: 'git.state.refused.denied',
  unavailable: 'git.state.refused.unavailable',
};
export const refusedText = (reason: RootRefusal): string => t(REFUSED[reason]);

/** How the hosts call themselves. */
const HOSTS: Readonly<Partial<Record<HostKind, string>>> = {
  github: 'GitHub',
  gitlab: 'GitLab',
  bitbucket: 'Bitbucket',
  gitea: 'Gitea',
  azureDevops: 'Azure DevOps',
};

export function hostName(remote: Pick<RemoteView, 'kind' | 'host'>): string {
  return (remote.kind && HOSTS[remote.kind]) ?? remote.host ?? '';
}

export const PR_STATES: Readonly<
  Record<PrItemState, { text: MessageKey; tone: 'attention' | 'ok' | 'error' | 'faint' }>
> = {
  review: { text: 'git.pr.review', tone: 'attention' },
  approved: { text: 'git.pr.approved', tone: 'ok' },
  changes: { text: 'git.pr.changes', tone: 'error' },
  failed: { text: 'git.pr.failed', tone: 'error' },
  draft: { text: 'git.pr.draft', tone: 'faint' },
  conflict: { text: 'git.pr.conflict', tone: 'error' },
};
