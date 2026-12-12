<script module lang="ts">
  // A project's browser profile in Settings > Projects (the app's ProjectBrowserCard): the profile its
  // new tabs open as, "Last used" or one of the browser's, picked in its menu. Over the dev mocks: the
  // profiles known, one chosen, the first alone, read for a while, and a status that cannot be read.
  import { defineMeta } from '@storybook/svelte-vite';
  import ProjectBrowserCard from '$lib/components/settings/projects/ProjectBrowserCard.svelte';
  import { app, browser } from '$lib/stores';
  import { pressOn } from './press';
  import { readBrowser } from './sites';

  const { Story } = defineMeta({
    title: 'App/Settings & accounts/ProjectBrowserCard',
    component: ProjectBrowserCard,
    parameters: { mocks: 'ref' },
  });

  const open = pressOn('[data-browser-profile-select]');
</script>

{#snippet part()}
  {@const project = app.projects.find((p) => p.id === 'atlas')}
  <div class="h-[360px] max-w-doc">
    {#if project}<ProjectBrowserCard {project} />{/if}
  </div>
{/snippet}

<Story name="Last used" template={part} />
<Story name="Its menu" play={open} template={part} />
<Story
  name="A profile chosen"
  parameters={{
    setup: async () => {
      await readBrowser();
      const work = browser.profiles.find((p) => p.label === 'Work');
      if (work) await browser.setProjectProfile('atlas', work.id);
      return {};
    },
  }}
  template={part}
/>
<Story
  name="The first profile alone"
  parameters={{ mocks: 'ref,browser-first' }}
  play={open}
  template={part}
/>
<Story name="Read for a while" parameters={{ mocks: 'ref,browser-slow' }} template={part} />
<Story name="The status cannot be read" parameters={{ mocks: 'ref,browser-unread' }} template={part} />
