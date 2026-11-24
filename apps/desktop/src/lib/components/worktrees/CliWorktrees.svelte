<script lang="ts">
  // The CLI's own worktrees (`.claude\worktrees\*`): listed with their branch and lock, never
  // touched (BG-52, BG-62; V1 F18: EnterWorktree leaves them locked).
  import { i18n } from '$lib/i18n/index.svelte';
  import type { ForeignWorktree } from '$lib/runtime/types';

  let { items }: { items: readonly ForeignWorktree[] } = $props();
  const t = i18n.t;
</script>

<ul class="mt-1.5 flex flex-col gap-1">
  {#each items as cli (cli.path)}
    <li
      class="flex items-baseline gap-2 rounded-lg border border-border bg-card px-3 py-1.5"
      data-cli-worktree
      data-locked={cli.locked ? '' : undefined}
    >
      <span class="min-w-0 flex-1 font-mono text-[12px] break-all text-muted-foreground select-text">
        {cli.path}
      </span>
      {#if cli.branch}
        <span class="shrink-0 font-mono text-[11.5px] text-faint">{cli.branch}</span>
      {/if}
      {#if cli.locked}
        <span class="shrink-0 text-[11px] text-faint">{t('worktree.cli.locked')}</span>
      {/if}
    </li>
  {/each}
</ul>
