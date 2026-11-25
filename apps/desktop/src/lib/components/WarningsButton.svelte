<script lang="ts">
  // Startup and save problems (R6): an amber icon in the title bar, shown only when there
  // is something to say, with a popover that lists each warning and what to do about it.
  import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
  import { Button } from '$lib/components/ui/button/index.js';
  import * as Popover from '$lib/components/ui/popover/index.js';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import { api, type WarningCode } from '$lib/ipc/client';
  import { app, cli, notices, settings } from '$lib/stores';
  import IconButton from './IconButton.svelte';

  const t = i18n.t;
  const text: Record<WarningCode, MessageKey> = {
    settingsNotSaved: 'warning.settingsNotSaved',
    storageFailed: 'warning.storageFailed',
    foldersNotProtected: 'warning.foldersNotProtected',
    loggingDegraded: 'warning.loggingDegraded',
  };
  const runtimeText: Record<string, MessageKey> = {
    bridgeUnavailable: 'warning.runtime.bridgeUnavailable',
    relayMissing: 'warning.runtime.relayMissing',
    bundledConptyMissing: 'warning.runtime.bundledConptyMissing',
    providerVariablesIgnored: 'warning.runtime.providerVariablesIgnored',
    parentSessionMarkers: 'warning.runtime.parentSessionMarkers',
    devCliOverride: 'warning.runtime.devCliOverride',
    devFakeKnobs: 'warning.runtime.devFakeKnobs',
    devElicitationHookOff: 'warning.runtime.devElicitationHookOff',
    databaseUnavailable: 'warning.runtime.databaseUnavailable',
  };
  /** Warnings whose details are in the log get a button that opens the logs folder. */
  const inLog: ReadonlySet<WarningCode> = new Set(['storageFailed', 'foldersNotProtected']);

  interface Item {
    id: string;
    message: string;
    logs: boolean;
  }

  let items = $derived.by((): Item[] => {
    const list: Item[] = app.warnings.map((w) => ({
      id: w.code,
      message: t(text[w.code]),
      logs: inLog.has(w.code),
    }));
    for (const w of cli.runtime?.warnings ?? []) {
      const key = runtimeText[w.code];
      list.push({
        id: `runtime-${w.code}`,
        message: key
          ? t(key, { detail: w.detail ?? '' })
          : t('warning.runtime.other', { code: w.code, detail: w.detail ?? '' }),
        logs: w.code === 'bridgeUnavailable',
      });
    }
    if (app.unreachable)
      list.push({ id: 'unreachable', message: t('warning.backendUnavailable'), logs: false });
    if (settings.saveError) {
      list.push({
        id: 'saveFailed',
        message: t('warning.saveFailed', { message: settings.saveError.message }),
        logs: false,
      });
    }
    return list;
  });

  async function openLogs(): Promise<void> {
    try {
      const result = await api.openLogsFolder();
      if (result.status === 'error')
        notices.push('error', t('project.error.reveal', { message: result.error.message }));
    } catch (e) {
      notices.push('error', t('project.error.reveal', { message: String(e) }));
    }
  }
</script>

{#if items.length > 0}
  <Popover.Root>
    <Popover.Trigger>
      {#snippet child({ props })}
        <IconButton
          {...props}
          label={t('warnings.label', { count: items.length })}
          class="text-attention hover:text-attention aria-expanded:text-attention"
        >
          <TriangleAlert />
        </IconButton>
      {/snippet}
    </Popover.Trigger>
    <Popover.Content align="end" class="w-[360px]">
      <h2 class="px-3.5 pt-3 pb-1 text-base font-semibold text-fg">{t('warnings.title')}</h2>
      <ul class="p-1.5 pt-0">
        {#each items as item (item.id)}
          <li class="flex gap-2.5 rounded-sm px-2 py-2">
            <TriangleAlert class="mt-0.5 size-3.5 shrink-0 text-attention" />
            <div class="min-w-0 flex-1">
              <p class="text-base leading-5 text-nav select-text">{item.message}</p>
              {#if item.logs}
                <Button variant="outline" size="sm" class="mt-2" onclick={openLogs}>
                  {t('warnings.openLogs')}
                </Button>
              {/if}
            </div>
          </li>
        {/each}
      </ul>
    </Popover.Content>
  </Popover.Root>
{/if}
