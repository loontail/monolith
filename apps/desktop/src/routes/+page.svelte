<script lang="ts">
  import AppShell from '$lib/components/shell/AppShell.svelte';

  // Debug builds only: `?gallery` shows the design system's primitives in place of the app. The whole
  // branch is dropped from production builds.
  const gallery =
    import.meta.env.DEV && new URLSearchParams(window.location.search).has('gallery')
      ? import('$lib/dev/gallery/Gallery.svelte')
      : null;
</script>

{#if gallery}
  {#await gallery then { default: Gallery }}
    <Gallery />
  {/await}
{:else}
  <AppShell />
{/if}
