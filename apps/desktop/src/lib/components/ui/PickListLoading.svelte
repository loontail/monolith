<script lang="ts">
  // More rows are on their way: a spinner in the middle of its row, after a moment, and words only
  // where the list does not tell what comes (LoadingState). Under rows the list is a list box, which
  // holds options only: the wait is one that cannot be chosen.
  import LoadingState from './LoadingState.svelte';
  import { pickOf } from './pick.svelte';

  let { text }: { text?: string } = $props();

  const { control } = pickOf();

  $effect(() => control.wait());
</script>

<div
  {...control.hasRows ? { role: 'option', 'aria-selected': 'false', 'aria-disabled': 'true' } : {}}
  class="flex min-h-8 items-center px-2"
  aria-live="polite"
>
  <LoadingState scale="row" live={false} {text} class="flex-1" />
</div>
