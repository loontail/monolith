<script module lang="ts">
  // A setting that is one of a few (the app's SettingChoice), in a card of a Settings page, over the
  // dev mocks: a select (a menu, its choices with a second line), segmented, a menu open, and a
  // change the settings could not keep.
  import { defineMeta } from '@storybook/svelte-vite';
  import SettingChoice from '$lib/components/settings/SettingChoice.svelte';
  import { settings } from '$lib/stores';
  import Card from './Card.svelte';

  const { Story } = defineMeta({
    title: 'App/Settings & accounts/SettingChoice',
    component: SettingChoice,
    parameters: { mocks: 'ref' },
  });

  const modes = [
    { value: 'default', label: 'Ask first', detail: 'Asks before it edits a file or runs a command' },
    {
      value: 'acceptEdits',
      label: 'Accept edits',
      detail: 'Edits files without asking; asks before commands',
    },
    { value: 'plan', label: 'Plan', detail: 'Reads and plans; changes nothing' },
    { value: 'auto', label: 'Auto', detail: 'Decides by itself what to ask' },
  ] as const;
  const pulls = [
    { value: 'merge', label: 'Merge' },
    { value: 'rebase', label: 'Rebase' },
  ] as const;
</script>

<Story name="Select and segmented" asChild>
  <Card label="Chats">
    <SettingChoice setting="chat.defaultPermission" row="permissions" label="Permissions" items={modes} />
    <SettingChoice setting="git.pull" row="git-pull" label="Pull" look="segmented" items={pulls} />
    <SettingChoice
      setting="git.pull"
      row="detail"
      label="Pull"
      detail="What Pull does when the branch and its remote went apart"
      look="segmented"
      items={pulls}
    />
  </Card>
</Story>

<Story
  name="Menu open"
  asChild
  parameters={{ pseudo: { 'focus-visible': '[data-setting-row="permissions"] button' } }}
  play={async ({ canvasElement }) => {
    canvasElement.querySelector<HTMLElement>('[data-setting-row="permissions"] button')?.click();
  }}
>
  <div class="h-[360px]">
    <Card label="Chats">
      <SettingChoice setting="chat.defaultPermission" row="permissions" label="Permissions" items={modes} />
    </Card>
  </div>
</Story>

<Story
  name="Not saved"
  asChild
  parameters={{
    mocks: 'ref,settings-refused',
    setup: async () => {
      await settings.set('git.pull', settings.get('git.pull') === 'merge' ? 'rebase' : 'merge');
      return {};
    },
  }}
>
  <Card label="Git">
    <SettingChoice setting="git.pull" row="git-pull" label="Pull" look="segmented" items={pulls} />
  </Card>
</Story>
