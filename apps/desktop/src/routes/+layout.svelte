<script lang="ts">
  // Geist Sans and Geist Mono ship with the app (the CSP allows only same-origin fonts).
  import '@fontsource-variable/geist';
  import '@fontsource-variable/geist-mono';
  import '../app.css';
  import type { Snippet } from 'svelte';

  let { children }: { children: Snippet } = $props();
</script>

{@render children()}
