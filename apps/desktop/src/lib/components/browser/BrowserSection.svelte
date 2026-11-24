<script lang="ts" module>
  // Settings › Browser loads with the first look at it (its own chunk).
  const section = () => import('./BrowserSettings.svelte');
</script>

{#await section() then m}
  <m.default />
{/await}
