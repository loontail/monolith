<script module lang="ts">
  // The menu of a browser tab's page (the app's MoreMenu), opened from the bar over the dev mocks of
  // the approved picture: a page, and a site that does not answer.
  import { defineMeta } from '@storybook/svelte-vite';
  import BrowserTab from '$lib/components/browser/BrowserTab.svelte';
  import { openOnBar } from './browser';
  import Sheet from './Sheet.svelte';
  import { browserSetup, type TabContext } from './tabs';

  const { Story } = defineMeta({
    title: 'App/Files & viewers/MoreMenu',
    render: template,
    parameters: {
      frame: 'bare',
      mocks: 'ref',
      setup: browserSetup('localhost:5173'),
      covers: ['$lib/components/browser/MoreMenu.svelte'],
    },
    play: openOnBar('[data-browser-menu]', '[role="menu"]'),
  });
</script>

{#snippet template(args: { width?: number }, context: TabContext)}
  <Sheet width={args.width}><BrowserTab tab={context.loaded.tab} visible /></Sheet>
{/snippet}

<Story name="A page" />

<Story name="A site that does not answer" parameters={{ mocks: 'ref,browser-silent' }} />
