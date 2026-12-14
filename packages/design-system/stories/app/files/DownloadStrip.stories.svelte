<script module lang="ts">
  // Downloads in strips under the browser's bar (the app's DownloadStrip), over the dev mocks of the
  // approved picture: one being saved with its hairline, one done and one failed (three at most,
  // newest first); a download that asks where to go, and one that could run a program.
  import { defineMeta } from '@storybook/svelte-vite';
  import BrowserTab from '$lib/components/browser/BrowserTab.svelte';
  import { find, pause } from './play';
  import Sheet from './Sheet.svelte';
  import { browserSetup, type TabContext } from './tabs';

  const { Story } = defineMeta({
    title: 'App/Files & viewers/DownloadStrip',
    render: template,
    parameters: {
      frame: 'bare',
      setup: browserSetup('localhost:5173'),
      covers: ['$lib/components/browser/DownloadStrip.svelte'],
    },
  });
</script>

{#snippet template(args: { width?: number }, context: TabContext)}
  <Sheet width={args.width}><BrowserTab tab={context.loaded.tab} visible /></Sheet>
{/snippet}

<Story
  name="Saving, done and failed"
  parameters={{ mocks: 'ref,browser-download' }}
  play={async () => {
    await find('[data-browser-download="running"]');
    await pause(500);
  }}
/>

<Story name="Asks where to save" parameters={{ mocks: 'ref,browser-save' }} play={() => pause(1600)} />

<Story name="Could run a program" parameters={{ mocks: 'ref,browser-runs' }} play={() => pause(1600)} />

<Story
  name="Narrow"
  args={{ width: 420 }}
  parameters={{ mocks: 'ref,browser-download' }}
  play={async () => {
    await find('[data-browser-download="running"]');
    await pause(500);
  }}
/>
