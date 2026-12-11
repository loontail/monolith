<script lang="ts">
  // The answer to a typed `/context` or `/usage`, as tables from its structured copy
  // (`context_usage`, `usage_report`) instead of the CLI's text. The
  // `/usage` rows are the server's, in its order. Data to show only (hard constraint 5).
  import type { AnswerReport, UsageLimitRow } from '$lib/chat/events';
  import { formatCost } from '$lib/chat/format';
  import { formatWhen } from '$lib/chat/usage';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import { CutText, Tip } from '@monolith/design-system';
  import { shortTokens } from '$lib/usage/tokens';
  import { cn } from '@monolith/design-system/utils';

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
  const th = 'px-2.5 py-1.5 text-left text-caption font-medium text-faint';
  const td = 'px-2.5 py-1.5 text-label';
</script>

<div class="my-1 flex flex-col gap-3" data-usage-answer={report.kind}>
  {#if report.kind === 'context'}
    {@const r = report.report}
    <p class="text-base text-fg">
      <span class="font-medium">{t('usage.report.context')}</span>
      {#if r.maxTokens}
        <span class="ml-2 font-mono text-muted tabular-nums">
          {t('usage.report.contextTotal', {
            used: shortTokens(r.totalTokens),
            window: shortTokens(r.maxTokens),
            percent: Math.round((r.totalTokens / r.maxTokens) * 100),
          })}
        </span>
      {/if}
    </p>
    <div class="overflow-x-auto rounded-md border border-line">
      <table class="w-full border-collapse">
        <thead class="border-b border-line bg-hover">
          <tr>
            <th class={th}>{t('usage.report.category')}</th>
            <th class={cn(th, 'text-right')}>{t('usage.report.tokens')}</th>
            <th class={cn(th, 'text-right')}>{t('usage.report.share')}</th>
          </tr>
        </thead>
        <tbody>
          {#each r.categories as c, i (i)}
            <tr class="border-b border-line last:border-0">
              <td class={cn(td, c.kind === 'used' ? 'text-fg' : 'text-muted')}>
                {c.name}{#if KIND[c.kind]}<span class="ml-1.5 text-faint">
                    {t(KIND[c.kind] as MessageKey)}
                  </span>{/if}
              </td>
              <td class={cn(td, 'text-right font-mono tabular-nums')}>{shortTokens(c.tokens)}</td>
              <td class={cn(td, 'text-right font-mono text-muted tabular-nums')}>
                {share(c.tokens, r.maxTokens)}
              </td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
    {#if r.memoryFiles.length > 0}
      <div class="overflow-x-auto rounded-md border border-line">
        <table class="w-full border-collapse">
          <thead class="border-b border-line bg-hover">
            <tr>
              <th class={th}>{t('usage.files')}</th>
              <th class={cn(th, 'text-right')}>{t('usage.report.tokens')}</th>
            </tr>
          </thead>
          <tbody>
            {#each r.memoryFiles as f, i (i)}
              <tr class="border-b border-line last:border-0">
                <!-- The path gives way from its start; its kind stays. -->
                <td class={cn(td, 'max-w-0')}>
                  <span class="flex min-w-0 items-baseline gap-1.5">
                    <CutText text={f.path} at="start" tip class="font-mono text-caption text-fg" />
                    <span class="shrink-0 text-faint">{f.type}</span>
                  </span>
                </td>
                <td class={cn(td, 'text-right font-mono tabular-nums')}>{shortTokens(f.tokens)}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    {/if}
    {#if r.mcpTools.length > 0 || r.skills.items.length > 0 || r.agents.length > 0}
      <div class="overflow-x-auto rounded-md border border-line">
        <table class="w-full border-collapse">
          <tbody>
            {#each r.mcpTools as tool, i (`m${i}`)}
              <tr class="border-b border-line last:border-0">
                <td class={cn(td, 'text-faint')}>{t('usage.mcpTools')}</td>
                <td class={cn(td, 'text-fg')}>{tool.name}</td>
                <td class={cn(td, 'text-right font-mono tabular-nums')}>{shortTokens(tool.tokens)}</td>
              </tr>
            {/each}
            {#each r.skills.items as skill, i (`s${i}`)}
              <tr class="border-b border-line last:border-0">
                <td class={cn(td, 'text-faint')}>{t('usage.skills')}</td>
                <td class={cn(td, 'text-fg')}>{skill.name}</td>
                <td class={cn(td, 'text-right font-mono tabular-nums')}>{shortTokens(skill.tokens)}</td>
              </tr>
            {/each}
            {#each r.agents as agent, i (`a${i}`)}
              <tr class="border-b border-line last:border-0">
                <td class={cn(td, 'text-faint')}>{t('usage.agents')}</td>
                <td class={cn(td, 'text-fg')}>{agent.agentType}</td>
                <td class={cn(td, 'text-right font-mono tabular-nums')}>{shortTokens(agent.tokens)}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    {/if}
  {:else}
    {@const r = report.report}
    <p class="text-base font-medium text-fg">{t('usage.report.usage')}</p>
    {#if r.limits === null}
      <p class="text-label text-muted">{t('usage.report.noLimits')}</p>
    {:else}
      <div class="overflow-x-auto rounded-md border border-line">
        <table class="w-full border-collapse">
          <thead class="border-b border-line bg-hover">
            <tr>
              <th class={th}>{t('usage.report.meter')}</th>
              <th class={cn(th, 'text-right')}>{t('usage.report.used')}</th>
              <th class={cn(th, 'text-right')}>{t('usage.report.resets')}</th>
            </tr>
          </thead>
          <tbody>
            {#each r.limits as row, i (i)}
              {@const warn = row.severity === 'warning' || row.severity === 'critical'}
              <tr class="border-b border-line last:border-0" data-meter={row.kind}>
                <td class={cn(td, 'text-fg')}>{meter(row)}</td>
                <td class={cn(td, 'text-right font-mono tabular-nums', warn && 'text-attention')}>
                  {row.percent === null ? '–' : `${Math.round(row.percent)}%`}
                </td>
                <td class={cn(td, 'text-right text-muted')}>
                  {row.resetsAt === null ? '–' : formatWhen(row.resetsAt, now)}
                </td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    {/if}
    {#if r.costUsd !== null || r.linesAdded !== null}
      <p class="text-caption text-muted">
        {t('usage.report.session')}:
        {#if r.costUsd !== null}
          <Tip text={t('usage.costNote')}>
            {#snippet children({ props })}
              <span {...props}>{t('usage.costEstimate', { cost: formatCost(r.costUsd) })}</span>
            {/snippet}
          </Tip>
        {/if}
        {#if r.linesAdded !== null}
          {#if r.costUsd !== null}·{/if}
          {t('usage.report.lines', { added: r.linesAdded, removed: r.linesRemoved ?? 0 })}
        {/if}
      </p>
    {/if}
  {/if}
</div>
