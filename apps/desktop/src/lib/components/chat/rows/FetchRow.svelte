<script lang="ts">
  // A page fetch: in 2.1.330 Claude reads pages through the `web-fetch` subagent, so each
  // fetch would be a whole agent block (orchestration G18). It reads as one compact row,
  // "Fetched <host>", that expands to the agent's own rows and its report.
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import Markdown from '$lib/components/markdown/Markdown.svelte';
  import { chatRows, type SubagentItem } from '$lib/chat/timeline.svelte';
  import { fetchTarget } from '$lib/chat/tools';
  import { i18n } from '$lib/i18n/index.svelte';
  import { links as linkDialog } from '$lib/stores';
  import { cn } from '$lib/utils';
  import ChatRowView from './ChatRowView.svelte';
  import ToolIcon from './ToolIcon.svelte';

  let { item, cwd }: { item: SubagentItem; cwd: string | null } = $props();
  const t = i18n.t;
  let open = $state(false);
  let target = $derived(fetchTarget(item.input));
  let rows = $derived(open ? chatRows(item.children) : []);
  let report = $derived(item.result?.text.trim() ?? '');
</script>

<div data-fetch-agent data-phase={item.phase}>
  <button
    type="button"
    class="group/tool -mx-2 flex h-8 w-[calc(100%+16px)] min-w-0 items-center gap-2.5 rounded-lg px-2 text-left text-[13px] transition-colors duration-150 hover:bg-hover"
    aria-expanded={open}
    title={target?.url ?? item.description}
    onclick={() => (open = !open)}
  >
    <ToolIcon kind="web" phase={item.phase} />
    <span class="flex min-w-0 items-baseline gap-1.5 overflow-hidden whitespace-nowrap">
      <span class={cn('shrink-0 text-muted-foreground', item.phase === 'running' && 'shimmer')}>
        {t(item.phase === 'running' ? 'tool.fetch.running' : 'tool.fetch.done')}
      </span>
      <code class="min-w-0 truncate font-mono text-[12.5px] text-body">
        {target?.host ?? item.description}
      </code>
    </span>
    {#if item.phase === 'failed'}
      <span class="shrink-0 text-[12px] text-state-error">{t('tool.failed')}</span>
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
    <div class="mt-1 mb-2 ml-[26px] flex flex-col gap-2">
      {#if target}
        <p class="flex min-w-0 items-baseline gap-2 text-[12.5px]">
          <span class="shrink-0 text-faint">{t('tool.address')}</span>
          <button
            type="button"
            class="min-w-0 truncate text-left text-body underline decoration-foreground/30 underline-offset-[3px] hover:decoration-foreground"
            title={target.url}
            onclick={() => linkDialog.request(target?.url ?? '')}
          >
            {target.url}
          </button>
        </p>
      {/if}
      {#if rows.length > 0}
        <div class="border-l border-border pl-[17px]">
          {#each rows as row (row.key)}
            <ChatRowView {row} {cwd} nested />
          {/each}
        </div>
      {/if}
      {#if report}
        <div class="rounded-lg border border-border bg-code px-3.5 py-2.5">
          <Markdown text={report} compact />
        </div>
      {/if}
      {#if item.error}
        <p class="font-mono text-[12px] text-state-error select-text">{item.error}</p>
      {/if}
    </div>
  {/if}
</div>
