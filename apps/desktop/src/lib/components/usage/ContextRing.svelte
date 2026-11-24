<script lang="ts">
  // The context ring beside the composer's option chips (W3-05; ux-audit P2-6): what the
  // context held after the last response, of the main model's window, from the turn's own
  // usage, so the ring itself sends nothing. Amber at 90%. Its popover reads "42k of 200k,
  // auto-compact at …"; the popover is a Usage view (D1): while it is open it asks Claude
  // Code for the breakdown once, and once after each finished turn. It only informs (C5).
  import * as Popover from '$lib/components/ui/popover/index.js';
  import { formatTokens } from '$lib/chat/format';
  import { contextFill } from '$lib/chat/usage';
  import { i18n } from '$lib/i18n/index.svelte';
  import { ui } from '$lib/stores';
  import { cn } from '$lib/utils';
  import type { ChatChipProps } from '../composer/slots';
  import EffortLine from './EffortLine.svelte';
  import { trackUsageReads } from './usageReads.svelte';

  let { session, compact = false }: ChatChipProps = $props();
  const t = i18n.t;
  let open = $state(false);
  trackUsageReads(() => ({ session, open }));

  let fill = $derived(contextFill(session.timeline.usage, session.timeline.contextReport?.report ?? null));
  const R = 6;
  const C = 2 * Math.PI * R;
  let share = $derived(fill?.share ?? null);
  let percent = $derived(share === null ? null : Math.round(share * 100));
  let label = $derived.by(() => {
    if (!fill) return '';
    const used = formatTokens(fill.tokens);
    return fill.window
      ? t('usage.ring.label', { used, window: formatTokens(fill.window), percent: percent ?? 0 })
      : t('usage.ring.labelNoWindow', { used });
  });

  function openUsage(): void {
    ui.panelTab = 'usage';
    ui.panelOpen = true;
    open = false;
  }
</script>

{#if fill}
  <Popover.Root bind:open>
    <Popover.Trigger>
      {#snippet child({ props })}
        <button
          type="button"
          {...props}
          class={cn(
            'flex h-8 min-w-0 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-[12.5px] text-muted-foreground transition-colors duration-150 hover:bg-hover hover:text-foreground aria-expanded:bg-hover aria-expanded:text-foreground',
            fill.warn && 'text-state-attention hover:text-state-attention',
          )}
          aria-label={label}
          title={label}
          data-context-ring
          data-warn={fill.warn ? '' : undefined}
        >
          <svg viewBox="0 0 16 16" class="size-4 shrink-0" aria-hidden="true">
            <circle cx="8" cy="8" r={R} fill="none" stroke="currentColor" stroke-width="2" opacity="0.25" />
            {#if share !== null}
              <circle
                cx="8"
                cy="8"
                r={R}
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-dasharray="{Math.max(0.5, Math.min(1, share) * C)} {C}"
                transform="rotate(-90 8 8)"
              />
            {/if}
          </svg>
          {#if percent !== null}
            <span class={cn('font-mono tabular-nums @max-[700px]/composer:sr-only', compact && 'sr-only')}>
              {percent}%
            </span>
          {/if}
        </button>
      {/snippet}
    </Popover.Trigger>
    <Popover.Content side="top" align="start" class="w-72 gap-2.5 p-3.5" data-context-popover>
      <div>
        <p class="eyebrow mb-1 text-faint">{t('usage.context')}</p>
        <p class="flex items-baseline gap-2">
          <span class="font-mono text-[15px] text-foreground tabular-nums">
            {fill.window
              ? t('usage.contextOf', { used: formatTokens(fill.tokens), window: formatTokens(fill.window) })
              : formatTokens(fill.tokens)}
          </span>
          {#if percent !== null}
            <span
              class={cn(
                'ml-auto font-mono tabular-nums',
                fill.warn ? 'text-state-attention' : 'text-muted-foreground',
              )}
            >
              {percent}%
            </span>
          {/if}
        </p>
        {#if share !== null}
          <div class="mt-2 h-1.5 overflow-hidden rounded-full bg-hover">
            <div
              class={cn('h-full rounded-full', fill.warn ? 'bg-state-attention' : 'bg-foreground/70')}
              style:width="{Math.min(100, Math.max(0, share * 100))}%"
            ></div>
          </div>
        {/if}
        {#if fill.autoCompactAt !== null}
          <p class="mt-1.5 text-[12px] text-muted-foreground" data-auto-compact>
            {t('usage.autoCompact', { tokens: formatTokens(fill.autoCompactAt) })}
          </p>
        {/if}
        {#if fill.warn}
          <p class="mt-1.5 text-[12px] leading-4 text-state-attention">{t('usage.contextNear')}</p>
        {/if}
      </div>
      <EffortLine {session} />
      <div class="flex items-center justify-between gap-3 border-t border-border pt-2.5">
        <p class="text-[11.5px] leading-4 text-faint">{t('usage.ring.note')}</p>
        <button
          type="button"
          class="shrink-0 rounded-md px-2 py-1 text-[12px] text-body transition-colors duration-150 hover:bg-hover hover:text-foreground"
          onclick={openUsage}
        >
          {t('usage.ring.open')}
        </button>
      </div>
    </Popover.Content>
  </Popover.Root>
{/if}
