<script module lang="ts">
  // The graph of a checkout (GraphView) under the Git tab's head: its ruled head of columns, a row a
  // commit (GraphRow) with its cell of lanes (GraphCell: LaneLines, LaneEdges), its names as pills
  // (GraphRefs, the line to the lane RefLink), the uncommitted changes on top; a run that Find hides
  // as a row of its own (GraphGap); the lanes' scroll under them where there are more than room
  // (GraphScroll). Every state of the history the dev mocks reach.
  import { defineMeta } from '@storybook/svelte-vite';
  import GraphView from '$lib/components/git/GraphView.svelte';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { ATLAS, atlas, commits, follow, mergeOf } from './atlas';
  import Sheet from './Sheet.svelte';

  const read =
    (then: (repo: RepoState) => void = () => {}) =>
    async () => {
      const repo = await atlas('tab');
      then(repo);
      if (repo.find.filtering) await follow(repo);
      return { repo };
    };

  const { Story } = defineMeta({
    title: 'App/Git/GraphView',
    component: GraphView,
    render: template,
    argTypes: { visible: { control: 'boolean' } },
    args: { visible: true },
    parameters: {
      frame: 'bare',
      mocks: 'ref',
      setup: read(),
      covers: [
        '$lib/components/git/GraphRow.svelte',
        '$lib/components/git/GraphCell.svelte',
        '$lib/components/git/GraphRefs.svelte',
        '$lib/components/git/GraphGap.svelte',
        '$lib/components/git/GraphScroll.svelte',
        '$lib/components/git/LaneLines.svelte',
        '$lib/components/git/LaneEdges.svelte',
        '$lib/components/git/RefLink.svelte',
      ],
    },
  });
</script>

{#snippet template(
  args: { visible?: boolean },
  { loaded, parameters }: { loaded: Record<string, unknown>; parameters: Record<string, unknown> },
)}
  <Sheet width={parameters.width as number | undefined}>
    <GraphView projectId={ATLAS} repo={loaded.repo as RepoState} visible={args.visible ?? true} />
  </Sheet>
{/snippet}

<Story name="The reference" />
<Story name="A commit selected" parameters={{ setup: read((repo) => repo.show(commits(repo)[2] ?? '')) }} />
<Story
  name="A merge selected"
  parameters={{ setup: read((repo) => repo.show(mergeOf(repo) ?? commits(repo)[0] ?? '')) }}
/>
<Story
  name="Several selected"
  parameters={{
    setup: read((repo) => {
      const ids = commits(repo).slice(1, 4);
      repo.select({ kind: 'commits', ids, id: ids[0] ?? '', anchor: ids[0] ?? '' });
    }),
  }}
/>
<Story
  name="Find lights what it keeps"
  parameters={{ setup: read((repo) => repo.find.searchText('merge')) }}
/>
<Story
  name="Find hides the rest"
  parameters={{
    setup: read((repo) => {
      repo.find.hide = true;
      repo.find.searchText('merge');
    }),
  }}
/>
<Story name="Fourteen lanes" parameters={{ mocks: 'ref,git-lanes' }} />
<Story name="Fourteen lanes, narrow" parameters={{ mocks: 'ref,git-lanes', width: 520 }} />
<Story name="Thirty-two months" parameters={{ mocks: 'ref,git-history' }} />
<Story name="Twenty thousand commits" parameters={{ mocks: 'ref,git-big' }} />
<Story name="An agent's merge" parameters={{ mocks: 'ref,git-merge-agent' }} />
<Story name="Many names" parameters={{ mocks: 'ref,git-refs-many' }} />
<Story name="A stash of a branch gone" parameters={{ mocks: 'ref,git-stash-orphan' }} />
<Story name="Nothing to commit" parameters={{ mocks: 'ref,git-clean' }} />
<Story name="A merge with conflicts" parameters={{ mocks: 'ref,git-conflict' }} />
<Story name="On its way" parameters={{ mocks: 'ref,git-graph-load' }} />
<Story name="Cannot be read" parameters={{ mocks: 'ref,git-graph-failed' }} />
<Story
  name="A push runs on its pill"
  parameters={{ mocks: 'ref,git-running', setup: read((repo) => repo.push()) }}
/>
<Story
  name="A pull runs in its cloud"
  parameters={{ mocks: 'ref,git-running,git-behind', setup: read((repo) => repo.pull()) }}
/>
<Story
  name="A fetch brought two commits"
  parameters={{ mocks: 'ref,git-fetch-brings', setup: read((repo) => repo.fetch()) }}
/>
<Story
  name="A push failed at its pill"
  parameters={{ mocks: 'ref,git-error:behind', setup: read((repo) => repo.push()) }}
/>
