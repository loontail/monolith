<script module lang="ts">
  // Settings > Browser (the app's BrowserPage): the search engine, what each site was allowed or
  // denied (the app's SiteRules), and each profile's data. Over the dev mocks: every state of the
  // browser the mocks reach.
  import { defineMeta } from '@storybook/svelte-vite';
  import BrowserPage from '$lib/components/settings/browser/BrowserPage.svelte';
  import Pane from './Pane.svelte';
  import { forgetAnswers } from './sites';

  const { Story } = defineMeta({
    title: 'App/Settings & accounts/BrowserPage',
    component: BrowserPage,
    parameters: {
      frame: 'frame',
      mocks: 'ref',
      covers: ['$lib/components/settings/browser/SiteRules.svelte'],
    },
  });
</script>

{#snippet page()}<Pane><BrowserPage /></Pane>{/snippet}

<Story name="Browser" template={page} />
<Story name="Narrow window" asChild><Pane narrow><BrowserPage /></Pane></Story>
<Story name="A site denied" parameters={{ mocks: '' }} template={page} />
<Story
  name="No site answers"
  parameters={{
    setup: async () => {
      await forgetAnswers();
      return {};
    },
  }}
  template={page}
/>
<Story name="Read for a while" parameters={{ mocks: 'ref,browser-slow' }} template={page} />
<Story name="Nothing can be stored" parameters={{ mocks: 'ref,browser-refuse' }} template={page} />
<Story name="The status cannot be read" parameters={{ mocks: 'ref,browser-unread' }} template={page} />
<Story name="Only Private" parameters={{ mocks: 'ref,browser-none' }} template={page} />
<Story name="Open pages keep a change" parameters={{ mocks: 'ref,browser-stale' }} template={page} />
<Story name="No engine for pages" parameters={{ mocks: 'ref,browser-off' }} template={page} />
<Story name="macOS" parameters={{ mocks: 'ref,os-mac' }} globals={{ os: 'macos' }} template={page} />
