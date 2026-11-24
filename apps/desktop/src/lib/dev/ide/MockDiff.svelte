<script lang="ts">
  // DEV ONLY (W3-13 phase A). A static diff tab (W4-03 and W4-04 register the real kinds):
  // the working tree against HEAD, unified, with old and new line numbers. Added and removed
  // lines are tinted at about 10%, and the +/− signs carry the meaning (ux-patterns 6.5).
  import Bot from '@lucide/svelte/icons/bot';
  import { diffLines, type DiffLine } from '$lib/cards/diff';
  import { cn } from '$lib/utils';
  import { LIB_DIFF } from './fixtures';

  interface Row extends DiffLine {
    old: number | null;
    new: number | null;
  }

  let rows = $derived.by((): Row[] => {
    let a = 0;
    let b = 0;
    return diffLines(LIB_DIFF.old, LIB_DIFF.new).map((line) => ({
      ...line,
      old: line.kind === 'add' ? null : ++a,
      new: line.kind === 'del' ? null : ++b,
    }));
  });
  let added = $derived(rows.filter((r) => r.kind === 'add').length);
  let removed = $derived(rows.filter((r) => r.kind === 'del').length);
</script>

<div class="flex h-full min-h-0 flex-col bg-background">
  <div class="flex h-10 shrink-0 items-center gap-3 border-b border-border px-4 text-[12px]">
    <span class="min-w-0 truncate text-muted-foreground">{LIB_DIFF.path}</span>
    <span class="shrink-0 text-faint">Working tree ↔ HEAD</span>
    <span class="shrink-0 font-mono text-[11.5px]">
      <span class="text-state-done">+{added}</span> <span class="text-state-error">−{removed}</span>
    </span>
    <span class="ml-auto flex shrink-0 items-center gap-1.5 text-muted-foreground">
      <Bot class="size-3.5" />by a chat
    </span>
    <span class="flex shrink-0 rounded-md p-0.5 ring-1 ring-border">
      <span class="rounded-[5px] bg-selected px-1.5 py-px text-foreground">Unified</span>
      <span class="px-1.5 py-px text-faint">Split</span>
    </span>
  </div>
  <div class="min-h-0 flex-1 overflow-hidden py-2 font-mono text-[12.5px] leading-5">
    {#each rows as row, i (i)}
      <div
        class={cn(
          'flex',
          row.kind === 'add' && 'bg-[color-mix(in_srgb,var(--state-done)_11%,transparent)]',
          row.kind === 'del' && 'bg-[color-mix(in_srgb,var(--state-error)_11%,transparent)]',
        )}
      >
        <span class="w-10 shrink-0 pr-2 text-right text-faint tabular-nums">{row.old ?? ''}</span>
        <span class="w-10 shrink-0 pr-2 text-right text-faint tabular-nums">{row.new ?? ''}</span>
        <span
          class={cn(
            'w-6 shrink-0 text-center',
            row.kind === 'add' && 'text-state-done',
            row.kind === 'del' && 'text-state-error',
          )}
        >
          {row.kind === 'add' ? '+' : row.kind === 'del' ? '−' : ''}
        </span>
        <span class="min-w-0 pr-6 whitespace-pre text-body">{row.text}</span>
      </div>
    {/each}
  </div>
</div>
