<script lang="ts">
  // Names the rows under it ("Continue in").
  import type { Snippet } from 'svelte';
  import { menuLabel } from './look';
  import { menuOf } from './state';

  let { children }: { children: Snippet } = $props();

  const uid = $props.id();
  const id = `menu-label-${uid}`;
  menuOf('Label').label = id;
</script>

<div {id} role="presentation" class={menuLabel}>{@render children()}</div>
