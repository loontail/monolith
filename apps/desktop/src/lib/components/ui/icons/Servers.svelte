<script lang="ts">
  // Settings, Tools: an MCP server, two racks (context-tools.md 2.7; lucide's is wider and rounded).
  import RawIcon from './RawIcon.svelte';
  import type { IconProps } from './types';

  let props: IconProps = $props();
</script>

<RawIcon {...props} d="M4 5h16v6H4zM4 13h16v6H4zM8 8h.01M8 16h.01" />
