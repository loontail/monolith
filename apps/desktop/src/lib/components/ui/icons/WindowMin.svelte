<script lang="ts">
  // Minimize the window (14 px).
  import RawIcon from './RawIcon.svelte';
  import type { IconProps } from './types';

  let props: IconProps = $props();
</script>

<RawIcon {...props} d="M6 12h12" />
