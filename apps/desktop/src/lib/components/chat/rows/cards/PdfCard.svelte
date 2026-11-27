<script lang="ts">
  // A Read of a PDF (W3-06b): the file, which opens in its viewer, its size and pages, and the page
  // images the result carried (stored by hash, so a replayed chat shows them too).
  import { File as FileIcon } from '$lib/components/ui/icons';
  import { formatBytes } from '$lib/chat/composer';
  import type { ReadFacts } from '$lib/chat/cards';
  import { baseName } from '$lib/chat/tools';
  import type { ImageRef } from '$lib/chat/events';
  import { i18n } from '$lib/i18n/index.svelte';
  import PathLink from '../../PathLink.svelte';
  import ImageStrip from './ImageStrip.svelte';

  let { facts, path, images }: { facts: ReadFacts; path: string; images: ImageRef[] } = $props();
  const t = i18n.t;

  let first = $derived(facts.firstPage ?? 1);
  let pages = $derived.by(() => {
    if (facts.pages === null) return null;
    return facts.pages > 1
      ? t('work.pdf.pages', { from: first, to: first + facts.pages - 1 })
      : t('work.pdf.page', { page: first });
  });
</script>

<div class="grid gap-2" data-pdf-card>
  <div class="flex min-w-0 items-center gap-2">
    <FileIcon size={15} class="shrink-0 text-muted" />
    <span class="min-w-0 truncate font-mono text-caption"><PathLink {path} text={baseName(path)} /></span>
    <span class="shrink-0 text-faint tabular-nums">
      {[facts.bytes !== null ? formatBytes(facts.bytes) : null, pages].filter(Boolean).join(', ')}
    </span>
  </div>
  {#if images.length > 0}<ImageStrip {images} page={first} />{/if}
</div>
