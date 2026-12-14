<script module lang="ts">
  // The Settings window (the app's SettingsWindow): its menu of sections and the page of the one
  // that is open, over the dev mocks of the approved picture, as the window has it over the app.
  // Each story opens it at a section.
  import { defineMeta } from '@storybook/svelte-vite';
  import SettingsWindow from '$lib/components/settings/SettingsWindow.svelte';

  const { Story } = defineMeta({
    title: 'App/Settings & accounts/SettingsWindow',
    component: SettingsWindow,
    parameters: {
      frame: 'bare',
      covers: ['$lib/components/settings/SettingsNav.svelte'],
    },
  });

  const at = (section: string, flags = '') => ({ mocks: `ref,open:working,settings:${section}${flags}` });
</script>

<Story name="General" parameters={at('general')}><SettingsWindow /></Story>
<Story name="Appearance" parameters={at('appearance')}><SettingsWindow /></Story>
<Story name="Keyboard" parameters={at('keyboard')}><SettingsWindow /></Story>
<Story name="AI accounts" parameters={at('aiAccounts')}><SettingsWindow /></Story>
<Story name="Projects" parameters={at('projects')}><SettingsWindow /></Story>
<Story name="Tools" parameters={at('tools')}><SettingsWindow /></Story>
<Story name="Permissions" parameters={at('permissions')}><SettingsWindow /></Story>
<Story name="Editor and terminal" parameters={at('editor')}><SettingsWindow /></Story>
<Story name="Browser" parameters={at('browser')}><SettingsWindow /></Story>
<Story name="Browser profiles" parameters={at('browserProfiles')}><SettingsWindow /></Story>
<Story name="About" parameters={at('about')}><SettingsWindow /></Story>
<Story name="A row a link asked for" parameters={at('general=checklist')}><SettingsWindow /></Story>
<Story name="Settings last until the app closes" parameters={at('general', ',settings-memory')}>
  <SettingsWindow />
</Story>
