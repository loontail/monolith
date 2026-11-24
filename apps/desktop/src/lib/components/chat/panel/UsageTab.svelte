<script lang="ts">
  // The panel's Usage tab (W3-05): the context of the last response against the window,
  // where it goes (categories, instruction files, MCP tools, skills, agents), the effort the
  // CLI applies against the pick ("capped at …"), the chat's tokens and cost estimate, and
  // the account's plan limits as of when they were reported (greyed after a reset).
  //
  // While the tab is open and on screen it is a Usage view (D1, ADR 0009): it asks Claude
  // Code for the breakdown and the applied effort when it opens and at most once after each
  // finished turn. "Check plan usage" sends `get_usage` only on its click. Limits only
  // inform: nothing here offers another account (C5).
  import type { Snippet } from 'svelte';
  import Gauge from '@lucide/svelte/icons/gauge';
  import LoaderCircle from '@lucide/svelte/icons/loader-circle';
  import RefreshCw from '@lucide/svelte/icons/refresh-cw';
  import { formatCost, formatDuration, formatTokens } from '$lib/chat/format';
  import { contextFill, formatWhen, isPast, sortWindows, windowLabel } from '$lib/chat/usage';
  import type { ContextReport, RateLimit } from '$lib/chat/events';
  import EffortLine from '$lib/components/usage/EffortLine.svelte';
  import { trackUsageReads } from '$lib/components/usage/usageReads.svelte';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import { app, sessions, ui } from '$lib/stores';
  import { cn } from '$lib/utils';
  import PanelEmpty from './PanelEmpty.svelte';
  import type { PanelTabProps } from './tabs';

  let { session }: PanelTabProps = $props();
  const t = i18n.t;

  // Mounted with the panel whatever tab shows: open only while it is the shown tab.
  let open = $derived(ui.panelOpen && ui.panelTab === 'usage' && !!session && ui.chatId === session.id);
  trackUsageReads(() => ({ session, open }));

  let profileId = $derived(session ? (app.chat(session.id)?.session.profileId ?? null) : null);
  $effect(() => {
    if (open) void sessions.usage.ensure(profileId);
  });
  let usage = $derived(session?.timeline.usage ?? null);
  let breakdown = $derived(session?.timeline.contextReport ?? null);
  let fill = $derived(usage ? contextFill(usage, breakdown?.report ?? null) : null);
  let limits = $derived(sortWindows(sessions.usage.of(profileId) ?? []));
  let checking = $derived(!!session && sessions.usage.checking.has(session.id));
  let checkError = $derived(session ? (sessions.usage.checkErrors.get(session.id) ?? null) : null);
  let thinking = $derived(session ? turnThinking(session.timeline.items) : 0);
  let now = $state(Date.now());
  $effect(() => {
    if (open) now = Date.now();
  });

  /** Of the output, the thinking of the chat's turns (each footer's count). */
  function turnThinking(items: readonly { kind: string }[]): number {
    let sum = 0;
    for (const item of items)
      if (item.kind === 'turn') sum += (item as unknown as { usage: { thinking: number } }).usage.thinking;
    return sum;
  }

  const KIND: Readonly<Record<string, MessageKey>> = {
    free: 'usage.kind.free',
    buffer: 'usage.kind.buffer',
    deferred: 'usage.kind.deferred',
  };
  const STATUS: Readonly<Record<string, MessageKey>> = {
    allowed: 'usage.limit.allowed',
    allowed_warning: 'usage.limit.allowed_warning',
    rejected: 'usage.limit.rejected',
  };
  const ROWS = 8;
  const newest = (windows: readonly RateLimit[]): number => Math.max(...windows.map((w) => w.at));
  const width = (tokens: number, of: number | null): string =>
    `${of && of > 0 ? Math.min(100, Math.max(0, (tokens / of) * 100)) : 0}%`;
  const fileName = (path: string): string =>
    path.split(/[\\/]/u).filter(Boolean).slice(-2).join('\\') || path;
  const used = (r: ContextReport) => r.categories.filter((c) => c.kind === 'used');
  /** `mcp__<server>__<tool>` as the tool's own name. */
  const toolName = (name: string, server: string): string => {
    const prefix = `mcp__${server}__`;
    return server && name.startsWith(prefix) ? name.slice(prefix.length) : name;
  };
</script>

{#snippet stat(label: string, value: string, title?: string)}
  <div class="flex items-baseline justify-between gap-3 py-1 text-[12.5px]" {title}>
    <dt class="text-muted-foreground">{label}</dt>
    <dd class="font-mono text-foreground tabular-nums">{value}</dd>
  </div>
{/snippet}

{#snippet rows(
  items: { name: string; detail?: string | null; tokens: number; muted?: boolean; title?: string }[],
)}
  <ul class="flex flex-col">
    {#each items.slice(0, ROWS) as row, i (i)}
      <li class="flex items-baseline gap-3 py-0.5 text-[12.5px]" title={row.title ?? row.name}>
        <span class={cn('min-w-0 flex-1 truncate', row.muted ? 'text-faint' : 'text-body')}>
          {row.name}{#if row.detail}<span class="ml-1.5 text-faint">{row.detail}</span>{/if}
        </span>
        <span class="font-mono text-muted-foreground tabular-nums">{formatTokens(row.tokens)}</span>
      </li>
    {/each}
  </ul>
  {#if items.length > ROWS}
    <p class="mt-0.5 text-[11.5px] text-faint">{t('usage.more', { count: items.length - ROWS })}</p>
  {/if}
{/snippet}

{#snippet group(title: string, aside: string | null, body: Snippet)}
  <section class="mb-4">
    <h3 class="eyebrow mb-1.5 flex items-baseline gap-2 text-faint">
      {title}
      {#if aside}<span class="font-normal tracking-normal normal-case">{aside}</span>{/if}
    </h3>
    {@render body()}
  </section>
{/snippet}

{#if !session || !usage || (usage.turns === 0 && usage.contextTokens === null && limits.length === 0 && !breakdown)}
  <PanelEmpty icon={Gauge} text={t('panel.usage.empty')} />
{:else}
  <div class="min-h-0 flex-1 overflow-y-auto px-4 py-3.5" data-usage-tab>
    {#if fill}
      <section class="mb-4" data-usage-context>
        <h3 class="eyebrow mb-2 text-faint">{t('usage.context')}</h3>
        <p class="flex items-baseline gap-2 text-[13px]">
          <span class="font-mono text-[15px] text-foreground tabular-nums">
            {fill.window
              ? t('usage.contextOf', { used: formatTokens(fill.tokens), window: formatTokens(fill.window) })
              : formatTokens(fill.tokens)}
          </span>
          {#if !fill.window}<span class="text-muted-foreground">{t('usage.contextTokens')}</span>{/if}
          {#if fill.share !== null}
            <span
              class={cn(
                'ml-auto font-mono tabular-nums',
                fill.warn ? 'text-state-attention' : 'text-muted-foreground',
              )}
            >
              {Math.round(fill.share * 100)}%
            </span>
          {/if}
        </p>
        {#if fill.share !== null}
          <div class="mt-2 h-1.5 overflow-hidden rounded-full bg-hover">
            <div
              class={cn('h-full rounded-full', fill.warn ? 'bg-state-attention' : 'bg-foreground/70')}
              style:width={width(fill.tokens, fill.window)}
            ></div>
          </div>
        {/if}
        <p class="mt-1.5 text-[12px] text-muted-foreground">
          {#if breakdown?.report.autoCompactEnabled === false}
            {t('usage.autoCompactOff')}
          {:else if fill.autoCompactAt !== null}
            {t('usage.autoCompact', { tokens: formatTokens(fill.autoCompactAt) })}
          {/if}
        </p>
        {#if fill.window}<p class="mt-0.5 text-[11.5px] text-faint">{t('usage.contextNote')}</p>{/if}
        {#if fill.warn}
          <p class="mt-1 text-[12px] leading-4 text-state-attention">{t('usage.contextNear')}</p>
        {/if}
      </section>
    {/if}

    {#if breakdown}
      {@const r = breakdown.report}
      {#snippet categories()}
        <ul class="flex flex-col gap-1.5" data-usage-categories>
          {#each r.categories.filter((c) => c.tokens > 0) as c, i (i)}
            <li class="text-[12.5px]">
              <div class="flex items-baseline gap-3">
                <span class={cn('min-w-0 flex-1 truncate', c.kind === 'used' ? 'text-body' : 'text-faint')}>
                  {c.name}{#if KIND[c.kind]}<span class="ml-1.5 text-faint">
                      {t(KIND[c.kind] as MessageKey)}
                    </span>{/if}
                </span>
                <span class="font-mono text-muted-foreground tabular-nums">{formatTokens(c.tokens)}</span>
              </div>
              {#if c.kind === 'used'}
                <div class="mt-1 h-1 overflow-hidden rounded-full bg-hover">
                  <div
                    class="h-full rounded-full bg-foreground/55"
                    style:width={width(c.tokens, r.maxTokens)}
                  ></div>
                </div>
              {/if}
            </li>
          {/each}
        </ul>
      {/snippet}
      {@render group(
        t('usage.breakdown'),
        t('usage.breakdownAt', { time: formatWhen(breakdown.at, now) }),
        categories,
      )}
      {#if r.memoryFiles.length > 0}
        {#snippet files()}
          {@render rows(
            r.memoryFiles.map((f) => ({
              name: fileName(f.path),
              detail: f.type,
              tokens: f.tokens,
              title: f.path,
            })),
          )}
        {/snippet}
        {@render group(t('usage.files'), null, files)}
      {/if}
      {#if r.mcpTools.length > 0}
        {#snippet tools()}
          {@render rows(
            r.mcpTools.map((tool) => ({
              name: toolName(tool.name, tool.serverName),
              detail:
                tool.loaded === false
                  ? `${tool.serverName} · ${t('usage.mcpTool.notLoaded')}`
                  : tool.serverName,
              tokens: tool.tokens,
              muted: tool.loaded === false,
              title: tool.name,
            })),
          )}
        {/snippet}
        {@render group(t('usage.mcpTools'), null, tools)}
      {/if}
      {#if r.skills.items.length > 0}
        {#snippet skills()}
          {@render rows(
            r.skills.items.map((s) => ({ name: s.name, detail: s.pluginName ?? s.source, tokens: s.tokens })),
          )}
        {/snippet}
        {@render group(
          t('usage.skills'),
          r.skills.included !== null && r.skills.total !== null
            ? t('usage.skillsIncluded', { included: r.skills.included, total: r.skills.total })
            : null,
          skills,
        )}
      {/if}
      {#if r.agents.length > 0}
        {#snippet agents()}
          {@render rows(r.agents.map((a) => ({ name: a.agentType, detail: a.source, tokens: a.tokens })))}
        {/snippet}
        {@render group(t('usage.agents'), null, agents)}
      {/if}
      {#if used(r).length === 0}
        <p class="mb-4 text-[12px] text-faint">{t('usage.breakdownNone')}</p>
      {/if}
    {:else if session.running}
      <p class="mb-4 text-[12px] leading-4 text-faint" data-usage-breakdown-none>
        {t('usage.breakdownNone')}
      </p>
    {/if}

    {#if session.effective?.effort}
      <section class="mb-4">
        <EffortLine {session} />
      </section>
    {/if}

    <section class="mb-4">
      <h3 class="eyebrow mb-1.5 text-faint">{t('usage.tokens')}</h3>
      <dl>
        {@render stat(t('usage.input'), formatTokens(usage.input))}
        {@render stat(t('usage.cacheRead'), formatTokens(usage.cacheRead))}
        {@render stat(t('usage.cacheWrite'), formatTokens(usage.cacheWrite))}
        {@render stat(t('usage.output'), formatTokens(usage.output))}
        {#if thinking > 0}{@render stat(t('usage.thinking'), formatTokens(thinking))}{/if}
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

    <section data-usage-limits>
      <h3 class="eyebrow mb-2 flex items-baseline gap-2 text-faint">
        {t('usage.limits')}
        {#if limits.length > 0}
          <span class="font-normal tracking-normal normal-case">
            {t('usage.limitsAt', { time: formatWhen(newest(limits), now) })}
          </span>
        {/if}
      </h3>
      {#if limits.length === 0}
        <p class="text-[12.5px] text-muted-foreground" data-usage-limits-none>{t('usage.limitsNone')}</p>
      {:else}
        <ul class="flex flex-col gap-3">
          {#each limits as limit (`${limit.window}:${limit.label ?? ''}`)}
            {@const past = isPast(limit, now)}
            {@const warn =
              !past &&
              (limit.status === 'allowed_warning' ||
                limit.status === 'rejected' ||
                (limit.usedPercent ?? 0) >= 90)}
            <li class={cn(past && 'opacity-45')} data-limit={limit.window} data-past={past ? '' : undefined}>
              <div class="flex items-baseline justify-between gap-3 text-[12.5px]">
                <span class="text-body">{windowLabel(limit, t)}</span>
                <span
                  class={cn(
                    'font-mono tabular-nums',
                    warn ? 'text-state-attention' : 'text-muted-foreground',
                  )}
                >
                  {limit.usedPercent === null
                    ? limit.status && STATUS[limit.status]
                      ? t(STATUS[limit.status] as MessageKey)
                      : '–'
                    : `${Math.round(limit.usedPercent)}%`}
                </span>
              </div>
              {#if limit.usedPercent !== null}
                <div class="mt-1.5 h-1.5 overflow-hidden rounded-full bg-hover">
                  <div
                    class={cn('h-full rounded-full', warn ? 'bg-state-attention' : 'bg-foreground/70')}
                    style:width="{Math.min(100, Math.max(0, limit.usedPercent))}%"
                  ></div>
                </div>
              {/if}
              <p class="mt-1 text-[11.5px] text-faint">
                {#if past}
                  {t('usage.limit.past')} ·
                {/if}
                {#if limit.resetsAt !== null}{t('usage.resets', {
                    time: formatWhen(limit.resetsAt, now),
                  })}{/if}
                {#if limit.usedPercent !== null && limit.status && STATUS[limit.status] && limit.status !== 'allowed'}
                  · {t(STATUS[limit.status] as MessageKey)}
                {/if}
              </p>
            </li>
          {/each}
        </ul>
      {/if}
      <div class="mt-3 flex flex-col gap-1.5">
        <button
          type="button"
          class="flex h-7 w-fit items-center gap-1.5 rounded-md border border-border px-2.5 text-[12px] text-body transition-colors duration-150 hover:bg-hover hover:text-foreground disabled:opacity-50"
          disabled={!session.running || checking}
          title={t('usage.limitsCheckHint')}
          data-check-plan-usage
          onclick={() => void sessions.usage.checkPlanUsage(session.id)}
        >
          {#if checking}<LoaderCircle class="size-3.5 animate-spin" />{:else}<RefreshCw
              class="size-3.5"
            />{/if}
          {checking ? t('usage.limitsChecking') : t('usage.limitsCheck')}
        </button>
        <p class="text-[11.5px] leading-4 text-faint">
          {#if checkError}
            {t('usage.limitsCheckFailed', { message: checkError.message })}
          {:else if !session.running}
            {t('usage.limitsNotRunning')}
          {:else}
            {t('usage.limitsCheckHint')}
          {/if}
        </p>
      </div>
    </section>
  </div>
{/if}
