<script module lang="ts">
  // What Find's field can be narrowed by (FindHint), under it while it is empty: Author, Date and
  // Branch, each with the word that sets it, then Only matches, a switch. Where the head is narrow, the
  // list the folded chip opens: what Author, Date and Branch are set to, Aa and .* as switches, and
  // Clear filters. In Find's row over the graph, the field focused: nothing set, Only matches on;
  // narrow with nothing set and with every filter set.
  import { defineMeta } from '@storybook/svelte-vite';
  import FindHint from '$lib/components/git/find/FindHint.svelte';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { byKim, finding, focusField, soloHunks } from './find';
  import FindHead from './FindHead.svelte';

  const { Story } = defineMeta({
    title: 'App/Git/FindHint',
    component: FindHint,
    render: template,
    parameters: { frame: 'bare', mocks: 'ref', setup: finding() },
    play: focusField,
  });

  const all = (repo: RepoState) => {
    byKim(repo);
    repo.find.set({ when: { kind: 'yesterday' }, cased: true });
    soloHunks(repo);
  };
</script>

{#snippet template(
  _args: Record<string, never>,
  { loaded, parameters }: { loaded: Record<string, unknown>; parameters: Record<string, unknown> },
)}
  <FindHead repo={loaded.repo as RepoState} width={parameters.width as number | undefined} />
{/snippet}

<Story name="Nothing set" />
<Story name="Only matches on" parameters={{ setup: finding((repo) => void (repo.find.hide = true)) }} />
<Story name="Narrow, nothing set" parameters={{ width: 480 }} />
<Story name="Narrow, every filter set" parameters={{ width: 480, setup: finding(all) }} />
