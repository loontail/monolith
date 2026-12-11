<script module lang="ts">
  // Git's Commit details in the right column (CommitPane, the column's pane, and CommitColumn under
  // its own head): what the graph selects, a commit (CommitDetails), several (CommitsSummary) or a
  // stash (StashDetails), the head's name of it and its ⋯ menu. Beside the Git tab, as the window
  // has them.
  import { defineMeta } from '@storybook/svelte-vite';
  import CommitColumn from '$lib/components/git/CommitColumn.svelte';
  import CommitPane from '$lib/components/git/CommitPane.svelte';
  import GitTab from '$lib/components/git/GitTab.svelte';
  import { panelContext } from '$lib/components/shell/panel';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { gitUi } from '$lib/git/ui.svelte';
  import type { TabRef } from '$lib/layout/strip';
  import { layout } from '$lib/stores';
  import { ATLAS, atlas, commits, mergeOf } from './atlas';
  import Column from './Column.svelte';
  import GitWindow from './GitWindow.svelte';

  /** The tab, its graph's selection made by `pick`, as a click on a row makes it. */
  const picked = (pick: (repo: RepoState) => void) => async () => {
    const repo = await atlas('tab');
    pick(repo);
    gitUi.aimed = repo.id;
    return { repo, tab: layout.active, context: panelContext() };
  };
  const severalOf = (repo: RepoState) => {
    const ids = commits(repo).slice(1, 4);
    repo.select({ kind: 'commits', ids, id: ids[0] ?? '', anchor: ids[0] ?? '' });
  };

  const { Story } = defineMeta({
    title: 'App/Git/CommitColumn',
    component: CommitColumn,
    render: template,
    parameters: {
      frame: 'bare',
      mocks: 'ref',
      setup: picked((repo) => repo.show(commits(repo)[0] ?? '')),
    },
  });
</script>

{#snippet template(
  _args: Record<string, never>,
  { loaded, parameters }: { loaded: Record<string, unknown>; parameters: Record<string, unknown> },
)}
  <GitWindow>
    {#if parameters.tab}
      <div class="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden surface-sheet" data-island>
        <GitTab tab={loaded.tab as TabRef} visible />
      </div>
      <Column title="Commit details" own>
        <CommitPane context={loaded.context as ReturnType<typeof panelContext>} />
      </Column>
    {:else}
      <div class="flex-1 surface-sheet" data-island></div>
      <Column title="Commit details" own>
        <CommitColumn projectId={ATLAS} repo={loaded.repo as RepoState} />
      </Column>
    {/if}
  </GitWindow>
{/snippet}

<Story name="A commit" />
<Story name="Beside the Git tab" parameters={{ tab: true }} />
<Story name="A merge" parameters={{ setup: picked((repo) => repo.show(mergeOf(repo) ?? '')) }} />
<Story name="Several commits" parameters={{ setup: picked(severalOf) }} />
<Story
  name="A stash"
  parameters={{
    setup: picked((repo) => repo.select({ kind: 'stash', oid: repo.refs?.stashes[0]?.oid ?? '' })),
  }}
/>
<Story
  name="An agent's merge"
  parameters={{ mocks: 'ref,git-merge-agent', setup: picked((repo) => repo.show(mergeOf(repo) ?? '')) }}
/>
<Story
  name="Slow to read"
  parameters={{ mocks: 'ref,slow', setup: picked((repo) => repo.show(commits(repo)[3] ?? '')) }}
/>
