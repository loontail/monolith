<script lang="ts" module>
  import { tv } from './tv';

  // The first tab's words stand where the content under the row starts: its padding and the tab's
  // own 10 px make a panel's 16 and a dialog's 20, and in a dialog the row and its line reach the
  // edges.
  const row = tv({
    base: 'sticky top-0 z-sticky flex shrink-0 gap-0.5 border-b border-line surface-own',
    variants: {
      inset: {
        panel: 'px-1.5',
        dialog: '-mx-dialog px-2.5',
      },
    },
  });
</script>

<script lang="ts" generics="V extends string">
  // Underlined tabs over what they switch (a dialog's panes, a panel's). Arrows, Home and End move
  // and switch. They stay at the top while what is under them scrolls. The chosen one is in the
  // text's colour with a line under its words that lies on the row's line; the others are muted
  // until the pointer is on them, and one that has a reason against it is disabled.
  import { cn } from './base/utils';
  import TabRow from './TabRow.svelte';
  import type { Choice, TabsProps } from './types';

  let {
    value = $bindable(),
    label,
    items,
    controls,
    inset = 'panel',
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
      'relative flex h-10 items-center px-2.5 whitespace-nowrap',
      // A border, not a ground: forced colours keep it.
      'after:absolute after:inset-x-2.5 after:-bottom-px after:rounded-full',
      item.value === value ? 'text-fg after:border-b-2 after:border-fg' : 'text-muted over:text-fg',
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
  class={cn(row({ inset }), className)}
>
  {#snippet children(item)}{item.label}{/snippet}
</TabRow>
