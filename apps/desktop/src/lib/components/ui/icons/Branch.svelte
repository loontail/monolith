<script lang="ts">
  // A branch.
  import RawIcon from './RawIcon.svelte';
  import type { IconProps } from './types';

  let props: IconProps = $props();
</script>

<RawIcon {...props} d="M6 4v16M6 14c6 0 12-1 12-6M18 4a2 2 0 1 0 0 4 2 2 0 0 0 0-4Z" />
