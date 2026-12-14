<script module lang="ts">
  // What a site may do (the app's SitePopover), opened from the mark at the start of the address
  // field over the dev mocks of the approved picture: a page on localhost; no answer can be read;
  // a narrow tab.
  import { defineMeta } from '@storybook/svelte-vite';
  import BrowserTab from '$lib/components/browser/BrowserTab.svelte';
  import { openOnBar } from './browser';
  import Sheet from './Sheet.svelte';
  import { browserSetup, type TabContext } from './tabs';

  const { Story } = defineMeta({
    title: 'App/Files & viewers/SitePopover',
    render: template,
    parameters: {
      frame: 'bare',
      mocks: 'ref',
      setup: browserSetup('localhost:5173'),
      covers: ['$lib/components/browser/SitePopover.svelte'],
    },
    play: openOnBar('[data-browser-site]', '[data-browser-site-popover]'),
  });
</script>

{#snippet template(args: { width?: number }, context: TabContext)}
  <Sheet width={args.width}><BrowserTab tab={context.loaded.tab} visible /></Sheet>
{/snippet}

<Story name="A page on localhost" />

<Story name="Nothing can be read" parameters={{ mocks: 'ref,browser-refuse' }} />

<Story name="Narrow" args={{ width: 420 }} />
