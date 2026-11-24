<script lang="ts">
  // A subagent ("Agent · Explore · Find the PTY code"): a collapsible block that holds its
  // own rows, with a live count of its tool calls while it runs, and its report at the end.
  // One launched in the background reads "Running in background" until its task ends, then
  // its task's status and summary (CU-05; docs/design/activity.md).
  import Bot from '@lucide/svelte/icons/bot';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import CircleX from '@lucide/svelte/icons/circle-x';
  import LoaderCircle from '@lucide/svelte/icons/loader-circle';
  import { untrack } from 'svelte';
  import Markdown from '$lib/components/markdown/Markdown.svelte';
  import { chatRows, type SubagentItem } from '$lib/chat/timeline.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import { cn } from '$lib/utils';
  import ChatRowView from './ChatRowView.svelte';

  let { item, cwd }: { item: SubagentItem; cwd: string | null } = $props();
  const t = i18n.t;
  // Open while it works when first shown; history starts folded. Never folds by itself.
  let open = $state(untrack(() => item.phase === 'running'));
  let reportOpen = $state(false);

  let rows = $derived(open ? chatRows(item.children) : []);
  let report = $derived(item.result?.text.trim() ?? '');
</script>

<div
  class="overflow-hidden rounded-xl border border-border bg-card/60"
  data-subagent
  data-phase={item.phase}
  data-background={item.background ? (item.taskStatus ?? 'running') : undefined}
>
  <button
    type="button"
    class="group/agent flex h-10 w-full min-w-0 items-center gap-2.5 px-3 text-left text-[13px] transition-colors duration-150 hover:bg-hover"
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
        <span class="shrink-0 text-body">{item.agentType}</span>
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
    <ChevronRight
      class={cn('size-3.5 shrink-0 text-faint transition-transform duration-150', open && 'rotate-90')}
    />
  </button>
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
      {#if item.summary}
        <p class="mt-1.5 px-0.5 text-[12.5px] leading-5 text-muted-foreground select-text">{item.summary}</p>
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
