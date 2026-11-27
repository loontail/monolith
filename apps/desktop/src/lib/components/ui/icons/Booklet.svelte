<script lang="ts">
  // Settings, Tools: a skill, a short book with its pages' edge (lucide's book is taller).
  import RawIcon from './RawIcon.svelte';
  import type { IconProps } from './types';

  let props: IconProps = $props();
</script>

<RawIcon {...props} d="M6 4.5h12.5V21H6zM6 16.5h12.5" />
