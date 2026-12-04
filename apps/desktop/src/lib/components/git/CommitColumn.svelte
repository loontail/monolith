<script lang="ts">
  // The Git tab's right pane, an island of its own beside the graph's (`island`), else, very
  // narrow, under the graph in its island: the uncommitted changes, a commit, several or a stash, as
  // the graph and the refs select it, under a head that says which ("Changes", "Commit", "Stash", "3
  // commits") and holds the sync tools, over the Commit they follow. What it showed stays while a
  // commit, a stash or the files of several picked are read, and they take its place at once, from
  // the top (Steady). Its head shows a line at its foot while what is under it is scrolled
  // (`scrollEdge`).
  import { Bar, Held, Island, Steady } from '$lib/components/ui';
  import type { RepoState, Selection } from '$lib/git/repo.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import CommitDetails from './CommitDetails.svelte';
  import CommitsSummary, { readSeveral, severalRead } from './CommitsSummary.svelte';
  import { commitState } from './commitState';
  import StashDetails from './StashDetails.svelte';
  import SyncTools from './SyncTools.svelte';
  import WorkingPane from './WorkingPane.svelte';

  let {
    projectId,
    repo,
    island = false,
  }: {
    projectId: string;
    repo: RepoState;
    /** It is an island of its own beside the graph's (else a pane under the graph in its island). */
    island?: boolean;
  } = $props();
  const t = i18n.t;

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

  let selection = $derived(shown.value?.selection ?? null);
  let title = $derived.by(() => {
    switch (selection?.kind) {
      case 'commit':
        return t('git.details.title');
      case 'stash':
        return t('git.stash.title');
      case 'commits':
        return t('git.several.title', { n: selection.ids.length });
      default:
        return t('git.files.changes');
    }
  });
  /**
   * The pane shows a main button of its own that can run, a Commit or a stash's Pop: the sync action
   * that is due is the quieter one then, so one main button shows.
   */
  let main = $derived.by(() => {
    if (repo.detail === null) return false;
    if (selection === null || selection.kind === 'work') return commitState(repo).off === undefined;
    if (selection.kind !== 'stash') return false;
    const oid = selection.oid;
    const kept = repo.refs?.stashes.some((s) => s.oid === oid) ?? false;
    return kept && repo.detail.op === null && !repo.busy('index');
  });
</script>

{#snippet pane()}
  <!-- A filled word button at its end ends where the pane's content does, 16 px in; icons keep 8,
       their own room makes up the rest (`ends`, SyncTools). -->
  <!-- Over what it shows, each a scroller that keeps its height free at its top (a glass head). -->
  <Bar inset="panel" ends over {title} data-measure="git-column-head" data-git-column-head>
    <span class="min-w-0 flex-1"></span>
    <SyncTools {projectId} {repo} {main} />
  </Bar>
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
{/snippet}

{#if island}
  <Island class="w-(--git-column,364px) shrink-0" data-measure="git-commits" data-git-column data-pane>
    {@render pane()}
  </Island>
{:else}
  <!-- Under the graph in its island, a line between them. -->
  <div
    class="relative flex h-[45%] min-h-0 w-full shrink-0 flex-col border-t border-line"
    data-measure="git-commits"
    data-git-column
    data-pane
  >
    {@render pane()}
  </div>
{/if}
