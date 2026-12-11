<script module lang="ts">
  // Settings > About (the app's AboutPage): the app and its updates, the programs it uses, its
  // folders and what is wrong with it, over the dev mocks: every state of an update, of the
  // programs (missing, too old, unusable, unread, read for a while) and of the folders.
  import { defineMeta } from '@storybook/svelte-vite';
  import AboutPage from '$lib/components/settings/AboutPage.svelte';
  import Pane from './Pane.svelte';

  const { Story } = defineMeta({
    title: 'App/Settings & accounts/AboutPage',
    component: AboutPage,
    parameters: {
      frame: 'frame',
      mocks: 'ref',
      covers: ['$lib/components/settings/Late.svelte'],
    },
  });
</script>

{#snippet page()}<Pane><AboutPage /></Pane>{/snippet}

<Story name="About" template={page} />
<Story name="Narrow window" asChild><Pane narrow><AboutPage /></Pane></Story>
<Story name="No update newer" parameters={{ mocks: 'ref,update-feed' }} template={page} />
<Story name="Update available" parameters={{ mocks: 'ref,update-available' }} template={page} />
<Story name="Update downloading" parameters={{ mocks: 'ref,update-downloading' }} template={page} />
<Story name="Update ready" parameters={{ mocks: 'ref,update-ready' }} template={page} />
<Story name="Update failed" parameters={{ mocks: 'ref,update-failed' }} template={page} />
<Story name="Update check gets no answer" parameters={{ mocks: 'ref,update-offline' }} template={page} />
<Story name="Programs missing" parameters={{ mocks: 'ref,about-missing' }} template={page} />
<Story name="Programs too old" parameters={{ mocks: 'ref,about-old' }} template={page} />
<Story name="Claude Code cannot start" parameters={{ mocks: 'ref,about-unusable' }} template={page} />
<Story name="Claude Code not installed" parameters={{ mocks: 'ref,cli-missing' }} template={page} />
<Story name="Programs not read" parameters={{ mocks: 'ref,about-failed' }} template={page} />
<Story name="Programs read for a while" parameters={{ mocks: 'ref,settings-slow' }} template={page} />
<Story name="Folders cannot be opened" parameters={{ mocks: 'ref,about-folders' }} template={page} />
<Story name="Problems" parameters={{ mocks: 'ref,about-problems' }} template={page} />
<Story
  name="macOS"
  parameters={{ mocks: 'ref,os-mac,update-dmg' }}
  globals={{ os: 'macos' }}
  template={page}
/>
