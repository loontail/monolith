<script lang="ts">
  // A Markdown image (W3-06b): a local image file inside the roots loads through
  // `monolith-fs` once the view's resolver answers; anything else, and anything that fails to
  // load, is its alt text and address as text. Nothing remote is ever requested.
  import { localImage, markdownImages } from './images';

  let { href, alt }: { href: string; alt: string } = $props();
  const images = markdownImages();

  let src = $state<string | null>(null);
  let failed = $state(false);
  $effect(() => {
    const address = href;
    src = null;
    failed = false;
    if (!images || !localImage(address)) return;
    let alive = true;
    void images
      .resolve(address)
      .then((url) => {
        if (alive) src = url;
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  });
  let text = $derived(alt ? `[${alt}] (${href})` : `(${href})`);
</script>

<!-- prettier-ignore -->
{#if src && !failed}<img {src} alt={alt || href} title={alt || href} class="md-image" draggable="false" data-md-image onerror={() => (failed = true)} />{:else}{text}{/if}
