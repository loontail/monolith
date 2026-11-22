<script lang="ts">
  // One 32px navigation row of the sidebar.
  import type { Component } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import { cn } from '$lib/utils';

  let {
    icon: Icon,
    label,
    count,
    active = false,
    class: className,
    ...rest
  }: HTMLButtonAttributes & {
    icon: Component<{ class?: string }>;
    label: string;
    count?: number;
    active?: boolean;
  } = $props();
</script>

<button
  type="button"
  {...rest}
  aria-current={active ? 'page' : undefined}
  class={cn(
    'flex h-8 w-full items-center gap-2.5 rounded-md px-2 text-left text-[13px] text-body transition-colors duration-150 hover:bg-hover hover:text-foreground',
    active && 'bg-selected text-foreground',
    className,
  )}
>
  <Icon class="size-4 shrink-0 text-muted-foreground" />
  <span class="min-w-0 flex-1 truncate">{label}</span>
  {#if count !== undefined}
    <span class="text-[12px] text-faint tabular-nums">{count}</span>
  {/if}
</button>
