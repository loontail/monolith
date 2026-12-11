<script module lang="ts">
  // The menu of a name at a commit of the graph (TipMenu), as a right click on its pill opens it: the
  // ref's own menu (RefMenu) for the branch, remote branch, worktree's branch or tag the pill is of.
  import { defineMeta } from '@storybook/svelte-vite';
  import TipMenu from '$lib/components/git/TipMenu.svelte';
  import type { Tip, TipKind } from '$lib/git/api';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { ATLAS, atlas } from './atlas';
  import OpenMenu from './OpenMenu.svelte';

  const tip = (kind: TipKind) => async () => {
    const repo = await atlas('tab');
    const tips = repo.refs?.tips ?? [];
    return { repo, tip: tips.find((t) => t.kind === kind) ?? tips[0] };
  };

  const { Story } = defineMeta({
    title: 'App/Git/TipMenu',
    component: TipMenu,
    render: template,
    parameters: { mocks: 'ref', setup: tip('head') },
  });
</script>

{#snippet template(_args: Record<string, never>, { loaded }: { loaded: Record<string, unknown> })}
  {@const shown = loaded.tip as Tip}
  <div class="h-[640px]">
    <OpenMenu label={shown.name}>
      <TipMenu projectId={ATLAS} repo={loaded.repo as RepoState} tip={shown} at={shown.oid} />
    </OpenMenu>
  </div>
{/snippet}

<Story name="HEAD's branch" />
<Story name="A local branch" parameters={{ setup: tip('local') }} />
<Story name="A worktree's branch" parameters={{ setup: tip('worktree') }} />
<Story name="A remote branch" parameters={{ setup: tip('remote') }} />
<Story name="A tag" parameters={{ setup: tip('tag') }} />
