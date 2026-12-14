<script lang="ts">
  // DEV ONLY: Settings, General, as drawn.
  import { Button, CardList, Segmented, Select, SettingRow, Switch } from '@monolith/design-system';

  let { onask }: { onask: () => void } = $props();

  let on = $state({
    windows: false,
    tray: true,
    needs: true,
    finished: false,
    limit: true,
    thinking: false,
    list: true,
    fetch: false,
  });
  let mode = $state('ask');
  let pull = $state('rebase');
</script>

<!-- As SettingsPage lays a page out: its title's line 22 under the island's top, 34 in. -->
<div class="min-h-0 flex-1 overflow-y-auto px-page-x pt-page-gap pb-page-y" data-set-page>
  <div class="grid gap-page-gap">
    <div class="flex min-h-control-md items-center"><h3 class="text-page leading-head">General</h3></div>
    <CardList label="Window" density="settings">
      <SettingRow label="Open when Windows starts"><Switch bind:checked={on.windows} /></SettingRow>
      <SettingRow label="Keep working in the tray"><Switch bind:checked={on.tray} /></SettingRow>
    </CardList>
    <CardList label="Notify when" density="settings">
      <SettingRow label="A chat needs you"><Switch bind:checked={on.needs} /></SettingRow>
      <SettingRow label="A chat finished"><Switch bind:checked={on.finished} /></SettingRow>
      <SettingRow label="A limit resets"><Switch bind:checked={on.limit} /></SettingRow>
    </CardList>
    <CardList label="Chats" density="settings">
      <SettingRow label="Permissions">
        <Select
          bind:value={mode}
          label="Permissions"
          items={[
            { value: 'ask', label: 'Ask first' },
            { value: 'edits', label: 'Accept edits' },
            { value: 'plan', label: 'Plan' },
          ]}
        />
      </SettingRow>
      <SettingRow label="Thinking summaries"><Switch bind:checked={on.thinking} /></SettingRow>
      <SettingRow label="Checklist"><Switch bind:checked={on.list} /></SettingRow>
    </CardList>
    <CardList label="Git" density="settings">
      <SettingRow label="Pull">
        <Segmented
          bind:value={pull}
          label="Pull"
          items={[
            { value: 'merge', label: 'Merge' },
            { value: 'rebase', label: 'Rebase' },
          ]}
        />
      </SettingRow>
      <SettingRow label="Fetch in the background"><Switch bind:checked={on.fetch} /></SettingRow>
    </CardList>
    <div><Button size="sm" data-open="over" onclick={onask}>A dialog over the window</Button></div>
  </div>
</div>
