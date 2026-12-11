<script lang="ts">
  // Close the window: the 10 px cross of the caption buttons.
  import CaptionIcon from './CaptionIcon.svelte';
  import type { IconProps } from './types';

  let props: IconProps = $props();
</script>

<CaptionIcon {...props} box={10} d="M.5.5l9 9M9.5.5l-9 9" />
