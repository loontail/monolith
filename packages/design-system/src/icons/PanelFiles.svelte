<script lang="ts">
  // The Files panel: two pages.
  import RawIcon from './RawIcon.svelte';
  import type { IconProps } from './types';

  let props: IconProps = $props();
</script>

<RawIcon {...props} d="M10 3h5.5L20 7.5V16H10zM15.5 3v4.5H20M7 7.5H4.5V21H14v-2.5" />
