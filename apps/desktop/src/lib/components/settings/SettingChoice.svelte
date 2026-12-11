<script lang="ts" generics="K extends SettingKey">
  // A setting that is one of a few: a list that opens, or for two or three short words all of them.
  import { Segmented, Select } from '@monolith/design-system';
  import type { SettingKey } from '$lib/ipc/client';
  import { settings } from '$lib/stores';
  import type { SettingValue } from '$lib/stores/settings.svelte';
  import SettingLine from './SettingLine.svelte';

  let {
    setting,
    row,
    label,
    detail,
    look = 'select',
    items,
  }: {
    setting: K;
    row: string;
    label: string;
    detail?: string | undefined;
    look?: 'select' | 'segmented';
    items: readonly { value: SettingValue<K>; label: string; detail?: string; font?: string }[];
  } = $props();

  let choices = $derived(items.map((item) => ({ ...item, value: String(item.value) })));
  let value = $derived(String(settings.get(setting)));

  function pick(picked: string): void {
    const item = items.find((i) => String(i.value) === picked);
    if (item) void settings.set(setting, item.value);
  }
</script>

<SettingLine {setting} {row} {label} {detail}>
  {#if look === 'segmented'}
    <Segmented {value} {label} items={choices} onchange={pick} />
  {:else}
    <Select {value} {label} items={choices} onchange={pick} />
  {/if}
</SettingLine>
