<script lang="ts">
  // A branch: its line and the one that leaves it, centred in the box.
  import RawIcon from './RawIcon.svelte';
  import type { IconProps } from './types';

  let props: IconProps = $props();
</script>

<RawIcon {...props} d="M5 4v16M5 14c6 0 12-1 12-6M17 4a2 2 0 1 0 0 4 2 2 0 0 0 0-4Z" />
