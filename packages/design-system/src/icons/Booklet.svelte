<script lang="ts">
  // Settings, Tools: a skill, a short book with its pages' edge (lucide's book is taller), centred.
  import RawIcon from './RawIcon.svelte';
  import type { IconProps } from './types';

  let props: IconProps = $props();
</script>

<RawIcon {...props} d="M5.75 3.75h12.5v16.5h-12.5zM5.75 15.75h12.5" />
