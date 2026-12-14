<script module lang="ts">
  // Find in page (the app's FindStrip), the strip under the browser's bar as Ctrl+F opens it, over
  // the dev mocks of the approved picture: what is found and where ("2 of 2"), and nothing found.
  import { defineMeta } from '@storybook/svelte-vite';
  import BrowserTab from '$lib/components/browser/BrowserTab.svelte';
  import { find, keys, pause } from './play';
  import Sheet from './Sheet.svelte';
  import { browserSetup, type TabContext } from './tabs';

  const { Story } = defineMeta({
    title: 'App/Files & viewers/FindStrip',
    render: template,
    parameters: {
      frame: 'bare',
      mocks: 'ref',
      setup: browserSetup('localhost:5173'),
      covers: ['$lib/components/browser/FindStrip.svelte'],
    },
  });

  /** Ctrl+F, `words`, Enter. */
  const findIn = (words: string) => async () => {
    await pause(900);
    await keys('{Control>}f{/Control}');
    await find('[data-browser-find-text]');
    await keys(words);
    await pause(500);
    await keys('{Enter}');
    await pause(400);
  };
</script>

{#snippet template(args: { width?: number }, context: TabContext)}
  <Sheet width={args.width}><BrowserTab tab={context.loaded.tab} visible /></Sheet>
{/snippet}

<Story name="Found" play={findIn('running')} />

<Story name="Nothing found" play={findIn('running not there')} />

<Story name="Narrow" args={{ width: 420 }} play={findIn('running')} />
