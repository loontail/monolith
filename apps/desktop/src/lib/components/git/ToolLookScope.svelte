<script lang="ts">
  // The look of the Git tools drawn inside it (Filters, which `RefsFilters` draws).
  import type { Snippet } from 'svelte';
  import { setToolLook, type ToolLook } from './ToolButton.svelte';

  let { look, children }: { look: ToolLook; children: Snippet } = $props();
  setToolLook(() => look);
</script>

{@render children()}
