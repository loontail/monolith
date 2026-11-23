<script lang="ts">
  // Test-only: renders a component inside the providers AppShell gives it (slots tests).
  import type { Component } from 'svelte';
  import * as Tooltip from '$lib/components/ui/tooltip/index.js';

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let { component: Inner, props = {} }: { component: Component<any>; props?: Record<string, unknown> } =
    $props();
</script>

<Tooltip.Provider>
  <Inner {...props} />
</Tooltip.Provider>
