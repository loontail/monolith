<script lang="ts">
  // The images a tool result carried (W2-09, W3-06b), as thumbnails; a click shows the original. With
  // `page` they are the pages of a document from that one on. A replayed chat shows the same.
  import { Pressable, Tip } from '$lib/components/ui';
  import type { ImageRef } from '$lib/chat/events';
  import { i18n } from '$lib/i18n/index.svelte';
  import AttachmentImage from '../../AttachmentImage.svelte';
  import PictureBox from '../../PictureBox.svelte';
  import { storedPicture } from '../../pictures';

  let { images, page = null }: { images: ImageRef[]; page?: number | null } = $props();
  const t = i18n.t;

  let at = $state<number | null>(null);
  // A read's facts hold the pages it took, not how many the document has: "Page 4", never "of".
  const label = (i: number): string =>
    page === null ? t('attachment.toolImage', { index: i + 1 }) : t('work.pdf.pageImage', { page: page + i });
  let pictures = $derived(images.map((image, i) => storedPicture(image, label(i))));
</script>

<div class="flex flex-wrap gap-2" data-tool-images={images.length}>
  {#each images as image, i (`${image.hash}:${i}`)}
    <Tip text={label(i)}>
      {#snippet children({ props })}
        <Pressable
          {...props}
          class="overflow-hidden rounded-md"
          aria-label={label(i)}
          onclick={(e) => {
            e.stopPropagation();
            at = i;
          }}
        >
          <AttachmentImage {image} alt={label(i)} class="size-20 rounded-md" />
        </Pressable>
      {/snippet}
    </Tip>
  {/each}
</div>
<PictureBox {pictures} {at} onchange={(next) => (at = next)} />
