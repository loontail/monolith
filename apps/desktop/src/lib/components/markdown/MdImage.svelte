<script lang="ts">
  // A Markdown image: a local image file inside the roots loads through `monolith-fs` once
  // the view's resolver answers, and a click shows it large where the view can; anything else, and anything that fails
  // to load, is its alt text and address as text. Nothing remote is ever requested. One the resolver
  // answered before (a row of a chat drawn again) is the image from its first frame.
  import { untrack } from 'svelte';
  import { Pressable } from '@monolith/design-system';
  import { localImage, markdownImages, type MarkdownImage } from './images';

  let { href, alt }: { href: string; alt: string } = $props();
  const images = markdownImages();

  /** What the resolver knows of `address` already. */
  const known = (address: string): MarkdownImage | null | undefined =>
    images && localImage(address) ? images.peek?.(address) : null;

  let image = $state.raw<MarkdownImage | null>(untrack(() => known(href) ?? null));
  let failed = $state(false);
  $effect(() => {
    const address = href;
    failed = false;
    const now = known(address);
    if (now !== undefined) {
      image = now;
      return;
    }
    image = null;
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
{#if image && !failed && !image.show}<img src={image.src} alt={alt || href} class="md-image" draggable="false" data-md-image onerror={() => (failed = true)} />{:else if image?.show && !failed}<Pressable class="inline p-0" aria-label={alt || href} onclick={image.show}><img src={image.src} alt={alt || href} class="md-image" draggable="false" data-md-image onerror={() => (failed = true)} /></Pressable>{:else}{text}{/if}
