<script lang="ts">
  // Settings › General, "Notify when" (AI-4, docs/design/attention.md): a switch per kind of Windows
  // notification. They show only while Monolith is not the active window, name only the chat and
  // the tool (or the account and its limit), and a click only opens, never answers (brief 8.4, 8.8).
  // "A chat needs you" also drives the count on the taskbar button.
  import { Button } from '$lib/components/ui/button/index.js';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import { settings, windowOptions } from '$lib/stores';
  import SwitchRow from './SwitchRow.svelte';

  const t = i18n.t;

  interface Row {
    id: string;
    label: MessageKey;
    on: () => boolean;
    set: (on: boolean) => Promise<boolean>;
  }
  const rows: Row[] = [
    {
      id: 'notify-needs-you',
      label: 'notify.needsYou',
      on: () => settings.notifyNeedsYou,
      set: (on) => settings.setNotifyNeedsYou(on),
    },
    {
      id: 'notify-finished',
      label: 'notify.finished',
      on: () => settings.notifyFinished,
      set: (on) => settings.setNotifyFinished(on),
    },
    {
      id: 'notify-limit-resets',
      label: 'notify.limitResets',
      on: () => settings.notifyLimitResets,
      set: (on) => settings.setNotifyLimitResets(on),
    },
  ];
</script>

<section data-settings-group="notify">
  <h3 class="text-[13px] text-foreground">{t('notify.group')}</h3>
  {#if windowOptions.notifications === 'offInWindows'}
    <p
      class="flex flex-wrap items-center gap-x-2 text-[12.5px] leading-6 text-muted-foreground"
      data-notify-state="offInWindows"
    >
      {t('notify.offInWindows')}
      <Button
        variant="ghost"
        size="sm"
        class="h-6"
        onclick={() => void windowOptions.openSettings('notifications')}
      >
        {t('lifetime.openWindowsSettings')}
      </Button>
    </p>
  {:else if windowOptions.notifications === 'unsupported'}
    <p class="text-[12.5px] leading-6 text-muted-foreground" data-notify-state="unsupported">
      {t('notify.unsupported')}
    </p>
  {/if}
  <div class="mt-2 divide-y divide-border rounded-lg border border-border">
    {#each rows as row (row.id)}
      <SwitchRow id={row.id} label={t(row.label)} on={row.on()} onset={(on) => void row.set(on)} />
    {/each}
  </div>
</section>
