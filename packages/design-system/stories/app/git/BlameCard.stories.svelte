<script module lang="ts">
  // The card of a line's commit in Blame (BlameCard): its author (AuthorMark), when, its summary and
  // hash, and the way to it in the Git tab, 320 wide, hung at the line's "who" cell. A commit of the
  // atlas' history, one of a long summary, and a line not committed yet.
  import { defineMeta } from '@storybook/svelte-vite';
  import BlameCard from '$lib/components/git/BlameCard.svelte';
  import type { BlameCommit } from '$lib/git/api';
  import type { RepoState } from '$lib/git/repo.svelte';
  import Anchored from './Anchored.svelte';
  import { atlas } from './atlas';

  const blamed =
    (index: number, change: Partial<BlameCommit> = {}) =>
    async () => {
      const repo = await atlas('tab');
      const c = repo.graph.commits.filter((c) => !c.stash)[index];
      const commit: BlameCommit = {
        id: c?.id ?? '',
        author: c?.author ?? { name: 'Sam', email: 'sam@example.com' },
        time: c?.at ?? 0,
        summary: c?.subject ?? '',
        uncommitted: false,
        ...change,
      };
      return { repo, commit };
    };

  const { Story } = defineMeta({
    title: 'App/Git/BlameCard',
    component: BlameCard,
    render: template,
    parameters: { mocks: 'ref', setup: blamed(2) },
  });
</script>

{#snippet template(_args: Record<string, never>, { loaded }: { loaded: Record<string, unknown> })}
  <Anchored label="Sam · 1 h">
    {#snippet children(anchor)}
      <BlameCard
        repoId={(loaded.repo as RepoState).id}
        commit={loaded.commit as BlameCommit}
        {anchor}
        open
        focus={false}
      />
    {/snippet}
  </Anchored>
{/snippet}

<Story name="A commit" />
<Story
  name="A long summary"
  parameters={{
    setup: blamed(4, {
      summary:
        'Commit box keeps the draft across restarts, and the author it was written as, until it is committed or cleared',
    }),
  }}
/>
<Story name="Not committed yet" parameters={{ setup: blamed(0, { uncommitted: true }) }} />
