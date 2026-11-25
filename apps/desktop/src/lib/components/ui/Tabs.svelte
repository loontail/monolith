<script lang="ts" generics="V extends string">
  // Underlined tabs of a panel (Loaded, Usage, Log). Arrows, Home and End move and switch. They stay
  // at the top while the panel scrolls under them.
  import { cn } from '$lib/utils';
  import TabRow from './TabRow.svelte';
  import type { Choice, TabsProps } from './types';

  let {
    value = $bindable(),
    label,
    items,
    controls,
    onchange,
    class: className,
    ...rest
  }: TabsProps<V> = $props();

  function choose(next: V): void {
    if (onchange) onchange(next);
    else value = next;
  }

  const look = (item: Choice<V>) =>
    cn(
      'flex h-10 items-center border-b-2 px-2.5 whitespace-nowrap',
      item.value === value ? 'border-fg text-fg' : 'border-transparent text-muted over:text-fg',
    );
</script>

<TabRow
  {...rest}
  {value}
  {label}
  {items}
  {controls}
  {choose}
  {look}
  inset
  class={cn('sticky top-0 z-sticky flex shrink-0 gap-0.5 border-b border-line surface-own px-2', className)}
>
  {#snippet children(item)}{item.label}{/snippet}
</TabRow>
