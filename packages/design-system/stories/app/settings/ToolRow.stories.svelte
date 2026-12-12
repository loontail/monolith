<script module lang="ts">
  // A row of Settings > Tools (the app's ToolRow): a server, a skill, a plugin or a hook, whose it is,
  // its switch and its menu. Over the dev mocks' rows of the first account: on, off, locked by the
  // organization, a switch whose change failed, its menu open.
  import { defineMeta } from '@storybook/svelte-vite';
  import ToolRow from '$lib/components/settings/tools/ToolRow.svelte';
  import { tools } from '$lib/stores';
  import Card from './Card.svelte';
  import { CLICK, pressOn } from './press';
  import { opened, rowOf } from './tools';

  const { Story } = defineMeta({
    title: 'App/Settings & accounts/ToolRow',
    component: ToolRow,
    parameters: {
      mocks: 'ref',
      setup: async () => {
        await opened();
        return {};
      },
    },
  });
</script>

{#snippet rows()}
  {@const all = tools.view?.rows ?? []}
  <Card label="Tools">
    {#each all as row (row.id)}<ToolRow {row} rows={all} />{/each}
  </Card>
{/snippet}

<Story name="Every kind" template={rows} />
<Story name="Locked by the organization" parameters={{ mocks: 'ref,stools-locked' }} template={rows} />
<Story
  name="A change that failed"
  parameters={{
    mocks: 'ref,stools-set-fails',
    setup: async () => {
      await opened();
      await tools.set(rowOf('skill:pdf'), false, CLICK);
      return {};
    },
  }}
  template={rows}
/>
<Story
  name="Its menu"
  play={pressOn('[data-tool-row="plugin:issue-kit"] button[aria-haspopup="menu"]')}
  template={rows}
/>
