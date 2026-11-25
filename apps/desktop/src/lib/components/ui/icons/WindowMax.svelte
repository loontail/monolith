<script lang="ts">
  // Maximize the window (13 px).
  import RawIcon from './RawIcon.svelte';
  import type { IconProps } from './types';

  let props: IconProps = $props();
</script>

<RawIcon {...props} d="M6 6h12v12H6z" />
