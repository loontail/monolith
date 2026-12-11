<script module lang="ts">
  // The menu of Find's Author chip (FindAuthors): the authors, the chosen ones first, then those
  // with the most commits under the other conditions, each with its count; a field that finds one;
  // Me under them. Open beside the Filters menu, as Find has it; none chosen, and one.
  import { defineMeta } from '@storybook/svelte-vite';
  import FindAuthors from '$lib/components/git/find/FindAuthors.svelte';
  import FindChip from '$lib/components/git/find/FindChip.svelte';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { User } from '../../../src/icons';
  import { atlas, follow } from './atlas';
  import FindFilters from './FindFilters.svelte';

  const read =
    (then: (repo: RepoState) => void = () => {}) =>
    async () => {
      const repo = await atlas('tab');
      repo.find.open(false);
      then(repo);
      await follow(repo);
      return { repo };
    };

  const { Story } = defineMeta({
    title: 'App/Git/FindAuthors',
    component: FindAuthors,
    render: template,
    parameters: { mocks: 'ref', setup: read() },
  });
</script>

{#snippet template(_args: Record<string, never>, { loaded }: { loaded: Record<string, unknown> })}
  {@const repo = loaded.repo as RepoState}
  <FindFilters>
    <FindChip id="author" icon={User} label="Author" open>
      <FindAuthors {repo} />
    </FindChip>
  </FindFilters>
{/snippet}

<Story name="None chosen" />
<Story
  name="One chosen"
  parameters={{
    setup: read((repo) => {
      const kim = repo.graph.commits.find((c) => c.author.name === 'Kim')?.author;
      if (kim) repo.find.byAuthor(kim.name, kim.email);
    }),
  }}
/>
<Story name="Thirty-two months of authors" parameters={{ mocks: 'ref,git-history' }} />
