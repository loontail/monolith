<script lang="ts">
  // Two views side by side, in the 16 x 14 frame of the window parts.
  import RawIcon from './RawIcon.svelte';
  import type { IconProps } from './types';

  let props: IconProps = $props();
</script>

<RawIcon {...props} d="M4 5h16v14H4zM12 5v14" />
