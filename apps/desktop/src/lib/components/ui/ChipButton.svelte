<script lang="ts">
  // One pill that does something once (Edit, Blame of a file in the Git tab), beside the pills of
  // `Chips` and `ChipToggle`: their look, never on; one that opens a menu (`trailing` a chevron) is
  // on while the menu is open.
  import { chipLook } from './chip';
  import Pressable from './Pressable.svelte';
  import type { ChipButtonProps } from './types';
  import { cn } from '$lib/utils';

  let { label, trailing: Trailing, class: className, ...rest }: ChipButtonProps = $props();
</script>

<Pressable
  {...rest}
  class={cn(
    chipLook(false),
    Trailing &&
      'gap-1 pr-1.5 aria-expanded:border-line-strong aria-expanded:bg-selected aria-expanded:text-fg glass:pr-[7px]',
    className,
  )}
>
  {label}{#if Trailing}<Trailing size={12} class="shrink-0" />{/if}
</Pressable>
