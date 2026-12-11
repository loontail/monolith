<script lang="ts">
  // It could not be read: the reason in words, the raw message unfolded on request, one action.
  import StateView from './StateView.svelte';
  import type { StateViewProps } from './types';

  let props: StateViewProps = $props();
</script>

<StateView of="error" {...props} />
