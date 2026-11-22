<script lang="ts">
  // The chat's side panel (docs/design/chat-structured.md 5): Changes (edits of this chat
  // per file), Todos (the latest list), Usage (tokens, context, the cost estimate, plan
  // limits as of when they were reported).
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import FileDiff from '@lucide/svelte/icons/file-diff';
  import Gauge from '@lucide/svelte/icons/gauge';
  import ListTodo from '@lucide/svelte/icons/list-todo';
  import type { Component } from 'svelte';
  import * as Tabs from '$lib/components/ui/tabs/index.js';
  import DiffView from '$lib/components/cards/DiffView.svelte';
  import { formatClock, formatCost, formatDuration, formatTokens } from '$lib/chat/format';
  import type { ToolItem } from '$lib/chat/timeline.svelte';
  import { baseName, relativePath, totalCounts } from '$lib/chat/tools';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import { ui } from '$lib/stores';
  import type { LiveSession } from '$lib/stores/sessions.svelte';
  import { PANEL_TABS, type PanelTab } from '$lib/stores/ui.svelte';
  import { cn } from '$lib/utils';
  import TodoCard from './TodoCard.svelte';

  let { session, cwd }: { session: LiveSession | undefined; cwd: string | null } = $props();
  const t = i18n.t;
  const tab: Record<PanelTab, { label: MessageKey; empty: MessageKey; icon: Component<{ class?: string }> }> =
    {
      changes: { label: 'panel.changes', empty: 'panel.changes.empty', icon: FileDiff },
      todos: { label: 'panel.todos', empty: 'panel.todos.empty', icon: ListTodo },
      usage: { label: 'panel.usage', empty: 'panel.usage.empty', icon: Gauge },
    };

  interface FileChanges {
    path: string;
    tools: ToolItem[];
    added: number;
    removed: number;
  }

  let files = $derived.by((): FileChanges[] => {
    // A local grouping inside a derived value, not state.
    // eslint-disable-next-line svelte/prefer-svelte-reactivity
    const byPath = new Map<string, FileChanges>();
    for (const tool of session?.timeline.edits ?? []) {
      const input = tool.input as Record<string, unknown> | null;
      const path = typeof input?.file_path === 'string' ? input.file_path : tool.name;
      const entry = byPath.get(path) ?? { path, tools: [], added: 0, removed: 0 };
      const counts = totalCounts(tool.diffs ?? []);
      entry.tools.push(tool);
      entry.added += counts.added;
      entry.removed += counts.removed;
      byPath.delete(path);
      byPath.set(path, entry);
    }
    return [...byPath.values()].reverse();
  });
  let openFile = $state<string | null>(null);

  let usage = $derived(session?.timeline.usage ?? null);
  let limits = $derived(session?.timeline.rateLimits ?? null);
  let todos = $derived(session?.timeline.todos ?? []);
  let now = $state(Date.now());

  const windowLabel = (w: string): string =>
    w === 'five_hour' ? t('usage.window.fiveHour') : w === 'seven_day' ? t('usage.window.sevenDay') : w;
</script>

{#snippet empty(name: PanelTab)}
  {@const Icon = tab[name].icon}
  <div class="flex flex-1 flex-col items-center justify-center gap-3 px-8 text-center">
    <span class="grid size-10 place-items-center rounded-full border border-border bg-hover">
      <Icon class="size-[18px] text-muted-foreground" />
    </span>
    <p class="max-w-60 text-[13px] leading-5 text-muted-foreground">{t(tab[name].empty)}</p>
  </div>
{/snippet}

{#snippet stat(label: string, value: string, title?: string)}
  <div class="flex items-baseline justify-between gap-3 py-1 text-[12.5px]" {title}>
    <dt class="text-muted-foreground">{label}</dt>
    <dd class="font-mono text-foreground tabular-nums">{value}</dd>
  </div>
{/snippet}

<aside
  aria-label={t('panel.label')}
  class="flex w-[340px] shrink-0 flex-col border-l border-border bg-sidebar max-[1100px]:w-[290px]"
>
  <Tabs.Root bind:value={ui.panelTab} class="flex min-h-0 flex-1 flex-col">
    <div class="flex h-[52px] shrink-0 items-center border-b border-border px-2.5">
      <Tabs.List class="gap-0.5">
        {#each PANEL_TABS as name (name)}
          <Tabs.Trigger value={name}>{t(tab[name].label)}</Tabs.Trigger>
        {/each}
      </Tabs.List>
    </div>

    <Tabs.Content value="changes" class="flex min-h-0 flex-1 flex-col">
      {#if files.length === 0}
        {@render empty('changes')}
      {:else}
        <p class="px-4 pt-3 pb-1.5 text-[12px] text-muted-foreground">
          {t(files.length === 1 ? 'changes.files.one' : 'changes.files', { count: files.length })}
        </p>
        <ul class="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
          {#each files as file (file.path)}
            <li>
              <button
                type="button"
                class="group flex h-9 w-full items-center gap-2 rounded-md px-2 text-left text-[12.5px] hover:bg-hover"
                aria-expanded={openFile === file.path}
                title={file.path}
                onclick={() => (openFile = openFile === file.path ? null : file.path)}
              >
                <ChevronRight
                  class={cn(
                    'size-3.5 shrink-0 text-faint transition-transform duration-150',
                    openFile === file.path && 'rotate-90',
                  )}
                />
                <span class="min-w-0 flex-1 truncate">
                  <span class="font-medium text-foreground">{baseName(file.path)}</span>
                  <span class="ml-1.5 text-faint">
                    {relativePath(file.path, cwd).split('/').slice(0, -1).join('/')}
                  </span>
                </span>
                <span class="shrink-0 font-mono text-[11.5px] tabular-nums">
                  <span class="text-state-done">+{file.added}</span>
                  <span class="text-state-error">−{file.removed}</span>
                </span>
              </button>
              {#if openFile === file.path}
                <div class="flex flex-col gap-2 px-1 pt-1 pb-3">
                  {#each file.tools as tool (tool.key)}
                    {#if tool.diffs}<DiffView
                        diffs={tool.diffs.map((d) => ({ ...d, file: relativePath(d.file, cwd) }))}
                      />{/if}
                  {/each}
                </div>
              {/if}
            </li>
          {/each}
        </ul>
      {/if}
    </Tabs.Content>

    <Tabs.Content value="todos" class="flex min-h-0 flex-1 flex-col">
      {#if todos.length === 0}
        {@render empty('todos')}
      {:else}
        <div class="min-h-0 flex-1 overflow-y-auto px-4 py-3.5">
          <TodoCard {todos} collapsible={false} />
        </div>
      {/if}
    </Tabs.Content>

    <Tabs.Content value="usage" class="flex min-h-0 flex-1 flex-col">
      {#if !usage || (usage.turns === 0 && usage.contextTokens === null && !limits)}
        {@render empty('usage')}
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
    </Tabs.Content>
  </Tabs.Root>
</aside>
