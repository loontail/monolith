<script module lang="ts">
  // A note under the browser's bar (the app's NoteStrip), over the dev mocks of the approved picture:
  // an address the browser here does not open, typed over a page, with the system browser offered.
  import { defineMeta } from '@storybook/svelte-vite';
  import BrowserTab from '$lib/components/browser/BrowserTab.svelte';
  import { click, find, keys, pause } from './play';
  import Sheet from './Sheet.svelte';
  import { browserSetup, type TabContext } from './tabs';

  const { Story } = defineMeta({
    title: 'App/Files & viewers/NoteStrip',
    render: template,
    parameters: {
      frame: 'bare',
      mocks: 'ref',
      setup: browserSetup('localhost:5173'),
      covers: ['$lib/components/browser/NoteStrip.svelte'],
    },
    play: async () => {
      await pause(900);
      await click('[data-browser-address]');
      await keys('{Control>}a{/Control}claude.ai{Enter}');
      await find('[data-browser-note]');
      await pause(300);
    },
  });
</script>

{#snippet template(args: { width?: number }, context: TabContext)}
  <Sheet width={args.width}><BrowserTab tab={context.loaded.tab} visible /></Sheet>
{/snippet}

<Story name="An address not opened here" />

<Story name="Narrow" args={{ width: 420 }} />
