<script lang="ts">
  // The media viewer as a caller holds it: which one is shown and whether it is open are the
  // caller's, so the arrows, the strip and the keys go through them and Esc closes it. Closed, a
  // button opens it again. `src` stands in for every picture's address (null: still being found),
  // `failed` for why there is none.
  import Button from '../../../src/Button.svelte';
  import IconButton from '../../../src/IconButton.svelte';
  import { Copy, Download, Ellipsis } from '../../../src/icons';
  import MediaViewer from '../../../src/MediaViewer.svelte';
  import type { MediaViewerItem, MediaViewerProps } from '../../../src/types';

  let {
    label = 'Images of the chat',
    items,
    pictures,
    start = 0,
    src,
    failed,
    scope = 'window',
    withActions = true,
  }: {
    label?: string;
    items: readonly MediaViewerItem[];
    /** Each item's address, by its key. */
    pictures: Readonly<Record<string, string>>;
    start?: number;
    /** Instead of the item's own address. */
    src?: string | null;
    failed?: string;
    scope?: MediaViewerProps['scope'];
    /** What can be done with the one shown, beside the close mark. */
    withActions?: boolean;
  } = $props();

  // The story's arguments give where it starts; from there it is the viewer's to change.
  // svelte-ignore state_referenced_locally
  let at = $state(start);
  let open = $state(true);
  let shown = $derived(src === undefined ? (pictures[items[at]?.key ?? ''] ?? null) : src);
  const nothing = () => undefined;
</script>

<!-- In a narrow viewer (its `media` container) they fold behind one button, as the chat's do. -->
{#snippet tools()}
  <span class="contents @max-[480px]/media:hidden">
    <IconButton size="md" label="Copy image" icon={Copy} onclick={nothing} />
    <IconButton size="md" label="Save as" icon={Download} onclick={nothing} />
  </span>
  <span class="hidden @max-[480px]/media:contents">
    <IconButton size="md" label="More" icon={Ellipsis} onclick={nothing} />
  </span>
{/snippet}

{#if !open}
  <Button variant="primary" onclick={() => (open = true)}>Open the viewer</Button>
{/if}
<MediaViewer
  {open}
  {label}
  {items}
  {at}
  src={shown}
  {failed}
  {scope}
  actions={withActions ? tools : undefined}
  onchange={(next) => (at = next)}
  onclose={() => (open = false)}
>
  {#snippet thumb(item)}
    <img src={pictures[item.key]} alt="" class="size-full object-cover" />
  {/snippet}
</MediaViewer>
