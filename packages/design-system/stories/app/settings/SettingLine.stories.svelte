<script module lang="ts">
  // The row of one setting (the app's SettingLine): its name, a second line, and its control, which
  // is the caller's; a change the settings could not keep says why in the second line, in red.
  import { defineMeta } from '@storybook/svelte-vite';
  import SettingLine from '$lib/components/settings/SettingLine.svelte';
  import { settings } from '$lib/stores';
  import Button from '../../../src/Button.svelte';
  import Card from './Card.svelte';

  const { Story } = defineMeta({
    title: 'App/Settings & accounts/SettingLine',
    component: SettingLine,
    parameters: { mocks: 'ref' },
  });
</script>

<Story name="Lines" asChild>
  <Card label="Editor and terminal">
    <SettingLine setting="terminal.defaultShell" row="plain" label="Shell">
      <Button variant="outline" size="sm">PowerShell</Button>
    </SettingLine>
    <SettingLine
      setting="terminal.defaultShell"
      row="detail"
      label="Shell"
      detail="The terminal's program, for new terminals"
    >
      <Button variant="outline" size="sm">PowerShell</Button>
    </SettingLine>
    <SettingLine
      setting="terminal.defaultShell"
      row="long"
      label="A label long enough to wrap where the card is narrow, as a translation can be"
      detail="And a second line as long, which wraps under it and never runs under the control at its end"
    >
      <Button variant="outline" size="sm">PowerShell</Button>
    </SettingLine>
  </Card>
</Story>

<Story
  name="Not saved"
  asChild
  parameters={{
    mocks: 'ref,settings-refused',
    setup: async () => {
      await settings.set('git.backgroundFetch', !settings.get('git.backgroundFetch'));
      return {};
    },
  }}
>
  <Card label="Git">
    <SettingLine setting="git.backgroundFetch" row="refused" label="Fetch in the background">
      <Button variant="outline" size="sm">Change</Button>
    </SettingLine>
  </Card>
</Story>
