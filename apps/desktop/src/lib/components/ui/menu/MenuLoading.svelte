<script lang="ts">
  // The rest of the rows is on its way: a spinner in the middle of its row, after a moment, and words
  // only where the menu does not tell what comes (LoadingState).
  import LoadingState from '../LoadingState.svelte';
  import { menuOf } from './state';

  let { text }: { text?: string } = $props();

  menuOf('Loading');
</script>

<div role="menuitem" aria-disabled="true" data-disabled class="flex min-h-8 items-center px-2">
  <LoadingState scale="row" live={false} {text} class="flex-1" />
</div>
