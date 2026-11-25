<script lang="ts">
  // Settings › General, "Window" (ADR 0027): "Open when Windows starts", which shows what Windows
  // has (its own switch can keep the entry from starting), and "Keep working in the tray". Both
  // apply at once. Read again when the user comes back from Windows' settings.
  import { Button } from '$lib/components/ui/button/index.js';
  import { i18n } from '$lib/i18n/index.svelte';
  import { win, windowOptions } from '$lib/stores';
  import SwitchRow from './SwitchRow.svelte';

  const t = i18n.t;
  $effect(() => {
    if (win.focused) void windowOptions.load();
  });
  let view = $derived(windowOptions.autostart);
  let blocked = $derived(view?.blocked === 'windows');
  // A system without such an entry has no row for it.
  let shown = $derived(view !== null || windowOptions.autostartError !== null || !windowOptions.loaded);
</script>

{#snippet autostartNote()}
  {#if windowOptions.autostartError !== null}
    <span class="text-destructive" role="alert">
      {t('lifetime.autostart.refused', { reason: windowOptions.autostartError })}
    </span>
  {:else}
    <span class="flex flex-wrap items-center gap-x-2">
      {t('lifetime.autostart.offInWindows')}
      <Button
        variant="ghost"
        size="sm"
        class="-ml-1 h-6"
        onclick={() => void windowOptions.openSettings('startupApps')}
      >
        {t('lifetime.openWindowsSettings')}
      </Button>
    </span>
  {/if}
{/snippet}

<section data-settings-group="window">
  <h3 class="mb-2 text-[13px] text-foreground">{t('lifetime.window')}</h3>
  <div class="divide-y divide-border rounded-lg border border-border">
    {#if shown}
      <SwitchRow
        id="open-with-windows"
        label={t('lifetime.autostart')}
        on={view?.on ?? false}
        disabled={view === null || windowOptions.autostartBusy}
        onset={(on) => void windowOptions.setAutostart(on)}
        note={blocked || windowOptions.autostartError !== null ? autostartNote : undefined}
      />
    {/if}
    <SwitchRow
      id="keep-in-tray"
      label={t('lifetime.keepInTray')}
      on={windowOptions.keepInTray}
      onset={(on) => void windowOptions.setKeepInTray(on)}
    />
  </div>
</section>
