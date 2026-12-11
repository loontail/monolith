<script module lang="ts">
  // A setting that is on or off (the app's SettingSwitch), in a card of a Settings page, over the
  // dev mocks: on, off, off because what it needs is not there, focused by the keys, and a change the
  // settings could not keep (it goes back, and the second line says why).
  import { defineMeta } from '@storybook/svelte-vite';
  import SettingSwitch from '$lib/components/settings/SettingSwitch.svelte';
  import { settings } from '$lib/stores';
  import Card from './Card.svelte';

  const { Story } = defineMeta({
    title: 'App/Settings & accounts/SettingSwitch',
    component: SettingSwitch,
    parameters: { mocks: 'ref' },
    args: { setting: 'chat.checklist', row: 'checklist', label: 'Checklist' },
    render: template,
  });
</script>

{#snippet template(args: { setting: 'chat.checklist'; row: string; label: string; needs?: string })}
  <Card><SettingSwitch {...args} /></Card>
{/snippet}

<Story name="Playground" />

<Story
  name="States"
  asChild
  parameters={{ pseudo: { 'focus-visible': '[data-setting-row="focus"] [role=switch]' } }}
>
  <Card label="Chats">
    <SettingSwitch setting="chat.checklist" row="on" label="Checklist (on)" />
    <SettingSwitch setting="git.backgroundFetch" row="off" label="Fetch in the background (off)" />
    <SettingSwitch
      setting="chat.thinkingSummaries"
      row="needs"
      label="Thinking summaries"
      needs="Needs Claude Code 2.1.0 or newer"
    />
    <SettingSwitch
      setting="notifications.finished"
      row="focus"
      label="A chat finished (focused by the keys)"
    />
    <SettingSwitch
      setting="notifications.needsYou"
      row="long"
      label="A label long enough to wrap onto the next line where the card is narrow, as a translation can be"
    />
  </Card>
</Story>

<Story
  name="Not saved"
  parameters={{
    mocks: 'ref,settings-refused',
    setup: async () => {
      await settings.set('chat.checklist', false);
      return {};
    },
  }}
/>
