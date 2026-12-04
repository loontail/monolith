<script lang="ts">
  // The field of a pick list: it has the focus as soon as it is there, and keeps it. In a panel it
  // stands as far in as the rows under it, on both sides (under glass 4 px into the panel's 10: 6
  // round, as they are).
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
  class={className ?? (size === 'bar' ? 'shrink-0' : 'mx-0.5 mb-1.5 w-auto shrink-0 glass:mx-0')}
/>
