<script lang="ts">
  // DEV ONLY (W3-13 phase A2). Slim panel tabs for the bottom panel and the context panel's
  // sections: 12 px labels, no surface, the active one in full text with a 1.5 px line under
  // it at the strip's bottom edge (VS Code's panel tabs, calmer). The strip's height comes
  // from the parent (28 px for the bottom panel, 32 px for the context panel's sections).
  import { cn } from '$lib/utils';

  let {
    items,
    active,
  }: {
    items: readonly { id: string; label: string; count?: number }[];
    active: string | null;
  } = $props();
</script>

<div class="flex h-full min-w-0 items-stretch gap-3 overflow-hidden" role="tablist">
  {#each items as item (item.id)}
    {@const on = item.id === active}
    <span
      role="tab"
      aria-selected={on}
      class={cn(
        'relative flex shrink-0 items-center gap-1 text-[12px] whitespace-nowrap text-muted-foreground',
        on && 'text-foreground',
      )}
    >
      {item.label}
      {#if item.count}
        <span class="text-[11px] text-faint tabular-nums">{item.count}</span>
      {/if}
      {#if on}
        <span class="absolute inset-x-0 bottom-0 h-[1.5px] rounded-full bg-foreground/75" aria-hidden="true"
        ></span>
      {/if}
    </span>
  {/each}
</div>
