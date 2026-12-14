// What the core's codes are in words: failures with their
// one action, what runs, what Undo takes back, what a tool will do and why it cannot.

import type { FileStatus, RefPillProps } from '@monolith/design-system';
import { visibleText } from '@monolith/design-system/visibleText';
import { gitProfiles } from '$lib/git-profiles';
import { i18n, type MessageKey, type Params } from '$lib/i18n/index.svelte';
import type {
  ConflictKind,
  GitFailure,
  GitOp,
  HostKind,
  InProgress,
  LocalRef,
  OpNote,
  PrItemState,
  RemoteView,
  RepoDetail,
  RootRefusal,
  UndoOff,
  UndoView,
} from './api';
import { fullNamesOf, pillKindOf, pillNameOf, splitRemote, syncOf, type RefLabel, type Sync } from './refs';
import type { RepoState } from './repo.svelte';

/** How a branch stands with its upstream, in words: what there is to push and to pull, or at one. */
export function syncText({ ahead, behind, upstream: name }: Sync): string {
  const t = i18n.t;
  const upstream = visibleText(name);
  if (ahead > 0 && behind > 0) return t('git.refs.both', { ahead, behind, upstream });
  if (ahead > 0) return t('git.refs.ahead', { n: ahead, upstream });
  if (behind > 0) return t('git.refs.behind', { n: behind, upstream });
  return t('git.refs.even', { upstream });
}

/**
 * A pill of the names at a commit, as the graph draws it: its kind, its name without a remote's, a
 * check at HEAD's branch, where the branch is (here, on its remote, in another worktree), and in its
 * tooltip only what the pill does not show: how a local branch stands with its upstream (`locals`)
 * unless it is at one with the remote's branch whose cloud is on the same pill, and which remote a
 * remote's branch is on where there are several (`remotes`; with one, the cloud says it). The whole
 * name of a pill that is cut shows where the pointer is (GraphRefs).
 */
export function refPill(
  label: RefLabel,
  locals: readonly LocalRef[],
  remotes: readonly string[] = [],
): Pick<RefPillProps, 'kind' | 'name' | 'current' | 'detached' | 'places' | 'tip'> {
  const sync = syncOf(label, locals);
  const branch = label.kind === 'branch';
  const lines: string[] = [];
  if (branch && !label.local && remotes.length > 1) lines.push(...fullNamesOf(label).map(visibleText));
  // One pill is one commit: its own remote's branch is where the local one is.
  const twin =
    sync !== null &&
    sync.ahead === 0 &&
    sync.behind === 0 &&
    label.remotes.some((remote) => `${remote}/${label.name}` === sync.upstream);
  if (sync && !twin) lines.push(syncText(sync));
  const tip = lines.filter(Boolean).join('\n');
  return {
    kind: pillKindOf(label),
    name: visibleText(pillNameOf(label)),
    current: label.current && branch,
    detached: label.kind === 'head',
    ...(branch
      ? { places: { local: label.local, remote: label.remotes.length > 0, worktree: label.worktree } }
      : {}),
    ...(tip ? { tip } : {}),
  };
}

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
  | 'forgetWorktree'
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
  // Nothing that could lose its commits is offered.
  diverged: { text: 'git.fail.diverged', action: 'none' },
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
  forgetWorktree: 'git.do.forgetWorktree',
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

/** The worktree at a path git names (its separators and case aside). */
export function worktreeAt<W extends { path: string }>(worktrees: readonly W[], path: string): W | undefined {
  const plain = (p: string) => p.replaceAll('/', '\\').replace(/\\+$/u, '').toLowerCase();
  return worktrees.find((w) => plain(w.path) === plain(path));
}

/** The branch an operation is about, where it names one. */
function branchOf(op: GitOp | null): string | null {
  if (op?.op === 'switch') return 'name' in op.to ? op.to.name : null;
  switch (op?.op) {
    case 'branchCreate':
    case 'branchDelete':
    case 'branchForward':
    case 'branchUpstream':
    case 'branchPush':
    case 'branchPull':
      return op.name;
    default:
      return null;
  }
}

/** An operation of a branch that is not checked out: its own upstream, not HEAD's. */
const ofAnother = (op: GitOp | null): op is Extract<GitOp, { op: 'branchPush' | 'branchPull' }> =>
  op?.op === 'branchPush' || op?.op === 'branchPull';

/** Refusals of the core's own that a line operation meets, in words of their own. */
const REFUSALS: Readonly<Record<string, MessageKey>> = {
  stale: 'git.fail.stale',
  filtered: 'git.fail.filtered',
  // The workspace guard refused one of the files (a link, or a protected place): nothing was done.
  denied: 'git.fail.denied',
};

/** A failure in one sentence, with what the checkout knows of it. */
export function failureText(
  failure: GitFailure,
  op: GitOp | null,
  repo: (Pick<RepoState, 'detail' | 'view'> & Partial<Pick<RepoState, 'refs'>>) | null,
): string {
  const own = REFUSALS[failure.code];
  if (own) return t(own);
  const code = failureCode(failure.code);
  const { subject, files, line } = failure;
  const detail = repo?.detail ?? null;
  // What a branch that is not checked out follows, and its remote: null where it follows nothing.
  const followed = ofAnother(op)
    ? (repo?.refs?.locals.find((b) => b.name === op.name)?.upstream ?? null)
    : undefined;
  const names = detail?.remotes.map((r) => r.name) ?? [];
  const itsRemote = followed ? splitRemote(followed, names).remote : followed;
  const merged = op?.op === 'merge' ? op.name : op?.op === 'rebase' ? ontoName(op.onto) : null;
  if (code === 'failed')
    return line.trim() === '' ? t('git.fail.failed.silent') : t('git.fail.failed', { line });
  if (code === 'hookFailed' && !subject) return t('git.fail.hookFailed.unnamed');
  // A rebase can neither leave a changed file with an AI sign-in where it is nor put it in a stash.
  const rebases = op?.op === 'pull' || op?.op === 'rebase';
  // The worktree that has the branch is one whose folder is gone: git still counts it.
  const gone =
    code === 'checkedOutElsewhere' &&
    subject !== null &&
    worktreeAt(repo?.refs?.worktrees ?? [], subject)?.missing === true;
  const key =
    code === 'protected' && rebases
      ? 'git.fail.protected.changed'
      : gone
        ? 'git.fail.checkedOutGone'
        : FAILURES[code].text;
  const template = t(key);
  const remote = detail?.remotes.find((r) => r.name === (detail.push?.remote ?? detail.upstream?.remote));
  /** The words for what is not known, as the sentence's first word or within it. */
  const unknown = (of: MessageKey, name: string): string => {
    const words = t(of);
    return template.startsWith(`{${name}}`) ? words : words.charAt(0).toLowerCase() + words.slice(1);
  };
  const theBranch = branchOf(op) ?? detail?.brief.head.branch;
  return t(key, {
    // A host is connected to a Git profile, not to the person its commits name.
    profile:
      gitProfiles.view(detail?.identity.profileId)?.label || unknown('git.fail.thisProfile', 'profile'),
    host:
      subject ??
      detail?.identity.remote?.host ??
      remote?.host ??
      detail?.remotes[0]?.host ??
      unknown('git.fail.theHost', 'host'),
    remote:
      (itsRemote === undefined
        ? (detail?.push?.remote ?? detail?.upstream?.remote ?? detail?.remotes[0]?.name)
        : itsRemote) ?? unknown('git.fail.theRemote', 'remote'),
    // Said by the core where it knows it (what a branch that cannot go forward follows).
    upstream:
      (code === 'diverged' ? subject : null) ??
      (followed === undefined ? (detail?.push?.name ?? detail?.upstream?.name) : followed) ??
      unknown('git.fail.theRemote', 'upstream'),
    reason: subject ?? line,
    repo: repo?.view.name ?? '',
    hook: subject ?? '',
    branch: theBranch ?? unknown('git.fail.theBranch', 'branch'),
    name: subject ? last(subject) : '',
    file: files[0] ?? subject ?? unknown('git.fail.aFile', 'file'),
    a: theBranch ?? unknown('git.fail.theBranch', 'a'),
    b: merged ?? detail?.upstream?.name ?? unknown('git.fail.theBranch', 'b'),
  });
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
      return t(op.amend ? 'git.run.amend' : 'git.run.commit');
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
    case 'branchPush':
      return t('git.run.pushBranch', { branch: op.name });
    case 'branchPull':
      return t('git.run.pullBranch', { branch: op.name });
    case 'remoteCreate':
      return t('git.run.remoteCreate', { repo: `${op.to.owner}/${op.to.name}` });
    case 'switch':
      return t('git.run.switch', { to: switchName(op.to) });
    case 'branchCreate':
    case 'branchRename':
    case 'branchForward':
    case 'branchUpstream':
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
      return t('git.run.rebase', { onto: ontoName(op.onto) });
    case 'cherryPick':
      return t('git.run.cherryPick');
    case 'revert':
      return t('git.run.revert');
    case 'cherryPickMany':
      return t('git.run.cherryPickMany', { n: op.commits.length });
    case 'revertMany':
      return t('git.run.revertMany', { n: op.commits.length });
    case 'squash':
      return t('git.run.squash', { n: op.commits.length });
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

/**
 * The title of the question about changes in an operation's way: what was tried and how many files
 * it would write over ("Switching to main would overwrite 3 files"). Only what can take the changes
 * along asks it (the core's `GitOp::carries`); anything else is "This".
 */
export function overwriteText(op: GitOp, repo: Pick<RepoState, 'detail'>, count: number): string {
  const upstream = repo.detail?.upstream?.name ?? '';
  const what = ((): string => {
    switch (op.op) {
      case 'switch':
        return t('git.run.switch', { to: visibleText(switchName(op.to)) });
      case 'branchCreate':
        return t('git.run.switch', { to: visibleText(op.name) });
      case 'branchForward':
        return t('git.ask.forward', { name: visibleText(op.name) });
      case 'merge':
        return t('git.run.merge', { name: visibleText(op.name) });
      case 'pull':
        return upstream ? t('git.ask.pull', { upstream: visibleText(upstream) }) : t('git.ask.pullHere');
      case 'rebase':
        return t('git.run.rebase', { onto: visibleText(ontoName(op.onto)) });
      case 'cherryPick':
        return t('git.run.cherryPick');
      case 'revert':
        return t('git.run.revert');
      case 'cherryPickMany':
        return t('git.run.cherryPickMany', { n: op.commits.length });
      case 'revertMany':
        return t('git.run.revertMany', { n: op.commits.length });
      case 'stashPop':
      case 'stashApply':
        return t('git.ask.pop');
      case 'undo':
        return t('git.run.undo');
      case 'redo':
        return t('git.run.redo');
      default:
        return t('git.ask.this');
    }
  })();
  return count === 1 ? t('git.dialog.overwrite.one', { what }) : t('git.dialog.overwrite', { what, count });
}

/**
 * What the card says of an operation that ran and went well, of the state it began in and what the
 * core said of it (`note`).
 */
export function doneText(op: GitOp, before: RepoDetail | null, note: OpNote | null = null): string {
  const upstream = before?.upstream?.name ?? before?.push?.name ?? '';
  const to = before?.push?.name ?? '';
  switch (op.op) {
    case 'stage':
    case 'stageAll':
    case 'stageLines':
      return t('git.done.stage');
    case 'unstage':
    case 'unstageAll':
    case 'unstageLines':
      return t('git.done.unstage');
    case 'discard':
    case 'discardAll':
    case 'discardLines':
    case 'restoreFrom':
      return t('git.done.discard');
    case 'commit':
      return t(op.amend ? 'git.done.amend' : 'git.done.commit');
    case 'fetch':
      return op.remote ? t('git.done.fetchOf', { remote: op.remote }) : t('git.done.fetch');
    case 'prune':
      return t('git.done.prune', { remote: op.remote });
    case 'pull':
      return t('git.done.pull', { upstream });
    case 'push':
    case 'forcePush': {
      // What the branch it pushes to did not have went.
      const n = before?.push?.ahead ?? 0;
      if (n === 1) return t('git.done.pushOne', { to });
      return n > 1 ? t('git.done.pushMany', { n, to }) : t('git.done.push', { to });
    }
    case 'tagPush':
      return t('git.done.push', { to: op.remote });
    case 'branchPush':
      return t('git.done.pushBranch', { branch: op.name });
    case 'branchPull':
      return t('git.done.pullBranch', { branch: op.name });
    case 'remoteCreate':
      return t(op.to.push ? 'git.done.remoteCreatePushed' : 'git.done.remoteCreate', {
        repo: `${op.to.owner}/${op.to.name}`,
        remote: op.to.remote,
      });
    case 'switch':
      if (op.to.kind === 'remote') return trackingText(`${op.to.remote}/${op.to.name}`, op.to.name, note);
      return t('git.done.switch', { to: switchName(op.to) });
    case 'branchCreate':
    case 'branchRename':
    case 'branchForward':
    case 'branchUpstream':
      return t('git.done.branch');
    case 'branchDelete':
    case 'tagDelete':
    case 'remoteBranchDelete':
    case 'remoteTagDelete':
      return t('git.done.delete', { name: op.name });
    case 'tagCreate':
      return t('git.done.tag');
    case 'remoteAdd':
    case 'remoteAddress':
    case 'remoteRename':
    case 'remoteRemove':
      return t('git.done.remote');
    case 'merge':
      return t('git.done.merge', { name: op.name });
    case 'rebase':
      return t('git.done.rebase', { onto: ontoName(op.onto) });
    case 'cherryPick':
      return t('git.done.cherryPick');
    case 'revert':
      return t('git.done.revert');
    case 'cherryPickMany':
      return t('git.done.cherryPickMany', { n: op.commits.length });
    case 'revertMany':
      return t('git.done.revertMany', { n: op.commits.length });
    case 'squash':
      return t('git.done.squash', { n: op.commits.length });
    case 'reset':
      return t('git.done.reset');
    case 'proceed':
    case 'skip':
      return t('git.done.continue');
    case 'abort':
      return t('git.done.abort');
    case 'resolve':
    case 'resolveReset':
    case 'resolveAll':
    case 'markResolved':
      return t('git.done.resolve');
    case 'stashPush':
      return t('git.done.stash');
    case 'stashPop':
    case 'stashApply':
    case 'stashBranch':
      return t('git.done.pop');
    case 'worktreeLock':
    case 'worktreeUnlock':
    case 'worktreeRemove':
    case 'worktreeForget':
      return t('git.done.worktree');
    case 'submoduleUpdate':
      return t('git.done.submodules');
    case 'download':
      return t('git.done.download');
    case 'undo':
      return t('git.done.undo');
    case 'redo':
      return t('git.done.redo');
    case 'stashDrop':
    case 'stashRename':
    case 'ignore':
    case 'removeLock':
    case 'allowLongPaths':
      return t('git.done.other');
  }
}

/**
 * A remote branch checked out: the local branch it went as, and what became of it ("Switched to
 * development and fast-forwarded it to origin/development"). Without the core's note, the branch.
 */
function trackingText(remote: string, name: string, note: OpNote | null): string {
  if (note?.kind !== 'tracking') return t('git.done.switch', { to: name });
  const { branch, switched, ahead, behind, follows } = note;
  const words = { branch, remote, ahead, behind, upstream: follows ?? '' };
  const key = ((): MessageKey => {
    if (note.made) return 'git.done.tracking.made';
    if (note.forwarded) return switched ? 'git.done.tracking.switchForward' : 'git.done.tracking.forward';
    if (follows !== null) return switched ? 'git.done.tracking.switchFollows' : 'git.done.tracking.follows';
    if (ahead > 0 && behind > 0)
      return switched ? 'git.done.tracking.switchApart' : 'git.done.tracking.apart';
    if (ahead > 0) return switched ? 'git.done.tracking.switchAhead' : 'git.done.tracking.ahead';
    if (behind > 0) return switched ? 'git.done.tracking.switchBehind' : 'git.done.tracking.behind';
    return switched ? 'git.done.tracking.switchEven' : 'git.done.tracking.even';
  })();
  return t(key, words);
}

/** What a rebase goes onto, as said: a name as it is, a commit (its whole id) by its first digits. */
function ontoName(onto: string): string {
  return /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/iu.test(onto) ? onto.slice(0, 7) : onto;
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

/** What is in progress, as the commit panel's banner heads it: "Rebasing x onto main · 3 of 7". */
export function opTitle(op: InProgress, branch: string): string {
  const short = (id: string | null, subject: string) => (id ? id.slice(0, 7) : `“${visibleText(subject)}”`);
  switch (op.kind) {
    case 'merge':
      return t('git.strip.merge', { from: visibleText(op.from), branch: visibleText(branch) });
    case 'rebase': {
      const what = { branch: visibleText(op.branch), onto: visibleText(op.onto) };
      return op.total > 0
        ? t('git.banner.rebase', { ...what, step: op.step, total: op.total })
        : t('git.strip.rebase', what);
    }
    case 'cherryPick':
      return t('git.banner.cherryPick', { commit: short(op.id, op.subject) });
    case 'revert':
      return t('git.banner.revert', { commit: short(op.id, op.subject) });
    case 'am':
      return t('git.strip.am');
    case 'bisect':
      return t('git.strip.bisect');
  }
}

/** The subject of the commit a rebase, a pick or a revert stopped at. */
export function opSubject(op: InProgress): string | null {
  if (op.kind === 'cherryPick' || op.kind === 'revert') return op.id ? op.subject : null;
  return op.kind === 'rebase' ? op.subject : null;
}

const FINISHES: Readonly<Partial<Record<InProgress['kind'], MessageKey>>> = {
  merge: 'git.commit.merge',
  rebase: 'git.commit.continue.rebase',
  cherryPick: 'git.commit.continue.cherryPick',
  revert: 'git.commit.continue.revert',
  am: 'git.commit.continue.am',
};

/** What the commit button says it finishes: "Commit and merge", "Continue rebase". */
export function finishText(op: InProgress): string | undefined {
  const key = op.kind === 'merge' && op.squash ? undefined : FINISHES[op.kind];
  return key ? t(key) : undefined;
}

/** "3 files in conflict". */
export function conflictsText(n: number): string {
  if (n === 0) return t('git.banner.resolved');
  return n === 1 ? t('git.banner.files.one') : t('git.banner.files.many', { n });
}

// ---- Undo and Redo ----

const UNDO: Readonly<Record<string, MessageKey>> = {
  commit: 'git.undo.commit',
  amend: 'git.undo.amend',
  switch: 'git.undo.switch',
  branchCreate: 'git.undo.branchCreate',
  branchDelete: 'git.undo.branchDelete',
  branchRename: 'git.undo.branchRename',
  // A branch that is not checked out went forward: Fast-forward, or its Pull.
  forward: 'git.undo.branchForward',
  tagCreate: 'git.undo.tagCreate',
  tagDelete: 'git.undo.tagDelete',
  merge: 'git.undo.merge',
  pull: 'git.undo.pull',
  rebase: 'git.undo.rebase',
  cherryPick: 'git.undo.cherryPick',
  revert: 'git.undo.revert',
  squash: 'git.undo.squash',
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
const HOSTS: Readonly<Record<HostKind, string>> = {
  github: 'GitHub',
  gitlab: 'GitLab',
};

export function hostName(remote: Pick<RemoteView, 'kind' | 'host'>): string {
  return (remote.kind ? HOSTS[remote.kind] : null) ?? remote.host ?? '';
}

export const PR_STATES: Readonly<
  Record<PrItemState, { text: MessageKey; tone: 'info' | 'ok' | 'error' | 'faint' }>
> = {
  review: { text: 'git.pr.review', tone: 'info' },
  approved: { text: 'git.pr.approved', tone: 'ok' },
  changes: { text: 'git.pr.changes', tone: 'error' },
  failed: { text: 'git.pr.failed', tone: 'error' },
  draft: { text: 'git.pr.draft', tone: 'faint' },
  conflict: { text: 'git.pr.conflict', tone: 'error' },
};
