<script module lang="ts">
  // The branch menu (BranchMenu): to switch (the head's Branch, Alt+B) its find line that also makes
  // a branch (+), the recent branches, the local and remote ones, each with its counts and its own
  // menu (RefMenu); to pick (Cherry-pick onto…) a list of local branches under a title. Hundreds of
  // branches, and none but HEAD's.
  import { defineMeta } from '@storybook/svelte-vite';
  import BranchMenu from '$lib/components/git/BranchMenu.svelte';
  import type { RepoState } from '$lib/git/repo.svelte';
  import Anchored from './Anchored.svelte';
  import { ATLAS, atlas } from './atlas';

  const { Story } = defineMeta({
    title: 'App/Git/BranchMenu',
    component: BranchMenu,
    render: template,
    args: { mode: 'switch' },
    argTypes: {
      mode: { control: 'inline-radio', options: ['switch', 'pick'] },
      title: { control: 'text' },
    },
    parameters: { mocks: 'ref', setup: async () => ({ repo: await atlas('tab', false) }) },
  });
</script>

{#snippet template(
  args: { mode: 'switch' | 'pick'; title?: string },
  { loaded }: { loaded: Record<string, unknown> },
)}
  <div class="h-[560px]">
    <Anchored label="main">
      {#snippet children(anchor)}
        <BranchMenu
          repo={loaded.repo as RepoState}
          mode={args.mode}
          title={args.title}
          projectId={args.mode === 'switch' ? ATLAS : undefined}
          {anchor}
          keep={anchor}
          open
          onpick={() => {}}
          onremote={() => {}}
          oncreate={() => {}}
        />
      {/snippet}
    </Anchored>
  </div>
{/snippet}

<Story name="Switch" />
<Story name="Pick a branch" args={{ mode: 'pick', title: 'Cherry-pick onto' }} />
<Story name="Hundreds of branches" parameters={{ mocks: 'ref,git-refs-many' }} />
<Story name="No commit yet" parameters={{ mocks: 'ref,git-unborn' }} />
<Story name="No remote" parameters={{ mocks: 'ref,git-local' }} />
