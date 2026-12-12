<script module lang="ts">
  // The menu of Find's Date chip (FindWhen): From and To where a date can be typed, over two months
  // of the calendar (a day without commits paler), and Rolling: times that move with today and its own
  // Last [n] [days, weeks, months]. Open under the head's line, as Find has it: nothing set, a range
  // of days, a rolling time, over a long history, and over the atlas' two days.
  import { defineMeta } from '@storybook/svelte-vite';
  import FindWhen from '$lib/components/git/find/FindWhen.svelte';
  import { whenChip } from '$lib/components/git/find/words';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { Calendar } from '../../../src/icons';
  import { finding } from './find';
  import FindMenu from './FindMenu.svelte';

  const { Story } = defineMeta({
    title: 'App/Git/FindWhen',
    component: FindWhen,
    render: template,
    parameters: { mocks: 'ref,git-history', setup: finding() },
  });
</script>

{#snippet template(_args: Record<string, never>, { loaded }: { loaded: Record<string, unknown> })}
  {@const repo = loaded.repo as RepoState}
  {@const when = repo.find.conditions.when}
  <FindMenu
    id="date"
    label="Date"
    icon={Calendar}
    width="content"
    value={when.kind === 'any' ? '' : whenChip(when)}
  >
    <FindWhen {repo} ondone={() => {}} />
  </FindMenu>
{/snippet}

<Story name="Nothing set" />
<Story
  name="A day"
  parameters={{ setup: finding((repo) => repo.find.toDay(repo.graph.commits[5]?.at ?? 0)) }}
/>
<Story
  name="A rolling time"
  parameters={{ setup: finding((repo) => repo.find.set({ when: { kind: 'last', n: 3, span: 'weeks' } })) }}
/>
<Story name="Only the atlas' two days" parameters={{ mocks: 'ref' }} />
