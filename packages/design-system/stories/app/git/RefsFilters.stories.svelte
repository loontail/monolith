<script module lang="ts">
  // Filters, the first tool of the Git tab's head (RefsFilters): its button (latched on while its
  // popover shows, its tooltip saying what filters the graph) and the popover of the refs
  // (RefsPanel) under it. Closed, open, and open while branches are in Solo.
  import { defineMeta } from '@storybook/svelte-vite';
  import RefsFilters from '$lib/components/git/RefsFilters.svelte';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { gitUi } from '$lib/git/ui.svelte';
  import { ATLAS, atlas } from './atlas';
  import Sheet from './Sheet.svelte';

  const read =
    (then: (repo: RepoState) => void = () => {}) =>
    async () => {
      const repo = await atlas('tab', false);
      then(repo);
      return { repo };
    };

  const { Story } = defineMeta({
    title: 'App/Git/RefsFilters',
    component: RefsFilters,
    render: template,
    parameters: { frame: 'bare', mocks: 'ref', setup: read((repo) => void (gitUi.refs = repo.id)) },
  });
</script>

{#snippet template(_args: Record<string, never>, { loaded }: { loaded: Record<string, unknown> })}
  <Sheet>
    <div class="flex h-bar shrink-0 items-center px-1.5" data-git-toolbar data-pane-head>
      <RefsFilters projectId={ATLAS} repo={loaded.repo as RepoState} />
    </div>
  </Sheet>
{/snippet}

<Story name="Open" />
<Story name="Closed" parameters={{ setup: read() }} />
<Story
  name="Open, a branch in Solo"
  parameters={{
    setup: read((repo) => {
      repo.focus = { mode: 'solo', names: ['local task/git-hunks'] };
      gitUi.refs = repo.id;
    }),
  }}
/>
