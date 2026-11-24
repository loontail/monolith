<script lang="ts">
  // Settings › Notifications (W3-11, docs/design/attention.md): a switch per kind, each on by
  // default. Notifications show only while Dardanus is not the active window; the core builds
  // their text (the chat's name and the tool only) and a click only opens the chat or the
  // card, never answers (brief 8.4, 8.8). The taskbar count is the number of waiting cards.
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import { settings } from '$lib/stores';
  import { cn } from '$lib/utils';

  const t = i18n.t;

  interface Row {
    id: string;
    label: MessageKey;
    note: MessageKey;
    on: () => boolean;
    set: (on: boolean) => Promise<boolean>;
  }
  const rows: Row[] = [
    {
      id: 'needs-you',
      label: 'attention.setting.needsYou',
      note: 'attention.setting.needsYou.note',
      on: () => settings.notifyNeedsYou,
      set: (on) => settings.setNotifyNeedsYou(on),
    },
    {
      id: 'finished',
      label: 'attention.setting.finished',
      note: 'attention.setting.finished.note',
      on: () => settings.notifyFinished,
      set: (on) => settings.setNotifyFinished(on),
    },
    {
      id: 'badge',
      label: 'attention.setting.badge',
      note: 'attention.setting.badge.note',
      on: () => settings.notifyBadge,
      set: (on) => settings.setNotifyBadge(on),
    },
  ];
</script>

<div class="flex flex-col gap-3">
  {#each rows as row (row.id)}
    {@const on = row.on()}
    <div
      class="flex items-start justify-between gap-6 rounded-xl border border-border px-4 py-3.5"
      data-setting="notify-{row.id}"
    >
      <div class="min-w-0">
        <p id="notify-{row.id}-label" class="text-[13px] font-medium text-foreground">{t(row.label)}</p>
        <p id="notify-{row.id}-hint" class="mt-0.5 text-[12.5px] leading-5 text-muted-foreground">
          {t(row.note)}
        </p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-labelledby="notify-{row.id}-label"
        aria-describedby="notify-{row.id}-hint"
        class={cn(
          'mt-0.5 flex h-5 w-9 shrink-0 items-center rounded-full border p-px transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
          on ? 'border-foreground bg-foreground' : 'border-border-strong bg-transparent',
        )}
        onclick={() => void row.set(!on)}
      >
        <span
          class={cn(
            'size-4 rounded-full transition-transform duration-150',
            on ? 'translate-x-4 bg-background' : 'bg-muted-foreground',
          )}
        ></span>
      </button>
    </div>
  {/each}
  <p class="px-1 text-[12px] leading-5 text-muted-foreground">{t('attention.setting.privacy')}</p>
</div>
