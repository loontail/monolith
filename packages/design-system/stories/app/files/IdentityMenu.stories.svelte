<script module lang="ts">
  // The profile a browser tab browses as (the app's IdentityMenu), opened from the bar over the dev
  // mocks of the approved picture: the profiles and Private; only Private where the profiles are not
  // known; the bar's compact form in a narrow tab.
  import { defineMeta } from '@storybook/svelte-vite';
  import BrowserTab from '$lib/components/browser/BrowserTab.svelte';
  import { openOnBar } from './browser';
  import Sheet from './Sheet.svelte';
  import { browserSetup, type TabContext } from './tabs';

  const { Story } = defineMeta({
    title: 'App/Files & viewers/IdentityMenu',
    render: template,
    parameters: {
      frame: 'bare',
      mocks: 'ref',
      setup: browserSetup('localhost:5173'),
      covers: ['$lib/components/browser/IdentityMenu.svelte'],
    },
    play: openOnBar('[data-browser-identity]', '[role="menu"]'),
  });
</script>

{#snippet template(args: { width?: number }, context: TabContext)}
  <Sheet width={args.width}><BrowserTab tab={context.loaded.tab} visible /></Sheet>
{/snippet}

<Story name="Profiles" />

<Story name="Only Private" parameters={{ mocks: 'ref,browser-none' }} />

<Story name="Narrow" args={{ width: 420 }} />
