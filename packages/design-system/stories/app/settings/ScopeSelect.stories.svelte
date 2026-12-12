<script module lang="ts">
  // Where an added server, skill, plugin or hook goes (the app's ScopeSelect), in Add of Settings >
  // Tools: every project of the account, one project, or one project shared through its repository.
  // Over the dev mocks' projects: closed, open, shared places, off.
  import { defineMeta } from '@storybook/svelte-vite';
  import ScopeSelect from '$lib/components/settings/tools/add/ScopeSelect.svelte';
  import { ALL, type Place } from '$lib/tools/add.svelte';
  import Card from './Card.svelte';
  import { pressOn } from './press';

  const { Story } = defineMeta({
    title: 'App/Settings & accounts/ScopeSelect',
    component: ScopeSelect,
    parameters: { mocks: 'ref' },
  });

  let place = $state<Place>(ALL);
  const pick = (next: Place) => (place = next);
</script>

<Story name="Every project" asChild><Card><ScopeSelect value={place} onchange={pick} /></Card></Story>
<Story name="One project" asChild>
  <Card><ScopeSelect value={{ kind: 'project', projectId: 'atlas' }} onchange={pick} /></Card>
</Story>
<Story name="Shared through the repository" asChild>
  <Card><ScopeSelect value={{ kind: 'shared', projectId: 'atlas' }} shared onchange={pick} /></Card>
</Story>
<Story name="Off" asChild><Card><ScopeSelect value={place} disabled onchange={pick} /></Card></Story>
<Story name="Open" asChild play={pressOn('[data-tools-scope] button')}>
  <div class="h-[420px]"><Card><ScopeSelect value={place} shared onchange={pick} /></Card></div>
</Story>
