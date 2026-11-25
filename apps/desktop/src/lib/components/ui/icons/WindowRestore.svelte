<script lang="ts">
  // A maximized window goes back to its size (13 px).
  import RawIcon from './RawIcon.svelte';
  import type { IconProps } from './types';

  let props: IconProps = $props();
</script>

<RawIcon {...props} d="M6 9h9v9H6zM9 9V6h9v9h-3" />
