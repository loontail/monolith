<script lang="ts">
  // Geist Sans and Geist Mono ship with the app (the CSP allows only same-origin fonts).
  import '@fontsource-variable/geist';
  import '@fontsource-variable/geist-mono';
  import '../app.css';
  import type { Snippet } from 'svelte';
  import { followModality } from '$lib/keys/modality';
  import { quietPageMenu } from '$lib/pageMenu';
  import { followScrollbars } from '@monolith/design-system/scrollbars';

  let { children }: { children: Snippet } = $props();

  // A focus shows its ring only where the keys moved it.
  $effect(() => followModality());
  // The scroll bars: one layer over the page, a bar where the user scrolls or the pointer is at an edge.
  $effect(() => followScrollbars());
  // A right click shows the webview's own menu only where it edits or copies: never Back, Refresh or
  // Print over the app.
  $effect(() => quietPageMenu());
</script>

{@render children()}
