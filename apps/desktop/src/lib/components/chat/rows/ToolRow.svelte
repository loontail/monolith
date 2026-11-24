<script lang="ts">
  // One tool call as a compact row: an icon by kind, a verb plus its target, a spinner
  // while it runs and a red mark when it failed. It expands to the input and result. When
  // its permission card was answered, the row says how (the card folds into it, P0-4).
  // Hidden characters in the target show as tokens (BT-06).
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import type { ToolItem } from '$lib/chat/timeline.svelte';
  import { toolView } from '$lib/chat/tools';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import { sessions } from '$lib/stores';
  import { cn } from '$lib/utils';
  import VisibleText from '../../cards/VisibleText.svelte';
  import ToolDetails from './ToolDetails.svelte';
  import ToolIcon from './ToolIcon.svelte';

  let { tool, cwd }: { tool: ToolItem; cwd: string | null } = $props();
  const t = i18n.t;
  let open = $state(false);

  let view = $derived(
    toolView(
      {
        name: tool.name,
        kind: tool.toolKind,
        input: tool.input,
        phase: tool.phase,
        result: tool.result,
        mcpServer: tool.mcpServer,
      },
      cwd,
      tool.toolKind === 'edit' || tool.toolKind === 'write' ? tool.diffs : null,
    ),
  );
  const FOLD: Record<string, MessageKey> = {
    allowOnce: 'card.fold.allowOnce',
    allowSession: 'card.fold.allowSession',
    allowAlways: 'card.fold.allowAlways',
    deny: 'card.fold.deny',
  };
  let answered = $derived.by(() => {
    const card = sessions.cardForTool(tool.key);
    if (!card || card.status !== 'answered' || card.request.kind.type !== 'permission') return null;
    const option = card.request.options.find((o) => o.id === card.answeredWith);
    return { key: FOLD[option?.kind ?? ''] ?? 'card.fold.other', deny: option?.kind === 'deny' };
  });
  let duration = $derived.by(() => {
    const ms = tool.durationMs;
    if (ms === null || ms < 100) return '';
    return ms < 10_000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.round(ms / 1000)}s`;
  });
</script>

<div data-tool-row={tool.toolKind} data-phase={tool.phase}>
  <button
    type="button"
    class="group/tool -mx-2 flex h-8 w-[calc(100%+16px)] min-w-0 items-center gap-2.5 rounded-lg px-2 text-left text-[13px] transition-colors duration-150 hover:bg-hover"
    aria-expanded={open}
    title={view.title}
    onclick={() => (open = !open)}
  >
    <ToolIcon kind={tool.toolKind} phase={tool.phase} />
    <span class="flex min-w-0 items-baseline gap-1.5 overflow-hidden whitespace-nowrap">
      <span class={cn('shrink-0 text-muted-foreground', tool.phase === 'running' && 'shimmer')}>
        {t(view.verb)}
      </span>
      {#if view.target}
        <code class="min-w-0 truncate font-mono text-[12.5px] text-body">
          <VisibleText text={view.target} />
        </code>
      {/if}
      {#if view.note}
        <span class="shrink-0 text-faint">
          {t(view.note.key, {
            count: view.note.count ?? 0,
            name: view.note.name ?? '',
            total: view.note.total ?? 0,
          })}
        </span>
      {/if}
    </span>
    {#if view.counts && (view.counts.added > 0 || view.counts.removed > 0)}
      <span class="shrink-0 font-mono text-[11.5px] tabular-nums">
        <span class="text-state-done">+{view.counts.added}</span>
        {#if view.counts.removed > 0}<span class="ml-0.5 text-state-error">−{view.counts.removed}</span>{/if}
      </span>
    {/if}
    {#if answered}
      <span
        class={cn('shrink-0 text-[12px]', answered.deny ? 'text-state-error' : 'text-faint')}
        data-tool-answer
      >
        · {t(answered.key)}
      </span>
    {/if}
    {#if tool.phase === 'failed' && !answered?.deny}
      <span class="shrink-0 text-[12px] text-state-error">{t('tool.failed')}</span>
    {/if}
    {#if duration}
      <span
        class="shrink-0 text-[11.5px] text-faint tabular-nums opacity-0 transition-opacity duration-150 group-hover/tool:opacity-100"
      >
        {duration}
      </span>
    {/if}
    <ChevronRight
      class={cn(
        'size-3.5 shrink-0 text-faint opacity-0 transition-[transform,opacity] duration-150 group-hover/tool:opacity-100',
        open && 'rotate-90 opacity-100',
      )}
    />
    <span class="flex-1"></span>
  </button>
  {#if open}
    <ToolDetails {tool} {cwd} />
  {/if}
</div>
