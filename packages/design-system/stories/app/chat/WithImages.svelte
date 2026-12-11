<script lang="ts">
  // A Markdown text under a view's resolver of images, as a chat gives it (markdown/images.ts): a
  // local picture of the chat's roots loads; anything else stays its words and address.
  import type { Snippet } from 'svelte';
  import { setMarkdownImages } from '$lib/components/markdown/images';

  let { children }: { children: Snippet } = $props();

  /** A picture drawn here: a sample, as the gallery's are. */
  const PICTURE =
    'data:image/svg+xml;utf8,' +
    encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="240" viewBox="0 0 480 240">` +
        `<rect width="480" height="240" fill="#5b7fa6"/><circle cx="360" cy="80" r="44" fill="#f2c46d"/>` +
        `<path d="M0 240 L150 110 L260 200 L340 140 L480 240 Z" fill="#33506e"/></svg>`,
    );

  setMarkdownImages({
    resolve: async (href) => (href.endsWith('.png') && !href.includes('missing') ? { src: PICTURE } : null),
  });
</script>

{@render children()}
