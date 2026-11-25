<script lang="ts">
  // The Context panel: layers.
  import RawIcon from './RawIcon.svelte';
  import type { IconProps } from './types';

  let props: IconProps = $props();
</script>

<RawIcon {...props} d="m12 3.5 8.5 4.5-8.5 4.5L3.5 8zM3.5 12l8.5 4.5 8.5-4.5M3.5 16l8.5 4.5 8.5-4.5" />
