<script module lang="ts">
  // The menu of Find's Branch chip (FindBranches): every local and remote branch, those in Solo
  // first, then HEAD's; a field that finds one; a checked branch is in Solo. Open beside the Filters
  // menu, as Find has it: none checked, one, and hundreds of branches.
  import { defineMeta } from '@storybook/svelte-vite';
  import FindBranches from '$lib/components/git/find/FindBranches.svelte';
  import FindChip from '$lib/components/git/find/FindChip.svelte';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { Branch } from '../../../src/icons';
  import { atlas } from './atlas';
  import FindFilters from './FindFilters.svelte';

  const read =
    (then: (repo: RepoState) => void = () => {}) =>
    async () => {
      const repo = await atlas('tab', false);
      then(repo);
      return { repo };
    };

  const { Story } = defineMeta({
    title: 'App/Git/FindBranches',
    component: FindBranches,
    render: template,
    parameters: { mocks: 'ref', setup: read() },
  });
</script>

{#snippet template(_args: Record<string, never>, { loaded }: { loaded: Record<string, unknown> })}
  <FindFilters>
    <FindChip id="branch" icon={Branch} label="Branch" open>
      <FindBranches repo={loaded.repo as RepoState} />
    </FindChip>
  </FindFilters>
{/snippet}

<Story name="None in Solo" />
<Story
  name="One in Solo"
  parameters={{
    setup: read((repo) => void (repo.focus = { mode: 'solo', names: ['local task/git-hunks'] })),
  }}
/>
<Story name="Hundreds of branches" parameters={{ mocks: 'ref,git-refs-many' }} />
