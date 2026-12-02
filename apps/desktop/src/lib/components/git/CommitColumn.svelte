<script lang="ts">
  // The Git tab's right column: the uncommitted changes, a commit, several
  // or a stash, as the graph and the refs select it. A commit or a stash that is not read yet is one
  // spinner in the middle of the column, in place of all of it.
  import { LoadingState } from '$lib/components/ui';
  import type { RepoState } from '$lib/git/repo.svelte';
  import CommitDetails from './CommitDetails.svelte';
  import CommitsSummary from './CommitsSummary.svelte';
  import StashDetails from './StashDetails.svelte';
  import WorkingPane from './WorkingPane.svelte';

  let { projectId, repo }: { projectId: string; repo: RepoState } = $props();

  let selection = $derived(repo.selection);
  /** The commit or the stash that is selected, as it was read so far. */
  let one = $derived.by(() => {
    if (selection.kind === 'commit') return { id: selection.id, stash: false };
    if (selection.kind === 'stash') return { id: selection.oid, stash: true };
    return null;
  });
  $effect(() => {
    if (one) repo.readCommit(one.id);
  });
  let unread = $derived.by(() => {
    if (!one) return false;
    const read = repo.commitOf(one.id);
    // A stash that is gone says so at once.
    if (one.stash && !repo.refs?.stashes.some((s) => s.oid === one.id)) return false;
    return !read?.view && !read?.error;
  });
</script>

<div
  class="flex min-h-0 w-(--git-column,364px) shrink-0 flex-col border-l border-line surface-ground @max-[560px]/content:h-[45%] @max-[560px]/content:w-full @max-[560px]/content:border-t @max-[560px]/content:border-l-0"
  data-measure="git-commits"
  data-git-column
>
  {#if unread}
    <LoadingState data-git-column-reading={one?.id} />
  {:else if selection.kind === 'commit'}
    {#key selection.id}<CommitDetails {projectId} {repo} id={selection.id} />{/key}
  {:else if selection.kind === 'commits'}
    <CommitsSummary {projectId} {repo} ids={selection.ids} />
  {:else if selection.kind === 'stash'}
    {#key selection.oid}<StashDetails {projectId} {repo} oid={selection.oid} />{/key}
  {:else}
    <WorkingPane {projectId} {repo} where="tab" />
  {/if}
</div>
