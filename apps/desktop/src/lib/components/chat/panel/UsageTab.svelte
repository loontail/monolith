<script lang="ts">
  // The panel's Usage tab: tokens, context, the cost estimate and plan limits as of when
  // they were reported.
  import Gauge from '@lucide/svelte/icons/gauge';
  import { formatClock, formatCost, formatDuration, formatTokens } from '$lib/chat/format';
  import { i18n } from '$lib/i18n/index.svelte';
  import { cn } from '$lib/utils';
  import PanelEmpty from './PanelEmpty.svelte';
  import type { PanelTabProps } from './tabs';

  let { session }: PanelTabProps = $props();
  const t = i18n.t;

  let usage = $derived(session?.timeline.usage ?? null);
  let limits = $derived(session?.timeline.rateLimits ?? null);
  let now = $state(Date.now());

  const windowLabel = (w: string): string =>
    w === 'five_hour' ? t('usage.window.fiveHour') : w === 'seven_day' ? t('usage.window.sevenDay') : w;
</script>

{#snippet stat(label: string, value: string, title?: string)}
  <div class="flex items-baseline justify-between gap-3 py-1 text-[12.5px]" {title}>
    <dt class="text-muted-foreground">{label}</dt>
    <dd class="font-mono text-foreground tabular-nums">{value}</dd>
  </div>
{/snippet}

{#if !usage || (usage.turns === 0 && usage.contextTokens === null && !limits)}
  <PanelEmpty icon={Gauge} text={t('panel.usage.empty')} />
{:else}
  <div
    class="min-h-0 flex-1 overflow-y-auto px-4 py-3.5"
    onmouseenter={() => (now = Date.now())}
    role="group"
  >
    {#if usage.contextTokens !== null}
      <section class="mb-4">
        <h3 class="eyebrow mb-2 text-faint">{t('usage.context')}</h3>
        <p class="flex items-baseline gap-2 text-[13px]">
          <span class="font-mono text-[15px] text-foreground tabular-nums">
            {formatTokens(usage.contextTokens)}
          </span>
          <span class="text-muted-foreground">{t('usage.contextTokens')}</span>
          {#if usage.contextPercent !== null}
            <span class="ml-auto font-mono text-muted-foreground tabular-nums">
              {Math.round(usage.contextPercent)}%
            </span>
          {/if}
        </p>
        {#if usage.contextPercent !== null}
          <div class="mt-2 h-1.5 overflow-hidden rounded-full bg-hover">
            <div
              class="h-full rounded-full bg-foreground/70"
              style:width="{Math.min(100, Math.max(0, usage.contextPercent))}%"
            ></div>
          </div>
        {/if}
      </section>
    {/if}
    <section class="mb-4">
      <h3 class="eyebrow mb-1.5 text-faint">{t('usage.tokens')}</h3>
      <dl>
        {@render stat(t('usage.input'), formatTokens(usage.input))}
        {@render stat(t('usage.cacheRead'), formatTokens(usage.cacheRead))}
        {@render stat(t('usage.cacheWrite'), formatTokens(usage.cacheWrite))}
        {@render stat(t('usage.output'), formatTokens(usage.output))}
        {@render stat(t('usage.turns'), String(usage.turns))}
        {@render stat(t('usage.time'), formatDuration(usage.durationMs) || '0s')}
      </dl>
    </section>
    {#if usage.costUsd !== null}
      <section class="mb-4">
        <h3 class="eyebrow mb-1.5 text-faint">{t('usage.cost')}</h3>
        <p class="font-mono text-[15px] text-foreground tabular-nums">{formatCost(usage.costUsd)}</p>
        <p class="mt-1 text-[12px] leading-4 text-muted-foreground">{t('usage.costNote')}</p>
      </section>
    {/if}
    {#if limits}
      <section>
        <h3 class="eyebrow mb-2 flex items-baseline gap-2 text-faint">
          {t('usage.limits')}
          <span class="font-normal tracking-normal normal-case">
            {t('usage.limitsAt', { time: formatClock(limits.at) })}
          </span>
        </h3>
        <ul class="flex flex-col gap-3">
          {#each limits.limits as limit (limit.window)}
            {@const past =
              limit.resetsAt !== null && limit.resetsAt * (limit.resetsAt < 1e12 ? 1000 : 1) < now}
            <li class={cn(past && 'opacity-45')}>
              <div class="flex items-baseline justify-between text-[12.5px]">
                <span class="text-body">{windowLabel(limit.window)}</span>
                <span class="font-mono text-muted-foreground tabular-nums">
                  {limit.usedPercent === null ? '–' : `${Math.round(limit.usedPercent)}%`}
                </span>
              </div>
              {#if limit.usedPercent !== null}
                <div class="mt-1.5 h-1.5 overflow-hidden rounded-full bg-hover">
                  <div
                    class={cn(
                      'h-full rounded-full',
                      limit.usedPercent >= 90 ? 'bg-state-attention' : 'bg-foreground/70',
                    )}
                    style:width="{Math.min(100, Math.max(0, limit.usedPercent))}%"
                  ></div>
                </div>
              {/if}
              {#if limit.resetsAt !== null}
                <p class="mt-1 text-[11.5px] text-faint">
                  {t('usage.resets', {
                    time: formatClock(limit.resetsAt * (limit.resetsAt < 1e12 ? 1000 : 1)),
                  })}
                </p>
              {/if}
            </li>
          {/each}
        </ul>
      </section>
    {/if}
  </div>
{/if}
