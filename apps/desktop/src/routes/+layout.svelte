<script lang="ts">
  // Geist Sans and Geist Mono ship with the app (the CSP allows only same-origin fonts).
  import '@fontsource-variable/geist';
  import '@fontsource-variable/geist-mono';
  import '../app.css';
  import type { Snippet } from 'svelte';
  import { followModality } from '$lib/keys/modality';
  import { followScrolling } from '$lib/scrolling';

  let { children }: { children: Snippet } = $props();

  // A focus shows its ring only where the keys moved it.
  $effect(() => followModality());
  // A scroll bar shows while its box scrolls, and under the pointer.
  $effect(() => followScrolling());
</script>

{@render children()}
