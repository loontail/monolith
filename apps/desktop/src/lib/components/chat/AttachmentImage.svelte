<script lang="ts">
  // A stored image (W2-09): a local preview while the message is new, else the thumbnail
  // the runtime kept (it shows after a restart). An image that is no longer kept reads as
  // such instead of a broken picture.
  import ImageIcon from '@lucide/svelte/icons/image';
  import ImageOff from '@lucide/svelte/icons/image-off';
  import type { ImageRef } from '$lib/chat/events';
  import { thumbnailUrl } from '$lib/chat/thumbnails';
  import { i18n } from '$lib/i18n/index.svelte';
  import { cn } from '$lib/utils';

  let {
    image,
    url = null,
    alt,
    class: klass = '',
  }: { image: ImageRef | null | undefined; url?: string | null; alt: string; class?: string } = $props();
  const t = i18n.t;

  let loaded = $state<string | null>(null);
  let missing = $state(false);

  $effect(() => {
    if (url || !image) return;
    const { sessionId, hash } = image;
    let alive = true;
    loaded = null;
    missing = false;
    void thumbnailUrl(sessionId, hash).then((u) => {
      if (!alive) return;
      loaded = u;
      missing = u === null;
    });
    return () => {
      alive = false;
    };
  });

  let src = $derived(url ?? loaded);
  let ratio = $derived(image?.width && image?.height ? `${image.width} / ${image.height}` : undefined);
</script>

{#if src}
  <img
    {src}
    {alt}
    title={alt}
    draggable="false"
    data-attachment={image?.hash ?? 'local'}
    class={cn('block surface-card object-cover', klass)}
  />
{:else}
  <span
    class={cn('flex items-center justify-center gap-1.5 surface-card text-caption text-faint', klass)}
    style:aspect-ratio={ratio}
    title={missing ? t('attachment.missingHint') : alt}
    data-attachment={image?.hash ?? 'none'}
    data-missing={missing}
  >
    {#if missing || !image}
      <ImageOff class="size-4 shrink-0" />
      <span class="truncate">{t('attachment.missing')}</span>
    {:else}
      <ImageIcon class="size-4 shrink-0 animate-pulse" />
    {/if}
  </span>
{/if}
