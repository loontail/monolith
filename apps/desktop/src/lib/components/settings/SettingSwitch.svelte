<script lang="ts">
  // A setting that is on or off.
  import { Switch } from '@monolith/design-system';
  import { settings } from '$lib/stores';
  import type { SettingsOf } from '$lib/stores/settings.svelte';
  import SettingLine from './SettingLine.svelte';

  let {
    setting,
    row,
    label,
    needs,
  }: {
    setting: SettingsOf<boolean>;
    row: string;
    label: string;
    /** What it needs that is not there: it is off and says so. */
    needs?: string | undefined;
  } = $props();
</script>

<SettingLine {setting} {row} {label} detail={needs}>
  <Switch
    checked={needs === undefined && settings.get(setting)}
    disabled={needs !== undefined}
    data-measure="setting-switch"
    onchange={(on) => void settings.set(setting, on)}
  />
</SettingLine>
