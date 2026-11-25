<script lang="ts">
  // The field of a pick list: it has the focus as soon as it is there, and keeps it.
  import type { Attachment } from 'svelte/attachments';
  import { pickOf } from './pick.svelte';
  import SearchField from './SearchField.svelte';
  import type { PickFieldProps } from './types';

  let { ref = $bindable(null), class: className, ...rest }: PickFieldProps = $props();

  const pick = pickOf();

  $effect(() => pick.control.own());
  $effect(() => ref?.focus({ preventScroll: true }));

  const said: Attachment<HTMLInputElement> = () => undefined;
</script>

<SearchField
  {...pick.control.aria}
  {...rest}
  bind:ref
  bind:value={pick.value}
  size="pop"
  aria-label={pick.label}
  class={className ?? 'mx-0.5 mb-1.5 shrink-0'}
  {@attach said}
/>
