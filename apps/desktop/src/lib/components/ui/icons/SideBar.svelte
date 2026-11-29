<script lang="ts">
  // The side bar: a window of 12 x 10 px in the 16 px box with its left part marked, in the line of the
  // caption buttons.
  import CaptionIcon from './CaptionIcon.svelte';
  import type { IconProps } from './types';

  let props: IconProps = $props();
</script>

<CaptionIcon
  {...props}
  crisp
  box={16}
  d="M4 3.5h8a1.5 1.5 0 0 1 1.5 1.5v6a1.5 1.5 0 0 1-1.5 1.5H4A1.5 1.5 0 0 1 2.5 11V5A1.5 1.5 0 0 1 4 3.5ZM6.5 3.5v9"
/>
