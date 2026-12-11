<script module lang="ts">
  // The menu of Find's Date chip (FindWhen): From and To where a date can be typed, over two months
  // of the calendar (a day without commits paler), and Rolling: times that move with today and its own
  // Last [n] [days, weeks, months]. Open beside the Filters menu, as Find has it: nothing set, a range
  // of days, a rolling time, over a long history.
  import { defineMeta } from '@storybook/svelte-vite';
  import FindChip from '$lib/components/git/find/FindChip.svelte';
  import FindWhen from '$lib/components/git/find/FindWhen.svelte';
  import type { When } from '$lib/git/find';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { Calendar } from '../../../src/icons';
  import { atlas, follow } from './atlas';
  import FindFilters from './FindFilters.svelte';

  const read =
    (when: (repo: RepoState) => When | null = () => null) =>
    async () => {
      const repo = await atlas('tab');
      const set = when(repo);
      if (set) repo.find.set({ when: set });
      await follow(repo);
      return { repo };
    };

  const { Story } = defineMeta({
    title: 'App/Git/FindWhen',
    component: FindWhen,
    render: template,
    parameters: { mocks: 'ref,git-history', setup: read() },
  });
</script>

{#snippet template(_args: Record<string, never>, { loaded }: { loaded: Record<string, unknown> })}
  <FindFilters>
    <FindChip id="date" icon={Calendar} label="Date" width="content" open>
      <FindWhen repo={loaded.repo as RepoState} ondone={() => {}} />
    </FindChip>
  </FindFilters>
{/snippet}

<Story name="Nothing set" />
<Story
  name="A day"
  parameters={{
    setup: read((repo) => {
      repo.find.toDay(repo.graph.commits[5]?.at ?? 0);
      return null;
    }),
  }}
/>
<Story name="Only the atlas' two days" parameters={{ mocks: 'ref' }} />
