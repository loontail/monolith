<script module lang="ts">
  // The times `date:` opens at the caret in Find's field (FindDates): Today, Yesterday, the last 7 and
  // 30 days, this year, since the last tag; a day or a number of days as typed after the word; Any
  // time while a time is set; Pick days, which opens the Date chip's calendar. In Find's row over the
  // graph: the word alone, a time set, a day typed ("nov 9"), a number of days ("14"), words that
  // find no row, and over a long history.
  import { defineMeta } from '@storybook/svelte-vite';
  import FindDates from '$lib/components/git/find/FindDates.svelte';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { finding, typeIn } from './find';
  import FindHead from './FindHead.svelte';

  const { Story } = defineMeta({
    title: 'App/Git/FindDates',
    component: FindDates,
    render: template,
    parameters: { frame: 'bare', mocks: 'ref', setup: finding() },
  });
</script>

{#snippet template(_args: Record<string, never>, { loaded }: { loaded: Record<string, unknown> })}
  <FindHead repo={loaded.repo as RepoState} />
{/snippet}

<Story name="The word alone" play={typeIn('date:')} />
<Story
  name="A time set"
  parameters={{ setup: finding((repo) => repo.find.set({ when: { kind: 'today' } })) }}
  play={typeIn('date:')}
/>
<Story name="A day typed" play={typeIn('date:nov 9')} />
<Story name="A number of days" play={typeIn('date:14')} />
<Story name="Words that find no row" play={typeIn('date:zzz')} />
<Story name="Over a long history" parameters={{ mocks: 'ref,git-history' }} play={typeIn('date:')} />
