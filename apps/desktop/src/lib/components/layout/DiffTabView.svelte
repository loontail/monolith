<script lang="ts">
  // A diff tab's view until W4-03's review replaces it (one line in tab-kinds.ts): the edits
  // the tab's chat made to the file, as the Changes tab shows them, built from the tool
  // inputs only (brief 8.4; the file on disk is never read here).
  import DiffView from '$lib/components/cards/DiffView.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import { sessions, ui } from '$lib/stores';
  import type { TabViewProps } from './tab-kinds';

  let { tab }: TabViewProps = $props();
  const t = i18n.t;

  const norm = (p: string) => p.replaceAll('\\', '/').toLowerCase();
  let chatId = $derived(tab.chatId ?? ui.chatId);
  let live = $derived(chatId ? sessions.get(chatId) : undefined);
  let want = $derived(tab.target ? norm(`${tab.target.base}/${tab.target.path}`) : '');
  let diffs = $derived(
    (live?.timeline.edits ?? [])
      .filter((tool) => {
        const path = (tool.input as Record<string, unknown> | null)?.file_path;
        return typeof path === 'string' && norm(path) === want;
      })
      .flatMap((tool) => tool.diffs ?? []),
  );
</script>

<div class="flex h-full min-h-0 flex-col bg-background" data-diff-view>
  <div class="flex h-8 shrink-0 items-center gap-2 border-b border-border px-4 text-[12px]">
    <span class="truncate text-muted-foreground">{tab.target?.path ?? tab.title}</span>
    <span class="text-faint">{t('layout.diff.title')}</span>
  </div>
  <div class="min-h-0 flex-1 overflow-auto p-4">
    {#if diffs.length > 0}
      <div class="mx-auto max-w-[960px]"><DiffView {diffs} collapseBig={false} /></div>
    {:else}
      <p class="text-[13px] text-faint">{t('layout.diff.empty')}</p>
    {/if}
  </div>
</div>
