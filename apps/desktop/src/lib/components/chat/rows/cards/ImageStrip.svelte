<script lang="ts">
  // The images a tool result carried, as thumbnails; a click shows the original in the chat's media
  // viewer, among all of the chat's pictures (where no view of the chat draws one, over the window with
  // these alone). With `page` they are the pages of a document from that one on. A replayed chat shows
  // the same.
  import { Pressable, Tip } from '@monolith/design-system';
  import type { ImageRef } from '$lib/chat/events';
  import { storedKey, toolImageLabel } from '$lib/chat/media';
  import { i18n } from '$lib/i18n/index.svelte';
  import AttachmentImage from '../../AttachmentImage.svelte';
  import { mediaViewer } from '../../mediaViewer.svelte';
  import { chatPaths } from '../../paths';
  import PictureBox from '../../PictureBox.svelte';
  import { storedPicture } from '../../pictures';

  let { images, page = null }: { images: ImageRef[]; page?: number | null } = $props();
  const t = i18n.t;
  const chat = chatPaths();

  let at = $state<number | null>(null);
  // A read's facts hold the pages it took, not how many the document has: "Page 4", never "of".
  const label = (i: number): string => toolImageLabel(t, i, page);
  let own = $derived(!chat || mediaViewer.placeOf(chat.chatId) === null);
  /** Its own viewer loads with the first picture it shows, and stays for the focus to come back. */
  let used = $state(false);
  let pictures = $derived(own && used ? images.map((image, i) => storedPicture(image, label(i))) : []);

  function show(i: number): void {
    const image = images[i];
    if (chat && image && !own) mediaViewer.show(chat.chatId, storedKey(image.hash));
    else {
      used = true;
      at = i;
    }
  }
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
            show(i);
          }}
        >
          <AttachmentImage {image} alt={label(i)} class="size-thumb rounded-md" />
        </Pressable>
      {/snippet}
    </Tip>
  {/each}
</div>
{#if own && used}
  <PictureBox {pictures} {at} onchange={(next) => (at = next)} />
{/if}
