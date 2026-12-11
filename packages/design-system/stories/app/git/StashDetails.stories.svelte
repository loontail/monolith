<script module lang="ts">
  // A stash in Commit details (StashDetails): its message, when and on what it was made, its ways
  // (Apply, Pop, a branch of it, Drop) and its files (CommitFiles). One made on HEAD, one made on a
  // commit of a branch deleted since.
  import { defineMeta } from '@storybook/svelte-vite';
  import StashDetails from '$lib/components/git/StashDetails.svelte';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { ATLAS, atlas } from './atlas';
  import Sheet from './Sheet.svelte';

  const stash = (index: number) => async () => {
    const repo = await atlas('tab');
    const oid = repo.refs?.stashes[index]?.oid ?? repo.refs?.stashes[0]?.oid ?? '';
    repo.select({ kind: 'stash', oid });
    return { repo, oid };
  };

  const { Story } = defineMeta({
    title: 'App/Git/StashDetails',
    component: StashDetails,
    render: template,
    parameters: { frame: 'bare', mocks: 'ref', setup: stash(0) },
  });
</script>

{#snippet template(_args: Record<string, never>, { loaded }: { loaded: Record<string, unknown> })}
  <Sheet width={392}>
    <div class="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <StashDetails projectId={ATLAS} repo={loaded.repo as RepoState} oid={loaded.oid as string} />
    </div>
  </Sheet>
{/snippet}

<Story name="A stash" />
<Story name="Made on HEAD" parameters={{ mocks: 'ref,git-stash-head' }} />
<Story name="Of a branch gone since" parameters={{ mocks: 'ref,git-stash-orphan', setup: stash(1) }} />
