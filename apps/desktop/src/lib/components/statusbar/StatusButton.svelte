<script lang="ts">
  // One status bar item that does something on a click (W3-11): 18 px tall in the 22 px bar,
  // its text in the bar's quiet grey until hovered; `attention` and `error` colour it. A
  // popover trigger spreads its props onto it.
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import { cn } from '$lib/utils';

  let {
    tone = 'default',
    class: className,
    children,
    ...rest
  }: HTMLButtonAttributes & {
    tone?: 'default' | 'attention' | 'error';
    children: Snippet;
  } = $props();
</script>

<button
  type="button"
  {...rest}
  class={cn(
    'flex h-[18px] min-w-0 items-center gap-1 rounded-xs px-1.5 whitespace-nowrap transition-colors hover:bg-hover hover:text-fg focus-visible:ring-1 focus-visible:ring-primary focus-visible:outline-none aria-expanded:bg-hover aria-expanded:text-fg',
    tone === 'attention' && 'text-attention hover:text-attention aria-expanded:text-attention',
    tone === 'error' && 'text-error hover:text-error aria-expanded:text-error',
    className,
  )}
>
  {@render children()}
</button>
