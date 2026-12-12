<script module lang="ts">
  // The branches of Find (FindBranches): every local and remote branch, those in Solo first, then
  // HEAD's; a checked branch is in Solo. As the Branch chip's menu, under the head's line, with a
  // field of its own: none in Solo, one, hundreds of branches. As the list `branch:` opens at the
  // caret in Find's field, what follows the word finding a row.
  import { defineMeta } from '@storybook/svelte-vite';
  import FindBranches from '$lib/components/git/find/FindBranches.svelte';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { Branch } from '../../../src/icons';
  import { finding, soloHunks, typeIn } from './find';
  import FindHead from './FindHead.svelte';
  import FindMenu from './FindMenu.svelte';

  const { Story } = defineMeta({
    title: 'App/Git/FindBranches',
    component: FindBranches,
    render: template,
    parameters: { mocks: 'ref', setup: finding() },
  });
</script>

{#snippet template(_args: Record<string, never>, { loaded }: { loaded: Record<string, unknown> })}
  {@const repo = loaded.repo as RepoState}
  <FindMenu id="branch" label="Branch" icon={Branch} value={repo.focus ? 'task/git-hunks' : ''}>
    <FindBranches {repo} />
  </FindMenu>
{/snippet}

{#snippet typed(_args: Record<string, never>, { loaded }: { loaded: Record<string, unknown> })}
  <FindHead repo={loaded.repo as RepoState} />
{/snippet}

<Story name="None in Solo" />
<Story name="One in Solo" parameters={{ setup: finding(soloHunks) }} />
<Story name="Hundreds of branches" parameters={{ mocks: 'ref,git-refs-many' }} />
<Story
  name="At the caret: branch:"
  parameters={{ frame: 'bare' }}
  template={typed}
  play={typeIn('branch:')}
/>
<Story
  name="At the caret: branch: and a name"
  parameters={{ frame: 'bare' }}
  template={typed}
  play={typeIn('branch:task')}
/>
