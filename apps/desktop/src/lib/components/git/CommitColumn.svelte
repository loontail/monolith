<script lang="ts">
  // The Git tab's right column: the uncommitted changes, a commit, several
  // or a stash, as the graph and the refs select it.
  import type { RepoState } from '$lib/git/repo.svelte';
  import CommitDetails from './CommitDetails.svelte';
  import CommitsSummary from './CommitsSummary.svelte';
  import StashDetails from './StashDetails.svelte';
  import WorkingPane from './WorkingPane.svelte';

  let { projectId, repo }: { projectId: string; repo: RepoState } = $props();

  let selection = $derived(repo.selection);
</script>

<div
  class="flex min-h-0 w-(--git-column,364px) shrink-0 flex-col border-l border-line surface-ground @max-[560px]/content:h-[45%] @max-[560px]/content:w-full @max-[560px]/content:border-t @max-[560px]/content:border-l-0"
  data-measure="git-commits"
  data-git-column
>
  {#if selection.kind === 'commit'}
    {#key selection.id}<CommitDetails {projectId} {repo} id={selection.id} />{/key}
  {:else if selection.kind === 'commits'}
    <CommitsSummary {projectId} {repo} ids={selection.ids} />
  {:else if selection.kind === 'stash'}
    {#key selection.oid}<StashDetails {projectId} {repo} oid={selection.oid} />{/key}
  {:else}
    <WorkingPane {projectId} {repo} where="tab" />
  {/if}
</div>
