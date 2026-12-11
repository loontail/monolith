<script lang="ts">
  // The row of one setting: its name and its control. A change that could not be saved goes back by
  // itself, and the second line says why until the next one.
  import type { Snippet } from 'svelte';
  import { SettingRow } from '@monolith/design-system';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { SettingKey } from '$lib/ipc/client';
  import { settings } from '$lib/stores';

  let {
    setting,
    row,
    label,
    detail,
    children,
  }: { setting: SettingKey; row: string; label: string; detail?: string; children: Snippet } = $props();

  const t = i18n.t;
  let reason = $derived(settings.failed.get(setting));
</script>

<SettingRow
  {label}
  detail={reason === undefined ? detail : t('settings.state.notSaved', { reason })}
  detailTone={reason === undefined ? 'muted' : 'error'}
  data-setting-row={row}
  data-measure="setting-row"
>
  {@render children()}
</SettingRow>
