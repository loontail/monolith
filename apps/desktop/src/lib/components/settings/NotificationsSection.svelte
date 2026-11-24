<script lang="ts">
  // Settings › Notifications (W3-11, docs/design/attention.md): a switch per kind, each on by
  // default. Notifications show only while Monolith is not the active window; the core builds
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
      class="flex items-start justify-between gap-6 rounded-md border border-line px-4 py-3.5"
      data-setting="notify-{row.id}"
    >
      <div class="min-w-0">
        <p id="notify-{row.id}-label" class="text-base font-medium text-fg">{t(row.label)}</p>
        <p id="notify-{row.id}-hint" class="mt-0.5 text-label leading-5 text-muted">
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
          'mt-0.5 flex h-5 w-9 shrink-0 items-center rounded-full border p-px transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary',
          on ? 'border-fg bg-fg' : 'border-line-strong bg-transparent',
        )}
        onclick={() => void row.set(!on)}
      >
        <span
          class={cn(
            'size-4 rounded-full transition-transform',
            on ? 'translate-x-4 surface-ground' : 'bg-muted',
          )}
        ></span>
      </button>
    </div>
  {/each}
  <p class="px-1 text-caption leading-5 text-muted">{t('attention.setting.privacy')}</p>
</div>
