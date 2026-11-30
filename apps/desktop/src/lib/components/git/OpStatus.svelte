<script lang="ts">
  // What a checkout has to say, with what can be done about it: in the Git tab a card in the
  // graph's corner (what runs, with its phase, its bar and Cancel; a failure until it is closed;
  // what is unfinished, pinned; for a moment how a long operation ended), in the panel a notice.
  import { Button, Notice, StatusCard, type IconComponent, type Tone } from '$lib/components/ui';
  import { Ban, Branch, CircleCheck, Info, TriangleAlert } from '$lib/components/ui/icons';
  import { visibleText } from '$lib/cards/visibleText';
  import { git, gitDialogs, gitOps } from '$lib/git';
  import { gitProfiles } from '$lib/git-profiles';
  import type { GitFailure, GitOp, InProgress } from '$lib/git/api';
  import { openConflict, openRepo, openWorktree } from '$lib/git/open';
  import type { RunningOp } from '$lib/git/ops.svelte';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { pushRemote, signIn } from '$lib/git/signin';
  import { DONE_MS, type StripState } from '$lib/git/strip';
  import { gitUi } from '$lib/git/ui.svelte';
  import {
    ACTION_WORDS,
    doneText,
    failureCode,
    FAILURES,
    failureText,
    runText,
    type FailureAction,
  } from '$lib/git/words';
  import { i18n } from '$lib/i18n/index.svelte';
  import { outMs } from '$lib/motion';
  import { links } from '$lib/stores';
  import { cn } from '$lib/utils';
  import Working from './Working.svelte';

  interface Props {
    projectId: string;
    repo: RepoState;
    /** `card`: the Git tab's, in the corner of the graph; `notice`: the panel's, in its column. */
    look: 'card' | 'notice';
  }

  let { projectId, repo, look }: Props = $props();
  const t = i18n.t;
  const LFS = 'https://git-lfs.com';

  /** The panel says nothing of what went well. */
  let strip = $derived(look === 'card' ? repo.card : repo.strip);
  let branch = $derived(visibleText(repo.head?.label ?? ''));

  function unfinishedText(op: InProgress): string {
    switch (op.kind) {
      case 'merge':
        return t('git.strip.merge', { from: visibleText(op.from), branch });
      case 'rebase':
        return t('git.strip.rebase', { branch: visibleText(op.branch), onto: visibleText(op.onto) });
      case 'cherryPick':
        return t('git.strip.cherryPick', { subject: visibleText(op.subject) });
      case 'revert':
        return t('git.strip.revert', { subject: visibleText(op.subject) });
      case 'am':
        return t('git.strip.am');
      case 'bisect':
        return t('git.strip.bisect');
    }
  }

  function phase(run: RunningOp): string {
    if (run.phase !== null && run.percent !== null)
      return t('git.strip.percent', { phase: visibleText(run.phase), percent: run.percent });
    return visibleText(run.phase ?? run.line ?? '');
  }

  /** The card's: what runs now; its figure stands apart. */
  const step = (run: RunningOp): string => visibleText(run.phase ?? run.line ?? '');

  /** Where a rebase stopped, and the conflicts that are left. */
  function stopped(op: InProgress): string {
    const at =
      op.kind === 'rebase' && op.subject !== null
        ? t('git.card.stoppedAt', { subject: visibleText(op.subject) })
        : '';
    const n = repo.groups.conflicts.length;
    const left = n === 0 ? '' : n === 1 ? t('git.card.conflicts.one') : t('git.card.conflicts.many', { n });
    return [at, left].filter(Boolean).join(' · ');
  }

  /** What a state without words of its own says: the notice's words, the card's line. */
  function wordsOf(state: StripState): string {
    switch (state.kind) {
      case 'waiting':
        return t('git.strip.waiting');
      case 'keptOut':
        return t(state.files.length === 1 ? 'git.dialog.keptOut' : 'git.dialog.keptOutMany', {
          files: list(state.files),
        });
      case 'submodules':
        return t('git.strip.submodules', { paths: list(state.paths) });
      case 'detached':
        return t('git.strip.detached', { label: visibleText(state.label) });
      default:
        return '';
    }
  }

  // ---- A failure's button ----

  let failed = $derived(strip?.kind === 'failed' ? strip : null);
  /** The failure whose sign-in was opened: what comes next is the user's to start. */
  let signedIn = $state.raw<GitFailure | null>(null);
  let action = $derived.by((): FailureAction => {
    if (!failed) return 'none';
    if (failed.failure === signedIn) return 'retry';
    const does: FailureAction = FAILURES[failureCode(failed.failure.code)].action;
    if (does === 'download' && !repo.centre) return 'none';
    if (does === 'output') return failed.failure.output ? 'output' : 'none';
    if (does === 'openWorktree' && !worktree) return 'none';
    if (does === 'editAddress' && !remote) return 'none';
    return does;
  });
  let worktree = $derived.by(() => {
    const path = failed?.failure.subject?.replaceAll('/', '\\').toLowerCase();
    const all = [...(repo.refs?.worktrees ?? []), ...git.worktrees(projectId)];
    return path === undefined
      ? undefined
      : all.find((w) => w.path.replaceAll('/', '\\').toLowerCase() === path);
  });
  let remote = $derived(pushRemote(repo));

  function again(op: GitOp) {
    // A commit again is the commit button's: its push after it too, where the button pushes.
    if (op.op === 'commit') void repo.send(op.skipHooks);
    else void repo.act(op);
  }

  function act() {
    if (!failed) return;
    const { failure, op } = failed;
    // What was pressed: the button turns into "Try again" below.
    const pressed = action;
    switch (pressed) {
      case 'signIn':
      case 'connect':
        // The Connect dialog for the repository's profile, with its host filled in.
        signedIn = failure;
        signIn(repo, remote, pressed === 'connect' ? { step: 'hostKey' } : {});
        break;
      case 'choose':
        gitProfiles.pickerFor = repo.id;
        break;
      case 'output':
        showOutput();
        break;
      case 'editAddress':
        if (remote)
          gitDialogs.open({ kind: 'editAddress', repo, remote: remote.name, address: remote.address });
        break;
      case 'retry':
        again(op);
        break;
      case 'pull':
        // A branch that is not checked out is pulled as itself, never HEAD's.
        if (op.op === 'branchPush') void repo.act({ op: 'branchPull', name: op.name });
        else repo.pull();
        break;
      case 'fetch':
        repo.fetch();
        break;
      case 'removeLock':
        void repo.act({ op: 'removeLock' });
        break;
      case 'openWorktree':
        if (worktree) openWorktree(projectId, worktree);
        break;
      case 'skip':
        void repo.act({ op: 'skip' });
        break;
      case 'showConflicts': {
        const [first] = repo.groups.conflicts;
        repo.select({ kind: 'work' });
        repo.dismiss();
        // From the panel the file's tab shows its conflicts beside the chat; from the card, the Git tab.
        if (first) openConflict(projectId, repo, first.path, look === 'notice' ? 'panel' : 'tab');
        break;
      }
      case 'longPaths':
        void repo.act({ op: 'allowLongPaths' });
        break;
      case 'installLfs':
        links.request(LFS);
        break;
      case 'download':
        if (repo.centre) void repo.act({ op: 'download', source: repo.centre.source });
        break;
      case 'trust':
        void git.trust(projectId, failure.subject ?? repo.view.path);
        break;
      case 'refresh':
        repo.dismiss();
        void repo.refresh();
        break;
      case 'none':
        break;
    }
  }

  function showOutput() {
    if (!failed) return;
    const { failure, op } = failed;
    gitDialogs.open({
      kind: 'output',
      repo,
      op: failure.op,
      of: op,
      hook: failureCode(failure.code) === 'hookFailed',
    });
  }

  async function showStash() {
    repo.dismiss();
    if (!repo.refs) await repo.needRefs();
    const oid = repo.refs?.stashes[0]?.oid;
    if (oid) repo.select({ kind: 'stash', oid });
    // The panel has no column for it: the Git tab shows its details.
    if (look === 'notice') openRepo(projectId, repo, oid !== undefined);
  }

  const list = (names: readonly string[]) => names.map(visibleText).join(', ');

  let icon = $derived<IconComponent>(
    strip?.kind === 'failed'
      ? Ban
      : strip?.kind === 'running'
        ? Working
        : strip?.kind === 'unfinished'
          ? Branch
          : strip?.kind === 'waiting' || strip?.kind === 'keptOut'
            ? TriangleAlert
            : strip?.kind === 'done'
              ? CircleCheck
              : Info,
  );
  let tone = $derived<Tone>(
    strip?.kind === 'failed'
      ? 'error'
      : strip?.kind === 'waiting' ||
          strip?.kind === 'keptOut' ||
          (look === 'card' && strip?.kind === 'unfinished')
        ? 'attention'
        : strip?.kind === 'done'
          ? 'ok'
          : strip?.kind === 'running'
            ? 'info'
            : 'muted',
  );
  let closes = $derived(
    strip !== null && ['failed', 'waiting', 'keptOut', 'submodules', 'done'].includes(strip.kind),
  );
  let role = $derived<'status' | 'alert'>(strip?.kind === 'failed' ? 'alert' : 'status');

  /** The card's line: what it is about. */
  let title = $derived.by((): string => {
    switch (strip?.kind) {
      case undefined:
        return '';
      case 'failed':
        return t('git.card.failed', { what: runText(strip.op, repo) });
      case 'running':
        return runText(strip.run.op, repo);
      case 'unfinished':
        return unfinishedText(strip.op);
      case 'done':
        return visibleText(doneText(strip.op, strip.before));
      default:
        return strip ? wordsOf(strip) : '';
    }
  });
  /** What the card says under its line. */
  let under = $derived.by((): string => {
    switch (strip?.kind) {
      case 'failed':
        return visibleText(failureText(strip.failure, strip.op, repo));
      case 'running':
        return step(strip.run);
      case 'unfinished':
        return stopped(strip.op);
      default:
        return '';
    }
  });
  /** What runs, on the card: its corner's mark is Cancel. */
  let run = $derived(strip?.kind === 'running' ? strip.run : null);
  let percent = $derived(run && run.phase !== null ? run.percent : null);
  let cardActions = $derived(
    strip !== null && ['failed', 'unfinished', 'waiting', 'submodules', 'detached'].includes(strip.kind),
  );

  /** What went well fades out as its time ends. */
  let leaving = $state(false);
  $effect(() => {
    leaving = false;
    if (strip?.kind !== 'done') return;
    const timer = setTimeout(() => (leaving = true), DONE_MS - outMs());
    return () => clearTimeout(timer);
  });
</script>

{#snippet button(
  label: string,
  onclick: (event: MouseEvent) => void,
  more: { quiet?: boolean; why?: string; off?: boolean } = {},
)}
  <Button variant={more.quiet ? 'quiet' : 'ghost'} size="sm" why={more.why} disabled={more.off} {onclick}>
    {label}
  </Button>
{/snippet}

{#snippet words()}
  {#if strip?.kind === 'failed'}
    <span>{visibleText(failureText(strip.failure, strip.op, repo))}</span>
  {:else if strip?.kind === 'running'}
    <span>{runText(strip.run.op, repo)}</span>
    {#if phase(strip.run)}<span class="text-muted">{phase(strip.run)}</span>{/if}
  {:else if strip?.kind === 'unfinished'}
    <span>{unfinishedText(strip.op)}</span>
    {#if strip.op.kind === 'rebase' && strip.op.subject !== null}
      <span class="text-muted">{t('git.strip.stoppedAt', { subject: visibleText(strip.op.subject) })}</span>
    {/if}
  {:else if strip}
    <span>{wordsOf(strip)}</span>
  {/if}
{/snippet}

<!-- The card's quieter line. -->
{#snippet said()}{under}{/snippet}

{#snippet actions()}
  {#if strip?.kind === 'failed'}
    {#if action !== 'none'}{@render button(t(ACTION_WORDS[action]), act, { quiet: true })}{/if}
    {#if strip.failure.output && action !== 'output'}
      {@render button(t('git.strip.output'), showOutput)}
    {/if}
  {:else if strip?.kind === 'running'}
    {@const running = strip.run}
    {@render button(t('git.cancel'), () => void gitOps.cancel(running), {
      off: running.cancelled || running.id === null || !running.cancellable,
    })}
  {:else if strip?.kind === 'unfinished'}
    {@const op = strip.op}
    {@const conflicts = repo.groups.conflicts.length > 0}
    {@const off = repo.busy('index')}
    {#if op.kind === 'rebase' || op.kind === 'cherryPick' || op.kind === 'revert'}
      {@render button(t('git.strip.continue'), () => void repo.act({ op: 'proceed' }), {
        quiet: true,
        why: conflicts ? t('git.commit.conflicts') : undefined,
        off,
      })}
      {@render button(t('git.strip.skip'), () => void repo.act({ op: 'skip' }), { off })}
    {/if}
    {@render button(
      op.kind === 'bisect' ? t('git.strip.stop') : t('git.strip.abort'),
      () => void repo.act({ op: 'abort' }),
      { off },
    )}
  {:else if strip?.kind === 'waiting'}
    {@render button(t('git.strip.showStash'), () => void showStash(), { quiet: true })}
  {:else if strip?.kind === 'submodules'}
    {@const paths = [...strip.paths]}
    {@render button(t('git.strip.update'), () => void repo.act({ op: 'submoduleUpdate', paths }), {
      quiet: true,
      off: repo.busy('index'),
    })}
  {:else if strip?.kind === 'detached'}
    {@const from = strip.label}
    {@render button(
      t('git.strip.createBranch'),
      (e) =>
        gitUi.toggleNewBranch({
          repo,
          start: null,
          from,
          anchor: e.currentTarget as HTMLElement,
          align: 'start',
        }),
      { quiet: true },
    )}
  {/if}
{/snippet}

{#if strip && look === 'card'}
  <!-- It fades in as a whole; another state is another card, so that a failure is told. -->
  <div
    class={cn(
      'absolute right-3.5 bottom-3.5 z-float w-80 max-w-[calc(100%-28px)] animate-in fade-in-0',
      leaving && 'animate-out fade-out-0 fill-mode-forwards',
    )}
    data-git-card
  >
    {#key strip.kind}
      <StatusCard
        icon={run ? undefined : icon}
        {tone}
        {role}
        {title}
        figure={percent === null ? undefined : `${percent}%`}
        progress={percent}
        progressLabel={run ? step(run) || title : undefined}
        actions={cardActions ? actions : undefined}
        onclose={run ? () => void gitOps.cancel(run) : closes ? () => repo.dismiss() : undefined}
        closeLabel={run ? t('git.cancel') : undefined}
        closeOff={run ? run.cancelled || run.id === null || !run.cancellable : false}
        class="w-full"
        data-git-strip={strip.kind}
        children={under ? said : undefined}
      />
    {/key}
  </div>
{:else if strip && strip.kind !== 'done'}
  <Notice
    {icon}
    {tone}
    {role}
    {actions}
    onclose={closes ? () => repo.dismiss() : undefined}
    data-git-strip={strip.kind}
  >
    {@render words()}
  </Notice>
{/if}
