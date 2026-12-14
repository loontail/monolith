<script module lang="ts">
  // The authors of Find (FindAuthors): the chosen ones first, then those with the most commits under
  // the other conditions, each with its count. As the Author chip's menu, under the head's line, with
  // a field of its own and Me under them: none chosen, one, thirty-two months of authors. As the list
  // `author:` or `@` opens at the caret in Find's field, what follows the word finding a row.
  import { defineMeta } from '@storybook/svelte-vite';
  import FindAuthors from '$lib/components/git/find/FindAuthors.svelte';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { User } from '../../../src/icons';
  import { byKim, finding, typeIn } from './find';
  import FindHead from './FindHead.svelte';
  import FindMenu from './FindMenu.svelte';

  const { Story } = defineMeta({
    title: 'App/Git/FindAuthors',
    component: FindAuthors,
    render: template,
    parameters: { mocks: 'ref', setup: finding() },
  });
</script>

{#snippet template(_args: Record<string, never>, { loaded }: { loaded: Record<string, unknown> })}
  {@const repo = loaded.repo as RepoState}
  <FindMenu
    id="author"
    label="Author"
    icon={User}
    value={repo.find.conditions.authors.map((a) => a.name).join(', ')}
  >
    <FindAuthors {repo} />
  </FindMenu>
{/snippet}

{#snippet typed(_args: Record<string, never>, { loaded }: { loaded: Record<string, unknown> })}
  <FindHead repo={loaded.repo as RepoState} />
{/snippet}

<Story name="None chosen" />
<Story name="One chosen" parameters={{ setup: finding(byKim) }} />
<Story name="Thirty-two months of authors" parameters={{ mocks: 'ref,git-history' }} />
<Story
  name="At the caret: author:"
  parameters={{ frame: 'bare' }}
  template={typed}
  play={typeIn('author:')}
/>
<Story
  name="At the caret: @ and a name"
  parameters={{ frame: 'bare' }}
  template={typed}
  play={typeIn('@ki')}
/>
<Story
  name="At the caret: nobody by that name"
  parameters={{ frame: 'bare' }}
  template={typed}
  play={typeIn('author:zzz')}
/>
