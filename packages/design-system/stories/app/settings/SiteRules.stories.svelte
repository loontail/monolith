<script module lang="ts">
  // What each site was allowed or denied in the browser (the app's SiteRules), in Settings > Browser:
  // a row per site and profile with its cross. Over the dev mocks: answers, a site denied, none, read
  // for a while, not read, and a browser whose status cannot be read.
  import { defineMeta } from '@storybook/svelte-vite';
  import SiteRules from '$lib/components/settings/browser/SiteRules.svelte';
  import { browser } from '$lib/stores';
  import Card from './Card.svelte';
  import { forgetAnswers, readBrowser } from './sites';

  const { Story } = defineMeta({
    title: 'App/Settings & accounts/SiteRules',
    component: SiteRules,
    parameters: {
      mocks: 'ref',
      setup: async () => {
        await readBrowser();
        return {};
      },
    },
  });

  /** The status asked for and not waited for: it is still on its way when the story is drawn. */
  const asked = (flags: string) => ({
    mocks: `ref${flags}`,
    setup: () => {
      void browser.ensure();
      return {};
    },
  });
</script>

{#snippet rules()}<Card label="Allowed to sites"><SiteRules /></Card>{/snippet}

<Story name="Answers" template={rules} />
<Story name="A site denied" parameters={{ mocks: '' }} template={rules} />
<Story
  name="None"
  parameters={{
    setup: async () => {
      await forgetAnswers();
      return {};
    },
  }}
  template={rules}
/>
<Story name="Read for a while" parameters={asked(',browser-slow')} template={rules} />
<Story name="Not read" parameters={{ mocks: 'ref,browser-refuse' }} template={rules} />
<Story name="The status cannot be read" parameters={{ mocks: 'ref,browser-unread' }} template={rules} />
