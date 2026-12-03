<script lang="ts">
  // The Git tab's right column: the uncommitted changes, a commit, several
  // or a stash, as the graph and the refs select it. What it showed stays while a commit, a stash or
  // the files of several picked are read, and they take its place at once, from the top (Steady).
  import { Held, Steady } from '$lib/components/ui';
  import type { RepoState, Selection } from '$lib/git/repo.svelte';
  import CommitDetails from './CommitDetails.svelte';
  import CommitsSummary, { readSeveral, severalRead } from './CommitsSummary.svelte';
  import StashDetails from './StashDetails.svelte';
  import WorkingPane from './WorkingPane.svelte';

  let { projectId, repo }: { projectId: string; repo: RepoState } = $props();

  /** What the column shows: the selection, once what it shows of it was read. */
  const shown = new Held<{ repo: RepoState; selection: Selection }>(() => {
    const selection = repo.selection;
    if (selection.kind === 'commits') return severalRead(repo, selection.ids) ? { repo, selection } : null;
    const id = selection.kind === 'commit' ? selection.id : selection.kind === 'stash' ? selection.oid : null;
    if (id === null) return { repo, selection };
    // A stash that is gone says so at once.
    if (selection.kind === 'stash' && !repo.refs?.stashes.some((s) => s.oid === id))
      return { repo, selection };
    const read = repo.commitOf(id);
    return read?.view || read?.error ? { repo, selection } : null;
  });
  $effect(() => {
    const { selection } = repo;
    if (selection.kind === 'commit') repo.readCommit(selection.id);
    else if (selection.kind === 'stash') repo.readCommit(selection.oid);
    else if (selection.kind === 'commits') readSeveral(repo, selection.ids);
  });
</script>

<div
  class="flex min-h-0 w-(--git-column,364px) shrink-0 flex-col border-l border-line surface-ground @max-[560px]/content:h-[45%] @max-[560px]/content:w-full @max-[560px]/content:border-t @max-[560px]/content:border-l-0"
  data-measure="git-commits"
  data-git-column
>
  <Steady of={shown}>
    {#snippet children({ repo: at, selection })}
      {#if selection.kind === 'commit'}
        {#key selection.id}<CommitDetails {projectId} repo={at} id={selection.id} />{/key}
      {:else if selection.kind === 'commits'}
        <CommitsSummary {projectId} repo={at} ids={selection.ids} />
      {:else if selection.kind === 'stash'}
        {#key selection.oid}<StashDetails {projectId} repo={at} oid={selection.oid} />{/key}
      {:else}
        <WorkingPane {projectId} repo={at} where="tab" />
      {/if}
    {/snippet}
  </Steady>
</div>
