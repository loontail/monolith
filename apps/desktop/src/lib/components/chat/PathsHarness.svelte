<script lang="ts">
  // Tests only: renders `component` inside a chat's path context (paths.ts) and the tooltip
  // provider the window has.
  import type { Component } from 'svelte';
  import * as Tooltip from '$lib/components/ui/tooltip/index.js';
  import { setChatPaths, type ChatPaths } from './paths';

  let { component, props, paths }: { component: Component<never>; props: object; paths: ChatPaths } =
    $props();
  // svelte-ignore state_referenced_locally
  setChatPaths(paths);
  const Inner = $derived(component as unknown as Component<Record<string, unknown>>);
</script>

<Tooltip.Provider>
  <Inner {...props as Record<string, unknown>} />
</Tooltip.Provider>
