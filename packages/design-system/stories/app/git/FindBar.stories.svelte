<script module lang="ts">
  // Find in the Git tab (FindBar): the graph's head become its row, over the graph. Its magnifier, the
  // filters that are set as chips (FindToken), the words, the count, Aa and .*, then the previous and
  // the next, Only matches and ×. Open with nothing in it, the list of what narrows under the empty
  // field (FindHint), words that keep some commits and words that keep none (the count in red), Aa and
  // .* on, Only matches, each filter set as its chip and all three, a filter's word typed (its list
  // at the caret: FindAuthors, FindDates, FindBranches), the commits on their way; narrow, where the
  // chips fold into one with their number and Aa, .* and Only matches are rows of its list.
  import { defineMeta } from '@storybook/svelte-vite';
  import FindBar from '$lib/components/git/find/FindBar.svelte';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { byKim, finding, focusField, soloHunks, typeIn } from './find';
  import FindHead from './FindHead.svelte';

  const { Story } = defineMeta({
    title: 'App/Git/FindBar',
    component: FindBar,
    render: template,
    args: { narrow: undefined },
    argTypes: { narrow: { control: 'boolean' } },
    parameters: {
      frame: 'bare',
      mocks: 'ref',
      setup: finding(),
    },
  });

  const all = (repo: RepoState) => {
    byKim(repo);
    repo.find.set({ when: { kind: 'last', n: 7, span: 'days' } });
    soloHunks(repo);
  };
</script>

{#snippet template(
  args: { narrow?: boolean },
  { loaded, parameters }: { loaded: Record<string, unknown>; parameters: Record<string, unknown> },
)}
  <FindHead
    repo={loaded.repo as RepoState}
    width={parameters.width as number | undefined}
    narrow={args.narrow}
  />
{/snippet}

<Story name="Open, nothing in it" />
<Story name="What narrows, under the empty field" play={focusField} />
<Story
  name="Words that keep some"
  parameters={{ setup: finding((repo) => repo.find.set({ text: 'merge' })) }}
/>
<Story
  name="Words that keep none"
  parameters={{ setup: finding((repo) => repo.find.set({ text: 'no such words' })) }}
/>
<Story
  name="Aa and .* on"
  parameters={{ setup: finding((repo) => repo.find.set({ text: 'Merge|fix', cased: true, regex: true })) }}
/>
<Story
  name="Only matches"
  parameters={{
    setup: finding((repo) => {
      repo.find.hide = true;
      repo.find.set({ text: 'merge' });
    }),
  }}
/>
<Story name="By an author" parameters={{ setup: finding(byKim) }} />
<Story
  name="By a day"
  parameters={{ setup: finding((repo) => repo.find.toDay(repo.graph.commits[3]?.at ?? 0)) }}
/>
<Story name="By a branch alone" parameters={{ setup: finding(soloHunks) }} />
<Story
  name="Every filter and words"
  parameters={{ setup: finding((repo) => (all(repo), repo.find.set({ text: 'ring' }))) }}
/>
<Story name="Typing author:" play={typeIn('author:')} />
<Story name="Typing @ and a name" play={typeIn('@ki')} />
<Story name="Typing date:" play={typeIn('date:')} />
<Story name="Typing date: and a day" play={typeIn('date:nov 9')} />
<Story name="Typing date: and a number" play={typeIn('date:14')} />
<Story name="Typing branch:" play={typeIn('branch:task')} />
<Story
  name="The commits on their way"
  parameters={{ mocks: 'ref,git-filter-slow', setup: finding((repo) => repo.find.set({ text: 'merge' })) }}
/>
<Story
  name="Narrow"
  parameters={{ width: 480, setup: finding((repo) => repo.find.set({ text: 'merge' })) }}
/>
<Story name="Narrow, its filters folded" parameters={{ width: 480, setup: finding(all) }} />
<Story name="Narrow, the folded list" parameters={{ width: 480, setup: finding(all) }} play={focusField} />
