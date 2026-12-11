<script module lang="ts">
  // Find's window over the graph's rows (FindWindow): its field, the count of what it keeps, Aa and
  // .*, the arrows to the previous and next commit kept, its Filters (Author, Date, Branch, Only
  // matches) and ×. Open with nothing in it, text that keeps some commits, text that keeps none, a
  // filter by author, by date and by branch, while the commits are read, and too narrow for its words
  // (they go into Filters). The conditions are set as its menus set them.
  import { defineMeta } from '@storybook/svelte-vite';
  import FindWindow from '$lib/components/git/find/FindWindow.svelte';
  import type { Conditions } from '$lib/git/find';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { ATLAS, atlas, follow } from './atlas';
  import Sheet from './Sheet.svelte';

  const finding =
    (then: (repo: RepoState) => void = () => {}) =>
    async () => {
      const repo = await atlas('tab');
      repo.find.open(false);
      then(repo);
      await follow(repo);
      return { repo };
    };
  const set = (conditions: Partial<Conditions>) => finding((repo) => repo.find.set(conditions));
  const author = (repo: RepoState) => {
    const kim = repo.graph.commits.find((c) => c.author.name === 'Kim')?.author;
    if (kim) repo.find.byAuthor(kim.name, kim.email);
  };

  const { Story } = defineMeta({
    title: 'App/Git/FindWindow',
    component: FindWindow,
    render: template,
    args: { narrow: false },
    argTypes: {
      narrow: { control: 'boolean' },
    },
    parameters: { frame: 'bare', mocks: 'ref', setup: finding() },
  });
</script>

{#snippet template(
  args: { narrow?: boolean },
  { loaded, parameters }: { loaded: Record<string, unknown>; parameters: Record<string, unknown> },
)}
  <Sheet width={parameters.width as number | undefined}>
    <div class="relative flex-1">
      <FindWindow projectId={ATLAS} repo={loaded.repo as RepoState} narrow={args.narrow} />
    </div>
  </Sheet>
{/snippet}

<Story name="Open, nothing in it" />
<Story name="Text that keeps some" parameters={{ setup: set({ text: 'merge' }) }} />
<Story name="Text that keeps none" parameters={{ setup: set({ text: 'no such words' }) }} />
<Story name="By an author" parameters={{ setup: finding(author) }} />
<Story
  name="By a day"
  parameters={{ setup: finding((repo) => repo.find.toDay(repo.graph.commits[3]?.at ?? 0)) }}
/>
<Story
  name="By a branch"
  parameters={{
    setup: finding((repo) => void (repo.find.focus = { mode: 'solo', names: ['local task/git-hunks'] })),
  }}
/>
<Story
  name="The commits on their way"
  parameters={{ mocks: 'ref,git-filter-slow', setup: set({ text: 'merge' }) }}
/>
<Story name="Narrow" args={{ narrow: true }} parameters={{ width: 420, setup: set({ text: 'merge' }) }} />
