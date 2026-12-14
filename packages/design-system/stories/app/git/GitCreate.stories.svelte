<script module lang="ts">
  // The Git tab of a project whose folder has no repository (GitCreate): Create repository, Clone
  // into this folder…, and under them how it will be made, open: its first branch, the user's own
  // `init.defaultBranch` until another name is typed. Over the dev mocks without a repository.
  import { defineMeta } from '@storybook/svelte-vite';
  import GitCreate from '$lib/components/git/GitCreate.svelte';
  import { git } from '$lib/git';
  import { ATLAS } from './atlas';
  import Sheet from './Sheet.svelte';

  const { Story } = defineMeta({
    title: 'App/Git/GitCreate',
    component: GitCreate,
    render: template,
    parameters: {
      frame: 'bare',
      mocks: 'ref,git-none',
      setup: async () => {
        await git.ensure(ATLAS);
        return {};
      },
    },
  });
</script>

{#snippet template(_args: Record<string, never>, { parameters }: { parameters: Record<string, unknown> })}
  <Sheet width={parameters.width as number | undefined}>
    <div class="flex min-h-0 flex-1 flex-col"><GitCreate projectId={ATLAS} /></div>
  </Sheet>
{/snippet}

<Story name="No repository yet" />
<Story name="Narrow" parameters={{ width: 480 }} />
