<script module lang="ts">
  // What a project's new worktrees get (the app's ProjectWorktreeCard): the files they copy and the
  // command they run with their first chat, each edited in its dialog. Over the dev mocks: set,
  // nothing, and not read (while it is read the card takes no room).
  import { defineMeta } from '@storybook/svelte-vite';
  import ProjectWorktreeCard from '$lib/components/settings/projects/ProjectWorktreeCard.svelte';
  import { app } from '$lib/stores';

  const { Story } = defineMeta({
    title: 'App/Settings & accounts/ProjectWorktreeCard',
    component: ProjectWorktreeCard,
    parameters: { mocks: 'ref' },
  });
</script>

{#snippet part(id = 'atlas')}
  {@const project = app.projects.find((p) => p.id === id)}
  <div class="max-w-doc">
    {#if project}<ProjectWorktreeCard {project} />{/if}
  </div>
{/snippet}

<Story name="Copies and runs" asChild>{@render part()}</Story>
<Story name="Nothing" asChild parameters={{ mocks: 'ref,worktree-setup-none' }}>{@render part()}</Story>
<Story name="Not read" asChild parameters={{ mocks: 'ref,worktree-setup-failed' }}>{@render part()}</Story>
