<script lang="ts">
  // The Changes window, one in every place of the right column: the uncommitted changes of a checkout
  // and the commit at its foot. Beside a chat, a file or a document it shows the chats' checkout (see
  // checkout.svelte.ts); a row opens its file's Diff in a tab, what runs is said over the changes, and
  // the window hosts the New branch popover a notice of it asks for. Inside Git it shows the tab's
  // checkout: a row's diff takes the graph's place, and what runs and the popover are the tab's. The
  // branch and the sync are Git's (its toolbar); pushing and publishing stay here as the commit
  // button's Commit and push and Commit and publish. Another checkout: the one that shows stays for a
  // moment (`GRACE_MS`), then a spinner in its place, until the other's state is read. Its head stands
  // over it (a glass head), so whatever it shows keeps the head's height free at its top.
  import { EmptyState, LoadingState, Overdue } from '@monolith/design-system';
  import { git } from '$lib/git';
  import { gitUi } from '$lib/git/ui.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { PanelContext } from '../../shell/registry';
  import GitState from '../GitState.svelte';
  import NewBranchPopover from '../NewBranchPopover.svelte';
  import WorkingPane from '../WorkingPane.svelte';
  import { ChangesCheckout } from './checkout.svelte';

  let { context }: { context: PanelContext } = $props();
  const t = i18n.t;

  const checkout = new ChangesCheckout(() => context);
  let projectId = $derived(checkout.projectId);
  $effect(() => {
    if (projectId) return git.attach(projectId);
  });

  let where = $derived(checkout.where);
  let view = $derived(checkout.view);
  let repo = $derived(checkout.repo);
  $effect(() => checkout.asked?.look(where));
  /** Another checkout is read past the moment: the one that showed gave way to its wait. */
  const switching = new Overdue(() => repo !== null && checkout.asked !== null && repo !== checkout.asked);

  /** Asked for beside a chat; inside Git the tab hosts it. */
  let request = $derived(
    where === 'panel' && gitUi.newBranch && gitUi.newBranch.repo === repo ? gitUi.newBranch : null,
  );
</script>

<!-- What stands in place of the changes, under the head. -->
{#snippet state()}
  {#if !projectId}
    <EmptyState text={t('git.state.noProject')} />
  {:else}
    <GitState {projectId} where="panel" view={view?.problem ? view : null} />
  {/if}
{/snippet}

{#if projectId && repo && switching.late}
  <div class="flex min-h-0 flex-1 flex-col pt-(--head-room)" data-git-panel-state>
    <LoadingState after={0} data-steady-late />
  </div>
{:else if projectId && repo}
  {#key repo.id + where}<WorkingPane {projectId} {repo} {where} />{/key}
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
  <div class="flex min-h-0 flex-1 flex-col overflow-y-auto pt-(--head-room)" data-git-panel-state>
    {@render state()}
  </div>
{/if}
