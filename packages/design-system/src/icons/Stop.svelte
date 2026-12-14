<script lang="ts">
  // Stop: a 10 x 10 box.
  import RawIcon from './RawIcon.svelte';
  import type { IconProps } from './types';

  let props: IconProps = $props();
</script>

<RawIcon {...props} d="M7 7h10v10H7z" />
