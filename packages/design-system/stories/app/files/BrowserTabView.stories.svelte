<script module lang="ts">
  // A browser tab (the app's BrowserTab, which loads BrowserTabView): the bar (BrowserBar) with the
  // address field (AddressField), the profile and the menu, over the page, over the dev mocks of the
  // approved picture. The page itself is the engine's own view, which the window places over the
  // tab; here its place shows what the page is (PageState): a page, a new tab, a page that did not
  // load, the start guard refusing, a browser that does not answer; narrow, and macOS.
  import { defineMeta } from '@storybook/svelte-vite';
  import BrowserTab from '$lib/components/browser/BrowserTab.svelte';
  import { find, pause } from './play';
  import Sheet from './Sheet.svelte';
  import { browserSetup, type TabContext } from './tabs';

  const { Story } = defineMeta({
    title: 'App/Files & viewers/BrowserTabView',
    component: BrowserTab,
    render: template,
    parameters: {
      frame: 'bare',
      mocks: 'ref',
      setup: browserSetup('localhost:5173'),
      covers: [
        '$lib/components/browser/BrowserTabView.svelte',
        '$lib/components/browser/BrowserBar.svelte',
        '$lib/components/browser/AddressField.svelte',
        '$lib/components/browser/PageState.svelte',
      ],
    },
    play: () => pause(900),
  });
</script>

{#snippet template(args: { width?: number }, context: TabContext)}
  <Sheet width={args.width}><BrowserTab tab={context.loaded.tab} visible /></Sheet>
{/snippet}

<Story name="A page" />

<Story name="A new tab" parameters={{ setup: browserSetup(null) }} />

<!-- In the picture's world localhost:3000 does not answer. -->
<Story name="Did not load" parameters={{ setup: browserSetup('localhost:3000') }} />

<Story name="Refused at the start" parameters={{ mocks: 'ref,browser-guard' }} />

<Story
  name="The browser does not answer"
  parameters={{ mocks: 'ref,browser-unread', setup: browserSetup(null) }}
  play={async () => {
    await find('[data-browser-state="unread"]', 15_000);
    await pause(300);
  }}
/>

<Story name="Narrow" args={{ width: 420 }} />

<Story name="macOS" globals={{ os: 'macos' }} parameters={{ mocks: 'ref,os-mac' }} />
