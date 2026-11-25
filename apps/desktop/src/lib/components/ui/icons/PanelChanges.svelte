<script lang="ts">
  // The Changes panel: plus and minus in a frame.
  import RawIcon from './RawIcon.svelte';
  import type { IconProps } from './types';

  let props: IconProps = $props();
</script>

<RawIcon
  {...props}
  d="M7 4h10a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3ZM12 7.5v5M9.5 10h5M9.5 16h5"
/>
