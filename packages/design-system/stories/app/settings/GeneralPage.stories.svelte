<script module lang="ts">
  // Settings > General (the app's GeneralPage): the window, the notifications, the chats and Git,
  // over the dev mocks of the approved picture, in the island of the window's page.
  import { defineMeta } from '@storybook/svelte-vite';
  import GeneralPage from '$lib/components/settings/general/GeneralPage.svelte';
  import Pane from './Pane.svelte';

  const { Story } = defineMeta({
    title: 'App/Settings & accounts/GeneralPage',
    component: GeneralPage,
    parameters: {
      frame: 'frame',
      mocks: 'ref',
      covers: [
        '$lib/components/settings/SettingsPage.svelte',
        '$lib/components/settings/general/WindowRows.svelte',
        '$lib/components/settings/general/NotifyRows.svelte',
        '$lib/components/settings/MemoryNote.svelte',
      ],
    },
  });
</script>

<Story name="General">
  {#snippet template()}<Pane><GeneralPage /></Pane>{/snippet}
</Story>

<Story name="Narrow window">
  {#snippet template()}<Pane narrow><GeneralPage /></Pane>{/snippet}
</Story>

<Story name="Settings last until the app closes" parameters={{ mocks: 'ref,settings-memory' }}>
  {#snippet template()}<Pane><GeneralPage /></Pane>{/snippet}
</Story>

<Story name="Claude Code is too old for a switch" parameters={{ mocks: 'ref,no-thinking-display' }}>
  {#snippet template()}<Pane><GeneralPage /></Pane>{/snippet}
</Story>

<Story name="Claude Code is not installed" parameters={{ mocks: 'ref,cli-missing' }}>
  {#snippet template()}<Pane><GeneralPage /></Pane>{/snippet}
</Story>

<Story name="Opens when Windows starts" parameters={{ mocks: 'ref,autostart-on' }}>
  {#snippet template()}<Pane><GeneralPage /></Pane>{/snippet}
</Story>

<Story name="Windows' own start switch is off" parameters={{ mocks: 'ref,autostart-blocked' }}>
  {#snippet template()}<Pane><GeneralPage /></Pane>{/snippet}
</Story>

<Story name="Windows refuses the start entry" parameters={{ mocks: 'ref,autostart-refused' }}>
  {#snippet template()}<Pane><GeneralPage /></Pane>{/snippet}
</Story>

<Story name="Notifications held back by Windows" parameters={{ mocks: 'ref,notify-off' }}>
  {#snippet template()}<Pane><GeneralPage /></Pane>{/snippet}
</Story>

<Story name="No notifications in this build" parameters={{ mocks: 'ref,notify-unsupported' }}>
  {#snippet template()}<Pane><GeneralPage /></Pane>{/snippet}
</Story>

<Story name="macOS" parameters={{ mocks: 'ref,os-mac' }} globals={{ os: 'macos' }}>
  {#snippet template()}<Pane><GeneralPage /></Pane>{/snippet}
</Story>
