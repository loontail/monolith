<script module lang="ts">
  // What a checkout is in the middle of (OpBanner), at the top of its commit panel: the merge or the
  // rebase, the commit it stopped at, the files still in conflict, and the ways out (Abort, and Skip
  // of a rebase's step). As the Changes panel has it, on its 16 px line.
  import { defineMeta } from '@storybook/svelte-vite';
  import OpBanner from '$lib/components/git/OpBanner.svelte';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { atlas } from './atlas';
  import Sheet from './Sheet.svelte';

  const { Story } = defineMeta({
    title: 'App/Git/OpBanner',
    component: OpBanner,
    render: template,
    parameters: {
      frame: 'bare',
      mocks: 'ref,git-conflict',
      setup: async () => ({ repo: await atlas('panel', false) }),
    },
  });
</script>

{#snippet template(_args: Record<string, never>, { loaded }: { loaded: Record<string, unknown> })}
  <Sheet width={392} padded>
    <OpBanner repo={loaded.repo as RepoState} />
  </Sheet>
{/snippet}

<Story name="A merge with conflicts" />
<Story name="A rebase with conflicts" parameters={{ mocks: 'ref,git-rebase' }} />
