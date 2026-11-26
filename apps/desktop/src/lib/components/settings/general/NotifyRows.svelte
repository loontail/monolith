<script lang="ts">
  // Settings, General, "Notify when" (AI-4, docs/design/attention.md): a switch per kind of Windows
  // notification. They show only while Monolith is not the active window, name only the chat and
  // the tool (or the account and its limit), and a click only opens, never answers (brief 8.4, 8.8).
  // "A chat needs you" also drives the count on the taskbar button. Where Windows shows none of them,
  // a line under the label says so; the switches keep their values.
  import { Button, CardList } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import { NOTIFY_ROWS } from '$lib/settings/general';
  import { windowOptions } from '$lib/stores';
  import SettingSwitch from '../SettingSwitch.svelte';

  const t = i18n.t;
  let state = $derived(windowOptions.notifications);
</script>

{#snippet said()}
  <div
    class="flex min-h-[26px] flex-wrap items-center gap-x-2 text-label text-muted"
    data-notify-state={state}
  >
    {#if state === 'offInWindows'}
      {t('notify.offInWindows')}
      <Button variant="ghost" size="sm" onclick={() => void windowOptions.openSettings('notifications')}>
        {t('lifetime.openWindowsSettings')}
      </Button>
    {:else}
      {t('notify.unsupported')}
    {/if}
  </div>
{/snippet}

<CardList
  label={t('notify.group')}
  density="settings"
  note={state === 'offInWindows' || state === 'unsupported' ? said : undefined}
  data-settings-group="notify"
>
  {#each NOTIFY_ROWS as row (row.row)}
    <SettingSwitch setting={row.setting} row={row.row} label={t(row.label)} />
  {/each}
</CardList>
