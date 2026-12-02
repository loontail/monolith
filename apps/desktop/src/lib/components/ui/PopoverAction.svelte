<script lang="ts">
  // A row of a popover that does something (not a menu's item: its click is its own), drawn as a
  // menu's row: 2 px from the next, lit by its ground alone under the pointer and under the keys.
  // Forced colours keep the ring.
  import { cn } from '$lib/utils';
  import { menuRow } from './menu/look';
  import CutText from './CutText.svelte';
  import Pressable from './Pressable.svelte';
  import type { PopoverActionProps } from './types';

  let { label, icon: Icon, ...rest }: PopoverActionProps = $props();
</script>

<Pressable {...rest} class={cn(menuRow(), 'min-w-0 over:bg-hover keys:focus-visible:bg-hover')}>
  {#if Icon}<Icon size={16} class="shrink-0 text-muted" />{/if}
  <CutText text={label} tip />
</Pressable>
