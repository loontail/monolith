<script lang="ts">
  // Settings, General, "Window" (ADR 0027): "Open when Windows starts", which shows what Windows has
  // (its own switch can keep the entry from starting), and "Keep working in the tray". Both apply at
  // once. Read again when the user comes back from Windows' settings.
  import { tick } from 'svelte';
  import { Button, CardList, SettingRow, Switch } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import { win, windowOptions } from '$lib/stores';
  import RowState from '../RowState.svelte';
  import SettingSwitch from '../SettingSwitch.svelte';

  const t = i18n.t;
  $effect(() => {
    if (win.focused) void windowOptions.load();
  });
  let view = $derived(windowOptions.autostart);
  let refused = $derived(windowOptions.autostartError);
  let blocked = $derived(refused === null && view?.blocked === 'windows');
  // A system without such an entry has no row for it.
  let shown = $derived(view !== null || refused !== null || !windowOptions.loaded);
  let retrying = $state(false);

  /** "Try again" keeps the focus while it reads; the switch takes it when the row comes. */
  async function readAgain(): Promise<void> {
    retrying = true;
    await windowOptions.load();
    retrying = false;
    if (windowOptions.autostartError !== null) return;
    await tick();
    const row = '[data-settings-group="window"] [data-setting-row="open-with-windows"]';
    document.querySelector<HTMLElement>(`${row} [role="switch"]`)?.focus();
  }
</script>

<CardList label={t('lifetime.window')} density="settings" data-settings-group="window">
  {#if view}
    <SettingRow
      label={t('lifetime.autostart')}
      detail={refused !== null
        ? t('lifetime.autostart.refused', { reason: refused })
        : blocked
          ? t('lifetime.autostart.offInWindows')
          : undefined}
      detailTone={refused === null ? 'muted' : 'error'}
      data-setting-row="open-with-windows"
      data-measure="setting-row"
    >
      {#if blocked}
        <Button variant="ghost" size="sm" onclick={() => void windowOptions.openSettings('startupApps')}>
          {t('lifetime.openWindowsSettings')}
        </Button>
      {/if}
      <Switch
        checked={view.on}
        busy={windowOptions.autostartBusy}
        data-measure="setting-switch"
        onchange={(on) => void windowOptions.setAutostart(on)}
      />
    </SettingRow>
  {:else if shown}
    <RowState
      label={t('lifetime.autostart')}
      row="open-with-windows"
      busy={refused === null || retrying}
      failed={refused}
      onretry={() => void readAgain()}
    />
  {/if}
  <SettingSwitch setting="window.keepInTray" row="keep-in-tray" label={t('lifetime.keepInTray')} />
</CardList>
