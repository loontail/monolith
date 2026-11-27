<script lang="ts">
  // A Markdown image (W3-06b): a local image file inside the roots loads through `monolith-fs` once
  // the view's resolver answers, and a click shows it large; anything else, and anything that fails
  // to load, is its alt text and address as text. Nothing remote is ever requested.
  import { Pressable } from '$lib/components/ui';
  import { localImage, markdownImages, type MarkdownImage } from './images';

  let { href, alt }: { href: string; alt: string } = $props();
  const images = markdownImages();

  let image = $state.raw<MarkdownImage | null>(null);
  let failed = $state(false);
  let large = $state(false);
  $effect(() => {
    const address = href;
    image = null;
    failed = false;
    if (!images || !localImage(address)) return;
    let alive = true;
    void images
      .resolve(address)
      .then((found) => {
        if (alive) image = found;
      })
      .catch(() => {
        // Its text stays.
      });
    return () => {
      alive = false;
    };
  });
  let text = $derived(alt ? `[${alt}] (${href})` : `(${href})`);
</script>

<!-- prettier-ignore -->
{#if image && !failed && !image.picture}<img src={image.src} alt={alt || href} class="md-image" draggable="false" data-md-image onerror={() => (failed = true)} />{:else if image?.picture && !failed}<Pressable class="inline p-0" onclick={() => (large = true)}><img src={image.src} alt={alt || href} class="md-image" draggable="false" data-md-image onerror={() => (failed = true)} /></Pressable>{#if large}{#await import('../chat/PictureBox.svelte') then m}<m.default pictures={[image.picture]} at={0} onchange={(at) => (large = at !== null)} />{/await}{/if}{:else}{text}{/if}
