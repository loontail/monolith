<script lang="ts">
  // Consecutive reads and searches as one row ("Explored 3 files, 2 searches"), and
  // consecutive edits and writes as one ("Edited 3 files +10 −2", ux-audit P1-7); it
  // expands to the single rows.
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import { editSummary, groupSummary, type GroupKind, type ToolItem } from '$lib/chat/timeline.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import { cn } from '$lib/utils';
  import ToolIcon from './ToolIcon.svelte';
  import ToolRow from './ToolRow.svelte';

  let {
    tools,
    cwd,
    group = 'explore',
  }: { tools: ToolItem[]; cwd: string | null; group?: GroupKind } = $props();
  const t = i18n.t;
  let open = $state(false);
  let explore = $derived(groupSummary(tools));
  let edits = $derived(group === 'edit' ? editSummary(tools) : null);
  let running = $derived(edits ? edits.running : explore.running);
  let failed = $derived(edits ? edits.failed : explore.failed);
  let parts = $derived(
    edits
      ? [t(edits.files === 1 ? 'tool.group.files.one' : 'tool.group.files', { count: edits.files })]
      : [
          explore.reads > 0
            ? t(explore.reads === 1 ? 'tool.group.files.one' : 'tool.group.files', { count: explore.reads })
            : null,
          explore.searches > 0
            ? t(explore.searches === 1 ? 'tool.group.searches.one' : 'tool.group.searches', {
                count: explore.searches,
              })
            : null,
        ].filter(Boolean),
  );
  let verb = $derived(
    edits
      ? t(running ? 'tool.group.editing' : 'tool.group.edited')
      : t(running ? 'tool.group.running' : 'tool.group.done'),
  );
</script>

<div data-tool-group={group}>
  <button
    type="button"
    class="group/tool -mx-2 flex h-8 w-[calc(100%+16px)] items-center gap-2.5 rounded-lg px-2 text-left text-[13px] transition-colors duration-150 hover:bg-hover"
    aria-expanded={open}
    onclick={() => (open = !open)}
  >
    <ToolIcon kind={edits ? 'edits' : 'group'} phase={running ? 'running' : 'done'} />
    <span class={cn('shrink-0 text-muted-foreground', running && 'shimmer')}>{verb}</span>
    <span class="min-w-0 truncate text-body">{parts.join(', ')}</span>
    {#if edits && (edits.added > 0 || edits.removed > 0)}
      <span class="shrink-0 font-mono text-[11.5px] tabular-nums" data-edit-counts>
        <span class="text-state-done">+{edits.added}</span>
        {#if edits.removed > 0}<span class="ml-0.5 text-state-error">−{edits.removed}</span>{/if}
      </span>
    {/if}
    {#if failed > 0}
      <span class="shrink-0 text-[11.5px] text-state-error">
        {t('tool.group.failed', { count: failed })}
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
