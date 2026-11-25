<script lang="ts">
  // One 32px navigation row of the sidebar.
  import type { Component, Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import { cn } from '$lib/utils';

  let {
    icon: Icon,
    label,
    count,
    active = false,
    trailing,
    class: className,
    ...rest
  }: HTMLButtonAttributes & {
    icon: Component<{ class?: string }>;
    label: string;
    count?: number;
    active?: boolean;
    /** After the count (the Archived section's chevron, W3-08). */
    trailing?: Snippet;
  } = $props();
</script>

<button
  type="button"
  {...rest}
  aria-current={active ? 'page' : undefined}
  class={cn(
    'flex h-8 w-full items-center gap-2.5 rounded-sm px-2 text-left text-base text-nav transition-colors',
    active ? 'bg-selected text-fg' : 'hover:bg-hover hover:text-fg',
    className,
  )}
>
  <Icon class="size-4 shrink-0 text-muted" />
  <span class="min-w-0 flex-1 truncate">{label}</span>
  {#if count !== undefined}
    <span class="text-caption text-faint tabular-nums">{count}</span>
  {/if}
  {@render trailing?.()}
</button>
