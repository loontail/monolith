<script lang="ts">
  // Stash the changes: into a drawer, the pair of Pop (Archive is a chat's archive).
  import RawIcon from './RawIcon.svelte';
  import type { IconProps } from './types';

  let props: IconProps = $props();
</script>

<RawIcon
  {...props}
  d="M5 13h14a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-5a1 1 0 0 1 1-1ZM10 16.5h4M12 3v7M9 7l3 3 3-3"
/>
