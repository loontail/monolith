<script lang="ts">
  // The answer to a typed `/context` or `/usage`, as tables from its structured copy
  // (`context_usage`, `usage_report`; cli-features D13) instead of the CLI's text. The
  // `/usage` rows are the server's, in its order. Data to show only (C5).
  import type { AnswerReport, UsageLimitRow } from '$lib/chat/events';
  import { formatCost, formatTokens } from '$lib/chat/format';
  import { formatWhen } from '$lib/chat/usage';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import { cn } from '$lib/utils';

  let { report }: { report: AnswerReport } = $props();
  const t = i18n.t;
  const now = Date.now();

  const KIND: Readonly<Record<string, MessageKey>> = {
    free: 'usage.kind.free',
    buffer: 'usage.kind.buffer',
    deferred: 'usage.kind.deferred',
  };
  const share = (tokens: number, of: number | null): string =>
    of && of > 0 ? `${((tokens / of) * 100).toFixed(1).replace(/\.0$/u, '')}%` : '–';
  /** A meter's name: the server's kind, readable, with its scope when it has one. */
  const meter = (row: UsageLimitRow): string => {
    const kind = row.kind.replace(/_/gu, ' ');
    const name = kind.charAt(0).toUpperCase() + kind.slice(1);
    return row.scope ? `${name} · ${row.scope}` : name;
  };
  const th = 'px-2.5 py-1.5 text-left text-[11.5px] font-medium text-faint';
  const td = 'px-2.5 py-1.5 text-[12.5px]';
</script>

<div class="my-1 flex flex-col gap-3" data-usage-answer={report.kind}>
  {#if report.kind === 'context'}
    {@const r = report.report}
    <p class="text-[13px] text-foreground">
      <span class="font-medium">{t('usage.report.context')}</span>
      {#if r.maxTokens}
        <span class="ml-2 font-mono text-muted-foreground tabular-nums">
          {t('usage.report.contextTotal', {
            used: formatTokens(r.totalTokens),
            window: formatTokens(r.maxTokens),
            percent: Math.round((r.totalTokens / r.maxTokens) * 100),
          })}
        </span>
      {/if}
    </p>
    <div class="overflow-x-auto rounded-lg border border-border">
      <table class="w-full border-collapse">
        <thead class="border-b border-border bg-hover/40">
          <tr>
            <th class={th}>{t('usage.report.category')}</th>
            <th class={cn(th, 'text-right')}>{t('usage.report.tokens')}</th>
            <th class={cn(th, 'text-right')}>{t('usage.report.share')}</th>
          </tr>
        </thead>
        <tbody>
          {#each r.categories as c, i (i)}
            <tr class="border-b border-border last:border-0">
              <td class={cn(td, c.kind === 'used' ? 'text-body' : 'text-muted-foreground')}>
                {c.name}{#if KIND[c.kind]}<span class="ml-1.5 text-faint">
                    {t(KIND[c.kind] as MessageKey)}
                  </span>{/if}
              </td>
              <td class={cn(td, 'text-right font-mono tabular-nums')}>{formatTokens(c.tokens)}</td>
              <td class={cn(td, 'text-right font-mono text-muted-foreground tabular-nums')}>
                {share(c.tokens, r.maxTokens)}
              </td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
    {#if r.memoryFiles.length > 0}
      <div class="overflow-x-auto rounded-lg border border-border">
        <table class="w-full border-collapse">
          <thead class="border-b border-border bg-hover/40">
            <tr>
              <th class={th}>{t('usage.files')}</th>
              <th class={cn(th, 'text-right')}>{t('usage.report.tokens')}</th>
            </tr>
          </thead>
          <tbody>
            {#each r.memoryFiles as f, i (i)}
              <tr class="border-b border-border last:border-0">
                <td class={cn(td, 'max-w-0 truncate font-mono text-[12px] text-body')} title={f.path}>
                  {f.path}<span class="ml-1.5 font-sans text-faint">{f.type}</span>
                </td>
                <td class={cn(td, 'text-right font-mono tabular-nums')}>{formatTokens(f.tokens)}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    {/if}
    {#if r.mcpTools.length > 0 || r.skills.items.length > 0 || r.agents.length > 0}
      <div class="overflow-x-auto rounded-lg border border-border">
        <table class="w-full border-collapse">
          <tbody>
            {#each r.mcpTools as tool, i (`m${i}`)}
              <tr class="border-b border-border last:border-0">
                <td class={cn(td, 'text-faint')}>{t('usage.mcpTools')}</td>
                <td class={cn(td, 'text-body')}>{tool.name}</td>
                <td class={cn(td, 'text-right font-mono tabular-nums')}>{formatTokens(tool.tokens)}</td>
              </tr>
            {/each}
            {#each r.skills.items as skill, i (`s${i}`)}
              <tr class="border-b border-border last:border-0">
                <td class={cn(td, 'text-faint')}>{t('usage.skills')}</td>
                <td class={cn(td, 'text-body')}>{skill.name}</td>
                <td class={cn(td, 'text-right font-mono tabular-nums')}>{formatTokens(skill.tokens)}</td>
              </tr>
            {/each}
            {#each r.agents as agent, i (`a${i}`)}
              <tr class="border-b border-border last:border-0">
                <td class={cn(td, 'text-faint')}>{t('usage.agents')}</td>
                <td class={cn(td, 'text-body')}>{agent.agentType}</td>
                <td class={cn(td, 'text-right font-mono tabular-nums')}>{formatTokens(agent.tokens)}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    {/if}
  {:else}
    {@const r = report.report}
    <p class="text-[13px] font-medium text-foreground">{t('usage.report.usage')}</p>
    {#if r.limits === null}
      <p class="text-[12.5px] text-muted-foreground">{t('usage.report.noLimits')}</p>
    {:else}
      <div class="overflow-x-auto rounded-lg border border-border">
        <table class="w-full border-collapse">
          <thead class="border-b border-border bg-hover/40">
            <tr>
              <th class={th}>{t('usage.report.meter')}</th>
              <th class={cn(th, 'text-right')}>{t('usage.report.used')}</th>
              <th class={cn(th, 'text-right')}>{t('usage.report.resets')}</th>
            </tr>
          </thead>
          <tbody>
            {#each r.limits as row, i (i)}
              {@const warn = row.severity === 'warning' || row.severity === 'critical'}
              <tr class="border-b border-border last:border-0" data-meter={row.kind}>
                <td class={cn(td, 'text-body')}>{meter(row)}</td>
                <td class={cn(td, 'text-right font-mono tabular-nums', warn && 'text-state-attention')}>
                  {row.percent === null ? '–' : `${Math.round(row.percent)}%`}
                </td>
                <td class={cn(td, 'text-right text-muted-foreground')}>
                  {row.resetsAt === null ? '–' : formatWhen(row.resetsAt, now)}
                </td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    {/if}
    {#if r.costUsd !== null || r.linesAdded !== null}
      <p class="text-[12px] text-muted-foreground">
        {t('usage.report.session')}:
        {#if r.costUsd !== null}
          <span title={t('usage.costNote')}>{t('usage.costEstimate', { cost: formatCost(r.costUsd) })}</span>
        {/if}
        {#if r.linesAdded !== null}
          {#if r.costUsd !== null}·{/if}
          {t('usage.report.lines', { added: r.linesAdded, removed: r.linesRemoved ?? 0 })}
        {/if}
      </p>
    {/if}
  {/if}
</div>
