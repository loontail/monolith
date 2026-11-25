<script lang="ts">
  // A subagent ("Agent · Explore · Find the PTY code"): a collapsible block that holds its
  // own rows, with a live count of its tool calls while it runs, and its report at the end.
  // One launched in the background reads "Running in background" until its task ends, then
  // its task's status and summary (CU-05; docs/design/activity.md), and has a small Stop
  // (`session_stop_task`, only on the click). W3-01a: its header adds the task's tokens and
  // time ("Running in background · 14 tool calls · 31k · 1:42"); the Activity tab lists it.
  // W3-02c: a chip names the agent's source ("Agent · triager [Plugin issue-kit]") when the
  // chat knows it (a plugin's name, or a Usage view's breakdown).
  // W3-06b: a finished agent's facts from its structured result (model, tokens, time, lines
  // changed) under its rows.
  import Bot from '@lucide/svelte/icons/bot';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import CircleX from '@lucide/svelte/icons/circle-x';
  import LoaderCircle from '@lucide/svelte/icons/loader-circle';
  import Square from '@lucide/svelte/icons/square';
  import { untrack } from 'svelte';
  import Markdown from '$lib/components/markdown/Markdown.svelte';
  import { callTokens, formatElapsed, taskFacts } from '$lib/activity/model';
  import { agentFacts } from '$lib/chat/cards';
  import { formatTokens } from '$lib/chat/format';
  import { chatRows, type SubagentItem } from '$lib/chat/timeline.svelte';
  import { agentChip } from '$lib/extensions/chips';
  import { i18n } from '$lib/i18n/index.svelte';
  import { sessions } from '$lib/stores';
  import { cn } from '$lib/utils';
  import ChatRowView from './ChatRowView.svelte';
  import { rowSources } from './sources';

  let { item, cwd }: { item: SubagentItem; cwd: string | null } = $props();
  const t = i18n.t;
  const sources = rowSources();
  let agent = $derived(agentChip(item.agentType, sources?.report() ?? null));
  let agentSource = $derived(agent.from ? t(agent.from.key, { name: agent.from.name ?? '' }) : '');
  // Open while it works when first shown; history starts folded. Never folds by itself.
  let open = $state(untrack(() => item.phase === 'running'));
  let reportOpen = $state(false);

  let rows = $derived(open ? chatRows(item.children) : []);
  // The chat that runs this background agent, and its task (the Stop needs both).
  let owner = $derived(item.background ? sessions.taskOwner(item.taskId, item.key) : null);
  let task = $derived(owner?.parts.activity.taskOf(item.taskId, item.key) ?? null);
  let canStop = $derived(!!owner && !!task && task.status === 'running' && owner.running);
  let stopping = $derived(!!task && !!owner?.parts.activity.stopping.includes(task.taskId));

  function stop(): void {
    if (owner && task) void sessions.stopTask(owner.id, task.taskId);
  }
  // The call's result, or the answer a background agent's task ended with.
  let report = $derived(item.result?.text.trim() || (item.report ? (item.summary ?? '') : ''));
  let note = $derived(item.report ? '' : item.summary);

  // A background agent's tokens and time from its task (display only; the clock ticks
  // while it runs).
  let now = $state(Date.now());
  $effect(() => {
    if (!item.backgrounded) return;
    now = Date.now();
    const timer = setInterval(() => (now = Date.now()), 1000);
    return () => clearInterval(timer);
  });
  let facts = $derived(
    task
      ? taskFacts(task, now, {
          usage: owner?.parts.activity.agentUsage.get(item.key),
          total: callTokens(item),
        })
      : null,
  );
  let done = $derived.by(() => {
    const f = agentFacts(item.result?.structured);
    if (!f || f.status !== 'completed') return [];
    return [
      f.model,
      f.tokens !== null ? t('activity.tokens', { tokens: formatTokens(f.tokens) }) : null,
      f.durationMs !== null && f.durationMs >= 1000 ? formatElapsed(f.durationMs) : null,
      f.added || f.removed ? `+${f.added ?? 0} −${f.removed ?? 0}` : null,
    ].filter((x): x is string => !!x);
  });
</script>

<div
  class="relative overflow-hidden rounded-xl border border-border bg-card/60"
  data-subagent
  data-phase={item.phase}
  data-background={item.background ? (item.taskStatus ?? 'running') : undefined}
>
  <button
    type="button"
    class={cn(
      'group/agent flex h-10 w-full min-w-0 items-center gap-2.5 px-3 text-left text-[13px] transition-colors duration-150 hover:bg-hover',
      canStop && 'pr-[76px]',
    )}
    aria-expanded={open}
    onclick={() => (open = !open)}
  >
    <span class="grid size-4 shrink-0 place-items-center">
      {#if item.phase === 'running'}
        <LoaderCircle class="size-[15px] animate-spin text-muted-foreground" />
      {:else if item.phase === 'failed'}
        <CircleX class="size-[15px] text-state-error" strokeWidth={2.25} />
      {:else}
        <Bot class="size-[15px] text-muted-foreground" />
      {/if}
    </span>
    <span class="flex min-w-0 items-baseline gap-1.5 overflow-hidden whitespace-nowrap">
      <span class="shrink-0 font-medium text-foreground">{t('agent.label')}</span>
      {#if item.agentType}
        <span class="shrink-0 text-faint" aria-hidden="true">·</span>
        <span class="shrink-0 text-body" title={item.agentType}>{agent.name}</span>
        {#if agentSource}
          <span
            class="shrink-0 self-center rounded-full border border-border px-1.5 text-[11px] leading-[18px] text-muted-foreground"
            title={t('extensions.chip.agentFrom', { name: item.agentType, source: agentSource })}
            data-agent-chip
          >
            {agentSource}
          </span>
        {/if}
      {/if}
      {#if item.description}
        <span class="shrink-0 text-faint" aria-hidden="true">·</span>
        <span class="min-w-0 truncate text-muted-foreground">{item.description}</span>
      {/if}
    </span>
    <span class="flex-1"></span>
    {#if item.backgrounded}
      <span
        class="shrink-0 rounded-full border border-border px-1.5 text-[11px] leading-[18px] text-muted-foreground"
        title={t('agent.background.hint')}
      >
        {t('agent.background')}
      </span>
    {:else if item.taskStatus === 'failed' || item.taskStatus === 'stopped'}
      <span
        class={cn(
          'shrink-0 text-[11.5px]',
          item.taskStatus === 'failed' ? 'text-state-error' : 'text-muted-foreground',
        )}
      >
        {t(item.taskStatus === 'failed' ? 'agent.background.failed' : 'agent.background.stopped')}
      </span>
    {/if}
    <span
      class={cn(
        'shrink-0 text-[11.5px] tabular-nums',
        item.phase === 'running' ? 'text-muted-foreground' : 'text-faint',
      )}
    >
      {t(item.toolCount === 1 ? 'agent.tools.one' : 'agent.tools', { count: item.toolCount })}
    </span>
    {#if facts && (facts.tokens !== null || facts.elapsedMs >= 1000)}
      <span class="shrink-0 text-[11.5px] text-faint tabular-nums" data-agent-usage>
        · {[
          facts.tokens !== null ? formatTokens(facts.tokens) : '',
          facts.elapsedMs >= 1000 ? formatElapsed(facts.elapsedMs) : '',
        ]
          .filter(Boolean)
          .join(' · ')}
      </span>
    {/if}
    <ChevronRight
      class={cn('size-3.5 shrink-0 text-faint transition-transform duration-150', open && 'rotate-90')}
    />
  </button>
  {#if canStop}
    <button
      type="button"
      class="absolute top-2 right-2.5 flex h-6 items-center gap-1 rounded-md border border-border-strong px-2 text-[11.5px] text-muted-foreground transition-colors duration-150 hover:bg-hover hover:text-foreground disabled:opacity-40"
      title={t('activity.stop.hint')}
      aria-label={t('activity.stop.hint')}
      disabled={stopping}
      data-task-stop
      onclick={stop}
    >
      <Square class="size-3" />{t(stopping ? 'activity.row.stopping' : 'activity.stop')}
    </button>
  {/if}
  {#if open}
    <div class="border-t border-border px-3 pt-1.5 pb-2.5">
      {#if rows.length === 0 && item.phase === 'running'}
        <p class="shimmer px-0.5 py-1.5 text-[12.5px]">
          {t(item.background ? 'agent.background.waiting' : 'agent.running')}
        </p>
      {/if}
      {#each rows as row (row.key)}
        <ChatRowView {row} {cwd} nested />
      {/each}
      {#if done.length > 0}
        <p class="mt-1 px-0.5 text-[11.5px] text-faint tabular-nums" data-agent-facts>{done.join(' · ')}</p>
      {/if}
      {#if note}
        <p class="mt-1.5 px-0.5 text-[12.5px] leading-5 text-muted-foreground select-text">{note}</p>
      {/if}
      {#if report}
        <div class="mt-2 rounded-lg border border-border bg-code">
          <button
            type="button"
            class="flex h-8 w-full items-center gap-2 px-3 text-left text-[12px] text-muted-foreground hover:text-foreground"
            aria-expanded={reportOpen}
            onclick={() => (reportOpen = !reportOpen)}
          >
            <ChevronRight
              class={cn('size-3.5 transition-transform duration-150', reportOpen && 'rotate-90')}
            />
            {t('agent.report')}
          </button>
          {#if reportOpen}
            <div class="border-t border-border px-3.5 py-2.5">
              <Markdown text={report} compact />
            </div>
          {/if}
        </div>
      {/if}
      {#if item.error}
        <p class="mt-2 font-mono text-[12px] text-state-error select-text">{item.error}</p>
      {/if}
    </div>
  {/if}
</div>
