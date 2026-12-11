<script lang="ts">
  // The Agents panel: linked nodes.
  import RawIcon from './RawIcon.svelte';
  import type { IconProps } from './types';

  let props: IconProps = $props();
</script>

<RawIcon
  {...props}
  d="M12 3.5a2.3 2.3 0 1 0 0 4.6 2.3 2.3 0 0 0 0-4.6ZM6 15.9a2.3 2.3 0 1 0 0 4.6 2.3 2.3 0 0 0 0-4.6ZM18 15.9a2.3 2.3 0 1 0 0 4.6 2.3 2.3 0 0 0 0-4.6ZM12 8.1V12M6 15.9V14a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v1.9"
/>
