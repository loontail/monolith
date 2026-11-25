<script lang="ts">
  // Take a stash out.
  import RawIcon from './RawIcon.svelte';
  import type { IconProps } from './types';

  let props: IconProps = $props();
</script>

<RawIcon {...props} d="M4 15h16v4H4zM12 4v8M8 8l4-4 4 4" />
