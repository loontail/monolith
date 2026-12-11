<script lang="ts">
  // The field of a pick list: it has the focus as soon as it is there, and keeps it. In a panel it
  // stands in the panel's padding, as far in as the rows under it on both sides (8 px into the
  // panel's 14: 6 round, as they are), as high as they are, 6 over the first of them, its glyph and
  // words on their lines (`lead`). A class given is added to its own.
  import { cn } from './base/utils';
  import { pickOf } from './pick.svelte';
  import SearchField from './SearchField.svelte';
  import type { PickFieldProps } from './types';

  let { ref = $bindable(null), size = 'pop', class: className, ...rest }: PickFieldProps = $props();

  const pick = pickOf();

  $effect(() => pick.control.own());
  $effect(() => ref?.focus({ preventScroll: true }));
</script>

<SearchField
  {...pick.control.aria}
  {...rest}
  bind:ref
  bind:value={pick.value}
  {size}
  aria-label={pick.label}
  class={cn(size === 'bar' ? 'shrink-0' : 'mb-1.5 w-auto shrink-0', className)}
/>
