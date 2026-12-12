<script module lang="ts">
  // A project's Git profile in Settings > Projects (the app's ProjectGitCard): the profile its
  // repository uses, its menu of the others. Over the dev mocks of the approved picture.
  import { defineMeta } from '@storybook/svelte-vite';
  import ProjectGitCard from '$lib/components/settings/projects/ProjectGitCard.svelte';
  import { app } from '$lib/stores';

  const { Story } = defineMeta({
    title: 'App/Settings & accounts/ProjectGitCard',
    component: ProjectGitCard,
    parameters: { mocks: 'ref' },
  });
</script>

{#snippet part(id = 'atlas')}
  {@const project = app.projects.find((p) => p.id === id)}
  <div class="max-w-doc">
    {#if project}<ProjectGitCard {project} />{/if}
  </div>
{/snippet}

<Story name="atlas" asChild>{@render part()}</Story>
<Story name="loontail-launcher" asChild>{@render part('loontail-launcher')}</Story>
<Story name="billing-api" asChild>{@render part('billing-api')}</Story>
