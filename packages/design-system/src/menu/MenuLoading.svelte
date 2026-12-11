<script lang="ts">
  // The rest of the rows is on its way: a spinner in the middle of its row, after a moment, and words
  // only where the menu does not tell what comes (LoadingState).
  import LoadingState from '../LoadingState.svelte';
  import { menuOf } from './state';

  let { text }: { text?: string } = $props();

  menuOf('Loading');
</script>

<div
  role="menuitem"
  aria-disabled="true"
  data-disabled
  class="flex min-h-row items-center ps-row-x pe-row-end"
>
  <LoadingState scale="row" live={false} {text} class="flex-1" />
</div>
