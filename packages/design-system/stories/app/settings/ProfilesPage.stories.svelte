<script module lang="ts">
  // Settings > Browser profiles (the app's ProfilesPage): the browser's profiles, each with its mark,
  // its name and its data, renamed and added in place (the app's ProfileForm). Over the dev mocks:
  // every state of the profiles the mocks reach.
  import { defineMeta } from '@storybook/svelte-vite';
  import ProfilesPage from '$lib/components/settings/browser/ProfilesPage.svelte';
  import Pane from './Pane.svelte';
  import { pressOn } from './press';

  const { Story } = defineMeta({
    title: 'App/Settings & accounts/ProfilesPage',
    component: ProfilesPage,
    parameters: {
      frame: 'frame',
      mocks: 'ref',
      covers: ['$lib/components/settings/browser/ProfileForm.svelte'],
    },
  });
</script>

{#snippet page()}<Pane><ProfilesPage /></Pane>{/snippet}

<Story name="Profiles" template={page} />
<Story name="Narrow window" asChild><Pane narrow><ProfilesPage /></Pane></Story>
<Story name="The first alone" parameters={{ mocks: 'ref,browser-first' }} template={page} />
<Story name="Only Private" parameters={{ mocks: 'ref,browser-none' }} template={page} />
<Story name="Read for a while" parameters={{ mocks: 'ref,browser-slow' }} template={page} />
<Story
  name="A choice that cannot be stored"
  parameters={{ mocks: 'ref,browser-refuse' }}
  play={pressOn('[data-profile-keep]:not([aria-checked="true"])')}
  template={page}
/>
<Story name="A new profile" play={pressOn('[data-profile-add]')} template={page} />
<Story name="macOS" parameters={{ mocks: 'ref,os-mac' }} globals={{ os: 'macos' }} template={page} />
