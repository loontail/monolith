<script lang="ts">
  // Its side of the bordered list that opened work is: the list is rows of the transcript, each with
  // a line above it.
  import type { Snippet } from 'svelte';
  import { cn } from '$lib/utils';

  interface Props {
    first: boolean;
    last: boolean;
    children: Snippet;
  }

  let { first, last, children }: Props = $props();
</script>

<div
  class={cn(
    'overflow-hidden border-x border-t border-line surface-card',
    first && 'rounded-t-md',
    last && 'rounded-b-md border-b',
  )}
>
  {@render children()}
</div>
