<script module lang="ts">
  // The folders of other Windows users Monolith's git may work in (the app's ForeignFolderRow), in
  // the Trust card of a project's page in Settings > Projects, each with Remove. Over the dev mocks:
  // none (nothing shows), and one inside the project.
  import { defineMeta } from '@storybook/svelte-vite';
  import ForeignFolderRow from '$lib/components/settings/projects/ForeignFolderRow.svelte';
  import { app } from '$lib/stores';
  import Card from './Card.svelte';

  const { Story } = defineMeta({
    title: 'App/Settings & accounts/ForeignFolderRow',
    component: ForeignFolderRow,
    parameters: { mocks: 'ref' },
  });
</script>

{#snippet part()}
  {@const project = app.projects.find((p) => p.id === 'atlas')}
  <Card label="Trust">
    {#if project}<ForeignFolderRow {project} />{/if}
  </Card>
{/snippet}

<Story name="None" template={part} />
<Story name="A folder of another user" parameters={{ mocks: 'ref,git-trusted-folder' }} template={part} />
