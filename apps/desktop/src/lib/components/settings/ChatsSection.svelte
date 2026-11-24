<script lang="ts">
  // Settings › Chats: how chats start. "Show thinking summaries" (E1) asks Claude Code for a
  // summary of the model's thinking on every chat launch (`--thinking-display summarized`),
  // once the installed Claude Code is verified to take the flag (`cli_status`
  // `thinkingDisplay`); until then the row reads "Not available in this Claude Code version"
  // and nothing is passed. A change applies from the next chat start. "Show cost estimates"
  // (W3-05, default off) puts the API-equivalent estimate, labelled, in the turn footer.
  import { i18n } from '$lib/i18n/index.svelte';
  import { app, cli, settings } from '$lib/stores';
  import { cn } from '$lib/utils';

  const t = i18n.t;
  $effect(() => {
    if (cli.available && !cli.info && !cli.loading && !cli.error) void cli.load();
  });
  let available = $derived(cli.info?.thinkingDisplay === true);
  let on = $derived(available && settings.thinkingSummaries);
  let persisted = $derived(app.info?.storage === 'database');
</script>

<div
  class="flex items-start justify-between gap-6 rounded-xl border border-border px-4 py-3.5"
  data-setting="thinking-summaries"
  data-available={available}
>
  <div class="min-w-0">
    <p id="thinking-summaries-label" class="text-[13px] font-medium text-foreground">
      {t('settings.chats.thinking')}
    </p>
    <p id="thinking-summaries-hint" class="mt-0.5 text-[12.5px] leading-5 text-muted-foreground">
      {available ? t('settings.chats.thinkingHint') : t('settings.chats.thinkingUnavailable')}
    </p>
  </div>
  <button
    type="button"
    role="switch"
    aria-checked={on}
    aria-labelledby="thinking-summaries-label"
    aria-describedby="thinking-summaries-hint"
    disabled={!available}
    class={cn(
      'mt-0.5 flex h-5 w-9 shrink-0 items-center rounded-full border p-px transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50',
      on ? 'border-foreground bg-foreground' : 'border-border-strong bg-transparent',
    )}
    onclick={() => void settings.setThinkingSummaries(!settings.thinkingSummaries)}
  >
    <span
      class={cn(
        'size-4 rounded-full transition-transform duration-150',
        on ? 'translate-x-4 bg-background' : 'bg-muted-foreground',
      )}
    ></span>
  </button>
</div>
<div
  class="mt-3 flex items-start justify-between gap-6 rounded-xl border border-border px-4 py-3.5"
  data-setting="cost-estimate"
>
  <div class="min-w-0">
    <p id="cost-estimate-label" class="text-[13px] font-medium text-foreground">{t('usage.setting.cost')}</p>
    <p id="cost-estimate-hint" class="mt-0.5 text-[12.5px] leading-5 text-muted-foreground">
      {t('usage.setting.costHint')}
    </p>
  </div>
  <button
    type="button"
    role="switch"
    aria-checked={settings.showCostEstimate}
    aria-labelledby="cost-estimate-label"
    aria-describedby="cost-estimate-hint"
    class={cn(
      'mt-0.5 flex h-5 w-9 shrink-0 items-center rounded-full border p-px transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
      settings.showCostEstimate ? 'border-foreground bg-foreground' : 'border-border-strong bg-transparent',
    )}
    onclick={() => void settings.setShowCostEstimate(!settings.showCostEstimate)}
  >
    <span
      class={cn(
        'size-4 rounded-full transition-transform duration-150',
        settings.showCostEstimate ? 'translate-x-4 bg-background' : 'bg-muted-foreground',
      )}
    ></span>
  </button>
</div>
<p class="mt-6 text-[12.5px] text-faint">
  {persisted ? t('settings.chats.applies') : t('settings.notPersisted')}
</p>
