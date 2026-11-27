<script lang="ts">
  // What a checkout has to say (docs/design/redesign/git.md 2.9, 2.12): one sentence with what can be done
  // about it, as a strip under the toolbar or as a notice in the panel.
  import { Button, Notice, Strip, type IconComponent, type Tone } from '$lib/components/ui';
  import { Ban, Branch, Info, TriangleAlert } from '$lib/components/ui/icons';
  import { visibleText } from '$lib/cards/visibleText';
  import { git, gitDialogs, gitOps } from '$lib/git';
  import { gitProfiles } from '$lib/git-profiles';
  import type { GitFailure, GitOp, InProgress } from '$lib/git/api';
  import { openConflict, openRepo, openWorktree } from '$lib/git/open';
  import type { RunningOp } from '$lib/git/ops.svelte';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { gitUi } from '$lib/git/ui.svelte';
  import {
    ACTION_WORDS,
    failureCode,
    FAILURES,
    failureText,
    runText,
    type FailureAction,
  } from '$lib/git/words';
  import { i18n } from '$lib/i18n/index.svelte';
  import { links } from '$lib/stores';
  import Working from './Working.svelte';

  interface Props {
    projectId: string;
    repo: RepoState;
    look: 'strip' | 'notice';
  }

  let { projectId, repo, look }: Props = $props();
  const t = i18n.t;
  const LFS = 'https://git-lfs.com';

  let strip = $derived(repo.strip);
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
  let remote = $derived.by(() => {
    const name = repo.detail?.push?.remote ?? repo.detail?.upstream?.remote;
    return repo.detail?.remotes.find((r) => r.name === name) ?? repo.detail?.remotes[0];
  });

  function again(op: GitOp) {
    if (op.op === 'commit') void repo.commit(op.skipHooks);
    else void repo.act(op);
  }

  function act() {
    if (!failed) return;
    const { failure, op } = failed;
    // What was pressed: the button turns into "Try again" below.
    const pressed = action;
    switch (pressed) {
      case 'signIn':
      case 'connect': {
        // The Connect dialog for the repository's profile, with its host filled in.
        signedIn = failure;
        const identity = gitProfiles.identityOf(repo);
        const need = identity?.signIn ?? null;
        const kind = need?.kind ?? remote?.kind ?? undefined;
        // The remote's whole address: Azure DevOps keeps its organization in the path.
        const address =
          need?.address ??
          remote?.pushAddress ??
          remote?.address ??
          identity?.remote?.pushHost ??
          identity?.remote?.host ??
          undefined;
        gitProfiles.signIn(identity?.profileId ?? null, {
          ...(kind ? { kind } : {}),
          ...(address ? { address } : {}),
          ...(need ? { name: need.hostName } : {}),
          repo: repo.id,
          ...(pressed === 'connect' ? { step: 'hostKey' as const } : {}),
        });
        break;
      }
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
        repo.pull();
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
        // From the panel the file's tab shows its conflicts beside the chat; from the strip, the Git tab.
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
            : Info,
  );
  let tone = $derived<Tone>(
    strip?.kind === 'failed'
      ? 'error'
      : strip?.kind === 'waiting' || strip?.kind === 'keptOut'
        ? 'attention'
        : 'muted',
  );
  let closes = $derived(
    strip !== null && ['failed', 'waiting', 'keptOut', 'submodules'].includes(strip.kind),
  );
  let role = $derived<'status' | 'alert'>(strip?.kind === 'failed' ? 'alert' : 'status');
  let size = $derived(look === 'strip' ? ('strip' as const) : ('sm' as const));
</script>

{#snippet button(
  label: string,
  onclick: (event: MouseEvent) => void,
  more: { quiet?: boolean; why?: string; off?: boolean } = {},
)}
  <Button variant={more.quiet ? 'quiet' : 'ghost'} {size} why={more.why} disabled={more.off} {onclick}>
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
  {:else if strip?.kind === 'waiting'}
    <span>{t('git.strip.waiting')}</span>
  {:else if strip?.kind === 'keptOut'}
    <span>
      {t(strip.files.length === 1 ? 'git.dialog.keptOut' : 'git.dialog.keptOutMany', {
        files: list(strip.files),
      })}
    </span>
  {:else if strip?.kind === 'submodules'}
    <span>{t('git.strip.submodules', { paths: list(strip.paths) })}</span>
  {:else if strip?.kind === 'detached'}
    <span>{t('git.strip.detached', { label: visibleText(strip.label) })}</span>
  {/if}
{/snippet}

{#snippet actions()}
  {#if strip?.kind === 'failed'}
    {#if action !== 'none'}{@render button(t(ACTION_WORDS[action]), act, { quiet: true })}{/if}
    {#if strip.failure.output && action !== 'output'}
      {@render button(t('git.strip.output'), showOutput)}
    {/if}
  {:else if strip?.kind === 'running'}
    {@const run = strip.run}
    {@render button(t('git.cancel'), () => void gitOps.cancel(run), {
      off: run.cancelled || run.id === null || !run.cancellable,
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

{#if strip}
  {#if look === 'strip'}
    <Strip
      {icon}
      {tone}
      {role}
      {actions}
      onclose={closes ? () => repo.dismiss() : undefined}
      data-git-strip={strip.kind}
    >
      {@render words()}
    </Strip>
  {:else}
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
{/if}
