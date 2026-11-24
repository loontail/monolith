<script lang="ts">
  // The images a tool result carried (W2-09, W3-06b): thumbnails under the row, shown
  // without expanding it (a screenshot, a Read of an image, PDF pages), and a lightbox on a
  // click with the stored original at full size, the thumbnail when only that was kept, and
  // the previous and next image with the arrow keys. A replayed chat shows the same.
  import ChevronLeft from '@lucide/svelte/icons/chevron-left';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import type { ImageRef } from '$lib/chat/events';
  import { originalUrl } from '$lib/chat/originals';
  import { thumbnailUrl } from '$lib/chat/thumbnails';
  import * as Dialog from '$lib/components/ui/dialog/index.js';
  import { i18n } from '$lib/i18n/index.svelte';
  import AttachmentImage from '../../AttachmentImage.svelte';

  let {
    images,
    label = 'attachment.toolImage',
    small = false,
  }: { images: ImageRef[]; label?: 'attachment.toolImage' | 'toolCard.page'; small?: boolean } = $props();
  const t = i18n.t;

  let open = $state(false);
  let index = $state(0);
  let src = $state<string | null>(null);
  let fallback = $state(false);
  let current = $derived(images[index] ?? null);
  let natural = $state<{ w: number; h: number } | null>(null);

  $effect(() => {
    const image = current;
    if (!open || !image) return;
    let alive = true;
    src = null;
    fallback = false;
    natural = null;
    void originalUrl(image.sessionId, image.hash).then(async (url) => {
      if (!alive) return;
      if (url) src = url;
      else {
        fallback = true;
        src = await thumbnailUrl(image.sessionId, image.hash);
      }
    });
    return () => {
      alive = false;
    };
  });

  async function onerror(): Promise<void> {
    const image = current;
    if (!image || fallback) return;
    // The original is not kept: the thumbnail instead.
    fallback = true;
    src = await thumbnailUrl(image.sessionId, image.hash);
  }

  function show(i: number): void {
    index = i;
    open = true;
  }

  function step(by: number): void {
    if (images.length > 1) index = (index + by + images.length) % images.length;
  }
</script>

<div class="flex flex-wrap items-start gap-2" data-tool-images={images.length}>
  {#each images as image, i (image.hash)}
    <button
      type="button"
      class="overflow-hidden rounded-lg border border-border transition-colors duration-150 hover:border-border-strong"
      title={t('toolCard.lightbox.open')}
      aria-label={t(label, { index: i + 1 })}
      onclick={(e) => {
        e.stopPropagation();
        show(i);
      }}
    >
      <AttachmentImage
        {image}
        alt={t(label, { index: i + 1 })}
        class={small ? 'h-24 w-auto max-w-[180px]' : 'h-32 w-auto max-w-[min(100%,320px)]'}
      />
    </button>
  {/each}
</div>

<Dialog.Root bind:open>
  <Dialog.Content
    class="flex max-h-[92vh] w-auto max-w-[94vw] flex-col gap-3 p-3 sm:max-w-[94vw]"
    onkeydown={(e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft') step(-1);
      else if (e.key === 'ArrowRight') step(1);
    }}
    data-lightbox
  >
    <Dialog.Title class="pr-10 text-[12.5px] font-normal text-muted-foreground">
      {[
        t(label, { index: index + 1 }),
        images.length > 1 ? `${index + 1}/${images.length}` : null,
        natural ? `${natural.w} × ${natural.h}` : null,
        fallback ? t('toolCard.lightbox.thumb') : null,
      ]
        .filter(Boolean)
        .join(' · ')}
    </Dialog.Title>
    <div class="preview-checker grid min-h-40 min-w-60 place-items-center overflow-auto rounded-md">
      {#if src}
        <img
          {src}
          alt={t(label, { index: index + 1 })}
          class="block max-h-[80vh] max-w-[90vw] object-contain"
          draggable="false"
          data-lightbox-image={fallback ? 'thumb' : 'original'}
          onload={(e) => {
            const img = e.currentTarget as HTMLImageElement;
            natural = { w: img.naturalWidth, h: img.naturalHeight };
          }}
          onerror={() => void onerror()}
        />
      {/if}
    </div>
    {#if images.length > 1}
      <div class="flex justify-center gap-2">
        <button
          type="button"
          class="grid size-7 place-items-center rounded-md border border-border hover:bg-hover"
          aria-label={t('toolCard.lightbox.prev')}
          onclick={() => step(-1)}
        >
          <ChevronLeft class="size-4" />
        </button>
        <button
          type="button"
          class="grid size-7 place-items-center rounded-md border border-border hover:bg-hover"
          aria-label={t('toolCard.lightbox.next')}
          onclick={() => step(1)}
        >
          <ChevronRight class="size-4" />
        </button>
      </div>
    {/if}
  </Dialog.Content>
</Dialog.Root>
