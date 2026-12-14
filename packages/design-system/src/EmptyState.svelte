<script lang="ts">
  // There is nothing, and what can be done about it.
  import StateView from './StateView.svelte';
  import type { StateViewProps } from './types';

  let props: StateViewProps = $props();
</script>

<StateView of="empty" {...props} />
