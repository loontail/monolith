<script lang="ts">
  // It is on its way, and what is.
  import StateView from './StateView.svelte';
  import type { StateViewProps } from './types';

  let props: Omit<StateViewProps, 'title' | 'details' | 'actions'> = $props();
</script>

<StateView of="loading" {...props} />
