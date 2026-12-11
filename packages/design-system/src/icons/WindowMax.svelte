<script lang="ts">
  // Maximize the window: a 10 px square with the corners of Windows 11.
  import CaptionIcon from './CaptionIcon.svelte';
  import type { IconProps } from './types';

  let props: IconProps = $props();
</script>

<CaptionIcon
  {...props}
  crisp
  box={10}
  d="M1.5.5h7a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1Z"
/>
