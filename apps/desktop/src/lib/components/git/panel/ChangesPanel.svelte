<script lang="ts">
  // The Changes panel: the real state of the project's repository, whatever
  // chat is open; of a chat in a worktree that worktree, as beside New chat the worktree its draft
  // picked. The repository and the branch are chosen over it, and Pull and Push stand beside them.
  // Another checkout (picked, or of another chat): the one that shows stays until the other's state
  // is read.
  import { Button, CutText, EmptyState, Spinner, Tip } from '$lib/components/ui';
  import { Branch, FolderGit2, Git } from '$lib/components/ui/icons';
  import { visibleText } from '$lib/cards/visibleText';
  import { git, gitOps } from '$lib/git';
  import type { LocalRef } from '$lib/git/api';
  import { OnScreen } from '$lib/git/onScreen.svelte';
  import { checkOut } from '$lib/git/open';
  import type { RunningOp } from '$lib/git/ops.svelte';
  import { toolsOf } from '$lib/git/tools';
  import { gitUi } from '$lib/git/ui.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { PanelContext } from '../../shell/registry';
  import BranchMenu from '../BranchMenu.svelte';
  import GitState from '../GitState.svelte';
  import NewBranchPopover from '../NewBranchPopover.svelte';
  import RepoMenu from '../RepoMenu.svelte';
  import WorkingPane from '../WorkingPane.svelte';

  let { context }: { context: PanelContext } = $props();
  const t = i18n.t;

  let projectId = $derived(context.projectId);
  $effect(() => {
    if (projectId) return git.attach(projectId);
  });

  let chat = $derived(context.checkout ?? context.chat);
  let view = $derived(projectId ? git.view(projectId, 'panel', chat) : null);
  /** The checkout asked for: it is read, and shows once its state is here. */
  let asked = $derived(projectId ? git.shown(projectId, 'panel', chat) : null);
  const onScreen = new OnScreen(() => asked, 'panel');
  let repo = $derived(onScreen.repo);
  $effect(() => asked?.look('panel'));

  let worktree = $derived(projectId ? git.worktreeOf(projectId, chat) : null);
  let several = $derived(projectId ? git.repositories(projectId).length > 1 || worktree !== null : false);
  /** The checkout on screen as it is listed: its name and kind are over it. */
  let listed = $derived(repo?.view ?? view);
  let name = $derived(projectId && listed ? visibleText(git.nameOf(projectId, listed)) : '');

  let branchButton = $state<HTMLButtonElement | null>(null);
  let branches = $state(false);
  let request = $derived(gitUi.newBranch && gitUi.newBranch.repo === repo ? gitUi.newBranch : null);

  let tools = $derived(
    repo ? toolsOf({ name, detail: repo.detail, refs: repo.refs, pull: gitUi.pull }) : null,
  );
  let remotes = $derived((repo?.detail?.remotes.length ?? 0) > 0);

  function stop(run: RunningOp | null) {
    if (run) void gitOps.cancel(run);
  }

  function pickBranch(branch: LocalRef) {
    if (repo && projectId && !branch.current) checkOut(projectId, repo, branch.name);
  }
</script>

{#snippet tool(id: 'pull' | 'push' | 'publish', label: string, run: RunningOp | null, act: () => void)}
  {@const state = tools?.[id]}
  <Tip text={run ? t('git.cancel') : (state?.tip ?? '')} off={!run && state?.why !== undefined}>
    {#snippet children({ props })}
      <Button
        {...props}
        leading={run ? spinner : undefined}
        variant={state?.hot ? 'quiet' : 'ghost'}
        size="sm"
        why={run ? undefined : state?.why}
        disabled={state === undefined || (run === null && repo?.busy(id === 'pull' ? 'both' : 'net'))}
        aria-busy={run !== null}
        onclick={(e: MouseEvent) => {
          if (!run) act();
          else if (e.detail <= 1) stop(run);
        }}
        data-git-panel-tool={id}
      >
        {label}
      </Button>
    {/snippet}
  </Tip>
{/snippet}

{#snippet spinner()}<Spinner />{/snippet}

{#if !projectId}
  <EmptyState text={t('git.state.noProject')} />
{:else}
  {#if several || repo}
    <div
      class="flex h-[34px] shrink-0 items-center gap-0.5 pt-2 pr-3.5 pl-[5px]"
      data-measure="git-px-top"
      data-git-panel-top
    >
      {#if several}
        <RepoMenu {projectId} where="panel" {chat} offset={4} alignOffset={9}>
          {#snippet trigger({ props })}
            <!-- At rest under its open menu, as drawn (chr). -->
            <Button
              {...props}
              variant="ghost"
              size="sm"
              icon={listed?.kind === 'worktree' ? FolderGit2 : Git}
              chevron
              steady
              class="max-w-[150px] min-w-0 shrink"
              data-git-repository
            >
              <CutText text={name} tip />
            </Button>
          {/snippet}
        </RepoMenu>
      {/if}
      {#if repo}
        <Button
          bind:ref={branchButton}
          variant="ghost"
          size="sm"
          icon={Branch}
          chevron
          steady
          class="max-w-[150px] min-w-0 shrink"
          aria-haspopup="dialog"
          aria-expanded={branches}
          aria-label="{t('git.branch')}: {repo.head?.label ?? ''}"
          onclick={() => (branches = !branches)}
          data-git-branch
        >
          <CutText text={visibleText(repo.head?.label ?? '')} tip />
        </Button>
        <BranchMenu
          {repo}
          mode="switch"
          bind:open={branches}
          anchor={branchButton}
          onpick={pickBranch}
          onremote={(remote, branch) => repo.switchTo({ kind: 'remote', remote, name: branch })}
          oncreate={(branch) => void repo.branch(branch)}
        />
        <span class="min-w-0 flex-1"></span>
        {#if repo.detail && !remotes}
          {@render tool('publish', t('git.panel.publish'), repo.runs('remoteCreate'), () => repo.publish())}
        {:else if repo.detail}
          {@render tool('pull', t('git.panel.pull'), repo.runs('pull'), () => repo.pull())}
          {@render tool('push', t('git.panel.push'), repo.runs('push', 'forcePush'), () => repo.push())}
        {/if}
      {/if}
    </div>
  {/if}
  {#if repo}
    {#key repo.id}<WorkingPane {projectId} {repo} where="panel" />{/key}
    {#if request}
      {@const asked = request}
      <NewBranchPopover
        repo={asked.repo}
        start={asked.start}
        from={asked.from}
        anchor={asked.anchor}
        bind:open={
          () => true,
          (on) => {
            if (!on) gitUi.newBranch = null;
          }
        }
      />
    {/if}
  {:else}
    <GitState {projectId} where="panel" view={view?.problem ? view : null} />
  {/if}
{/if}
