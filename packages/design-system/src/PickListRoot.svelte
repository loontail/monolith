<script lang="ts">
  // A list to pick one thing from, with a field that says what to look for. It never goes away
  // because nothing matches: it says so and keeps Esc (the popover or dialog it stands in closes).
  import { cn } from './base/utils';
  import { untrack } from 'svelte';
  import { PickControl, setPick } from './pick.svelte';
  import type { PickListProps } from './types';

  let {
    value = $bindable(''),
    label,
    highlight = 'first',
    control: given,
    current,
    onkeydown,
    class: className,
    children,
    ...rest
  }: PickListProps = $props();

  const control = untrack(() => given ?? new PickControl({ highlight }));
  control.current = () => (value.trim() === '' ? (current ?? null) : null);
  setPick({
    control,
    get value() {
      return value;
    },
    set value(next) {
      value = next;
    },
    get label() {
      return label;
    },
  });

  $effect(() => {
    void value;
    control.typed();
  });

  function keydown(e: KeyboardEvent & { currentTarget: EventTarget & HTMLDivElement }) {
    // The caller's keys first: Left and Right between steps.
    onkeydown?.(e);
    if (!e.defaultPrevented) control.key(e);
  }
</script>

<div {...rest} class={cn('flex min-h-0 flex-col', className)} onkeydown={keydown}>
  {@render children()}
</div>
