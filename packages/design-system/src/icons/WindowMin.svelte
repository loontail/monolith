<script lang="ts">
  // Minimize the window: a line across the 10 px box, as Windows draws it.
  import CaptionIcon from './CaptionIcon.svelte';
  import type { IconProps } from './types';

  let props: IconProps = $props();
</script>

<CaptionIcon {...props} crisp box={10} d="M0 5.5h10" />
