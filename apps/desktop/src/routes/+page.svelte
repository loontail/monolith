<script lang="ts">
  import AppShell from '$lib/components/shell/AppShell.svelte';

  // Debug builds only: `?gallery` shows the design system's primitives in place of the app. The whole
  // branch is dropped from production builds.
  const gallery =
    import.meta.env.DEV && new URLSearchParams(window.location.search).has('gallery')
      ? import('$lib/dev/gallery/Gallery.svelte')
      : null;
  // Debug builds only: `?devMocks=<flags>` has the dev mocks loaded before the app shows. The app puts
  // them in as it starts, and they make the window as at a first start: loaded only then, they undid
  // what was pressed while they loaded (the side bar's toggle). The whole branch is dropped from
  // production builds.
  const mocks =
    import.meta.env.DEV && new URLSearchParams(window.location.search).get('devMocks')
      ? import('$lib/dev/mocks')
      : null;
</script>

{#if gallery}
  {#await gallery then { default: Gallery }}
    <Gallery />
  {/await}
{:else if mocks}
  {#await mocks then}
    <AppShell />
  {/await}
{:else}
  <AppShell />
{/if}
