<script lang="ts">
  // The last row of a card that adds another one: as high as a setting's row of one line, 40 px, 41
  // with the line over it.
  import { cn } from '$lib/utils';
  import CutText from './CutText.svelte';
  import { Plus } from './icons';
  import Pressable from './Pressable.svelte';
  import Spinner from './Spinner.svelte';
  import type { AddRowProps } from './types';

  let { label, busy = false, class: className, ...rest }: AddRowProps = $props();
</script>

<Pressable
  inset
  {busy}
  class={cn(
    'flex min-h-row-setting w-full items-center gap-3 px-card py-[5px] text-left leading-name text-muted over:bg-hover over:text-fg [[data-card]>*+&]:min-h-[calc(var(--space-row-setting)+1px)]',
    className,
  )}
  {...rest}
>
  <span class="grid size-[18px] shrink-0 place-items-center">
    {#if busy}<Spinner />{:else}<Plus size={16} />{/if}
  </span>
  <CutText text={label} tip />
</Pressable>
