<script module lang="ts">
  // A project's page in Settings > Projects (the app's ProjectDetail), apart from the list, in the
  // page that holds it there: its head (its mark, its name that renames in place, its folder, its
  // menu), its cards, its trust and its folders. Over the dev mocks of the approved picture.
  import { defineMeta } from '@storybook/svelte-vite';
  import SettingsPage from '$lib/components/settings/SettingsPage.svelte';
  import ProjectDetail from '$lib/components/settings/projects/ProjectDetail.svelte';
  import { app } from '$lib/stores';
  import Pane from './Pane.svelte';
  import { pressOn } from './press';

  const { Story } = defineMeta({
    title: 'App/Settings & accounts/ProjectDetail',
    component: ProjectDetail,
    parameters: { frame: 'frame', mocks: 'ref' },
  });
</script>

{#snippet part(id = 'atlas')}
  {@const project = app.projects.find((p) => p.id === id)}
  <Pane>
    <SettingsPage>
      <div class="grid grid-cols-[minmax(0,1fr)] gap-page-gap">
        {#if project}<ProjectDetail {project} />{/if}
      </div>
    </SettingsPage>
  </Pane>
{/snippet}

<Story name="atlas" asChild>{@render part()}</Story>
<Story name="billing-api" asChild>{@render part('billing-api')}</Story>
<Story name="Its menu" asChild play={pressOn('[data-detail-head] button[aria-haspopup="menu"]')}>
  {@render part()}
</Story>
<Story name="Its folder was moved" asChild parameters={{ mocks: 'ref,proj-missing' }}>{@render part()}</Story>
<Story name="Not trusted" asChild parameters={{ mocks: 'ref,proj-untrusted' }}>{@render part()}</Story>
<Story name="Folders of its own" asChild parameters={{ mocks: 'ref,proj-folders' }}>{@render part()}</Story>
<Story name="A folder of another user" asChild parameters={{ mocks: 'ref,git-trusted-folder' }}>
  {@render part()}
</Story>
