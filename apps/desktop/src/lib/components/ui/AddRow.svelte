<script lang="ts">
  // The last row of a card that adds another one.
  import { cn } from '$lib/utils';
  import { Plus } from './icons';
  import Pressable from './Pressable.svelte';
  import Spinner from './Spinner.svelte';
  import { fullText } from './text';
  import type { AddRowProps } from './types';

  let { label, busy = false, class: className, ...rest }: AddRowProps = $props();
</script>

<Pressable
  inset
  {busy}
  class={cn(
    'flex w-full items-center gap-[13px] px-3.5 py-[11px] text-left text-muted over:bg-hover over:text-fg',
    className,
  )}
  {...rest}
>
  <span class="grid size-[18px] shrink-0 place-items-center">
    {#if busy}<Spinner />{:else}<Plus size={18} />{/if}
  </span>
  <span class="truncate" use:fullText>{label}</span>
</Pressable>
