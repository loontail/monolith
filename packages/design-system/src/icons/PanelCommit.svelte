<script lang="ts">
  // Git's Commit details pane: a commit on its line, and the lines of what it says beside it.
  import RawIcon from './RawIcon.svelte';
  import type { IconProps } from './types';

  let props: IconProps = $props();
</script>

<RawIcon
  {...props}
  d="M6 3v6.5M6 14.5V21M6 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 1 0 0-5ZM11.5 8h8.5M11.5 12h8.5M11.5 16h5.5"
/>
