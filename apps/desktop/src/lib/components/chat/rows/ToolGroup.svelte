<script lang="ts">
  // Consecutive reads and searches as one row ("Explored 3 files, 2 searches"); it expands
  // to the single rows.
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import { groupSummary, type ToolItem } from '$lib/chat/timeline.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import { cn } from '$lib/utils';
  import ToolIcon from './ToolIcon.svelte';
  import ToolRow from './ToolRow.svelte';

  let { tools, cwd }: { tools: ToolItem[]; cwd: string | null } = $props();
  const t = i18n.t;
  let open = $state(false);
  let summary = $derived(groupSummary(tools));
  let parts = $derived(
    [
      summary.reads > 0
        ? t(summary.reads === 1 ? 'tool.group.files.one' : 'tool.group.files', { count: summary.reads })
        : null,
      summary.searches > 0
        ? t(summary.searches === 1 ? 'tool.group.searches.one' : 'tool.group.searches', {
            count: summary.searches,
          })
        : null,
    ].filter(Boolean),
  );
</script>

<div data-tool-group>
  <button
    type="button"
    class="group/tool -mx-2 flex h-8 w-[calc(100%+16px)] items-center gap-2.5 rounded-lg px-2 text-left text-[13px] transition-colors duration-150 hover:bg-hover"
    aria-expanded={open}
    onclick={() => (open = !open)}
  >
    <ToolIcon kind="group" phase={summary.running ? 'running' : 'done'} />
    <span class={cn('shrink-0 text-muted-foreground', summary.running && 'shimmer')}>
      {summary.running ? t('tool.group.running') : t('tool.group.done')}
    </span>
    <span class="min-w-0 truncate text-body">{parts.join(', ')}</span>
    {#if summary.failed > 0}
      <span class="shrink-0 text-[11.5px] text-state-error">
        {t('tool.group.failed', { count: summary.failed })}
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
    <div class="mt-0.5 ml-[7px] border-l border-border pl-[17px]">
      {#each tools as tool (tool.key)}
        <ToolRow {tool} {cwd} />
      {/each}
    </div>
  {/if}
</div>
