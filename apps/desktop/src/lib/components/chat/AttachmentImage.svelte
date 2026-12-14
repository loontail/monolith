<script lang="ts">
  // A stored image: a local preview while the message is new, else the thumbnail the runtime
  // kept (it shows after a restart). One that is no longer kept says so in its tooltip. Another
  // image leaves the one that shows until its thumbnail is read.
  import { Image as ImageIcon, ImageOff } from '@monolith/design-system/icons';
  import { Tip } from '@monolith/design-system';
  import type { ImageRef } from '$lib/chat/events';
  import { thumbnailUrl } from '$lib/chat/thumbnails';
  import { i18n } from '$lib/i18n/index.svelte';
  import { cn } from '@monolith/design-system/utils';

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
    void thumbnailUrl(sessionId, hash).then((u) => {
      if (!alive) return;
      loaded = u;
      missing = u === null;
    });
    return () => {
      alive = false;
    };
  });

  let src = $derived(url ?? (image ? loaded : null));
  let ratio = $derived(image?.width && image?.height ? `${image.width} / ${image.height}` : undefined);
</script>

{#if src}
  <img
    {src}
    {alt}
    draggable="false"
    data-attachment={image?.hash ?? 'local'}
    class={cn('block surface-card object-cover', klass)}
  />
{:else}
  <Tip text={t('attachment.missingHint')} off={!missing && !!image}>
    {#snippet children({ props })}
      <span
        {...props}
        class={cn('grid place-items-center bg-selected text-faint', klass)}
        style:aspect-ratio={ratio}
        role="img"
        aria-label={missing || !image ? t('attachment.missing') : alt}
        data-attachment={image?.hash ?? 'none'}
        data-missing={missing}
      >
        {#if missing || !image}<ImageOff size={16} />{:else}<ImageIcon size={16} />{/if}
      </span>
    {/snippet}
  </Tip>
{/if}
