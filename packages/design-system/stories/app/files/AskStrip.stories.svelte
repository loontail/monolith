<script module lang="ts">
  // What a page asks, in a strip under the browser's bar (the app's AskStrip), over the dev mocks of
  // the approved picture: a site asks for the camera, the page's own prompt with an answer to type,
  // its own question, and its question before it is left. Only the user's click answers.
  import { defineMeta } from '@storybook/svelte-vite';
  import BrowserTab from '$lib/components/browser/BrowserTab.svelte';
  import { find, pause } from './play';
  import Sheet from './Sheet.svelte';
  import { browserSetup, type TabContext } from './tabs';

  const { Story } = defineMeta({
    title: 'App/Files & viewers/AskStrip',
    render: template,
    parameters: {
      frame: 'bare',
      setup: browserSetup('localhost:5173'),
      covers: ['$lib/components/browser/AskStrip.svelte'],
    },
  });

  /** The strip of `kind` is on screen. */
  const asked = (kind: string) => async () => {
    await find(`[data-browser-prompt="${kind}"]`);
    await pause(700);
  };
</script>

{#snippet template(args: { width?: number }, context: TabContext)}
  <Sheet width={args.width}><BrowserTab tab={context.loaded.tab} visible /></Sheet>
{/snippet}

<Story name="A site asks for the camera" parameters={{ mocks: 'ref,browser-ask' }} play={() => pause(1600)} />

<Story name="The page's prompt" parameters={{ mocks: 'ref,browser-dialog' }} play={asked('prompt')} />

<Story name="The page's question" parameters={{ mocks: 'ref,browser-confirm' }} play={() => pause(1600)} />

<Story name="Before it is left" parameters={{ mocks: 'ref,browser-leave' }} play={asked('beforeUnload')} />

<Story
  name="Narrow"
  args={{ width: 420 }}
  parameters={{ mocks: 'ref,browser-dialog' }}
  play={asked('prompt')}
/>
