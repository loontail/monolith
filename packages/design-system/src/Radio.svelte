<script lang="ts" generics="V extends string">
  // One choice of a `RadioGroup`. The whole label is the target.
  import { cn } from './base/utils';
  import RadioItem from './RadioItem.svelte';
  import RadioMark from './RadioMark.svelte';
  import type { RadioProps } from './types';

  let { value, detail, class: className, children, ...rest }: RadioProps<V> = $props();
</script>

<RadioItem
  {...rest}
  {value}
  class={cn('relative hit-area flex w-full items-start gap-2.5 rounded-xs text-left select-none', className)}
>
  {#snippet children({ checked })}
    <!-- As high as a line of the text, so the ring stands beside the first. -->
    <span class="flex h-[1.5em] shrink-0 items-center">
      <RadioMark {checked} />
    </span>
    <span class="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)] wrap-anywhere">
      <span>{@render label()}</span>
      {#if detail}<span class="text-label text-muted">{detail}</span>{/if}
    </span>
  {/snippet}
</RadioItem>

{#snippet label()}{@render children()}{/snippet}
