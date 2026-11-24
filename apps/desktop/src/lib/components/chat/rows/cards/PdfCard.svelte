<script lang="ts">
  // A Read of a PDF (W3-06b; ide §8.1): the file, its size, the pages Claude got and a
  // strip of the page images the result carried (stored by hash, so a replayed chat shows
  // them too). Open shows it in the PDF viewer (W4-01); its own app and Explorer are there
  // too, each on a click.
  import FileText from '@lucide/svelte/icons/file-text';
  import { formatBytes } from '$lib/chat/composer';
  import type { ReadFacts } from '$lib/chat/cards';
  import type { ImageRef } from '$lib/chat/events';
  import { i18n } from '$lib/i18n/index.svelte';
  import { openWith } from '$lib/workspace/external';
  import PathLink from '../../PathLink.svelte';
  import { chatPaths } from '../../paths';
  import ImageStrip from './ImageStrip.svelte';

  let {
    facts,
    path,
    shownPath,
    images,
  }: { facts: ReadFacts; path: string; shownPath: string; images: ImageRef[] } = $props();
  const t = i18n.t;
  const paths = chatPaths();

  async function view(): Promise<void> {
    const resolved = await paths?.resolve(path);
    if (resolved) paths?.open(resolved, null, { keep: false, background: false });
  }

  async function external(target: 'default' | 'explorer'): Promise<void> {
    const resolved = await paths?.resolve(path);
    if (resolved) await openWith(resolved.root, resolved.target.path, target);
  }

  let pages = $derived.by(() => {
    if (facts.pages === null) return null;
    const first = facts.firstPage ?? 1;
    return facts.pages > 1
      ? t('toolCard.pdf.pages', { from: first, to: first + facts.pages - 1 })
      : t('toolCard.pdf.page', { page: first });
  });
</script>

<div class="flex flex-col gap-2 rounded-lg border border-border bg-code px-3.5 py-2.5" data-pdf-card>
  <div class="flex min-w-0 items-center gap-2 text-[12.5px]">
    <FileText class="size-4 shrink-0 text-faint" />
    <span class="min-w-0 truncate font-mono text-body"><PathLink {path} text={shownPath} /></span>
    <span class="shrink-0 text-[11.5px] text-faint tabular-nums">
      {['PDF', facts.bytes !== null ? formatBytes(facts.bytes) : null, pages].filter(Boolean).join(' · ')}
    </span>
    <span class="flex-1"></span>
    {#if paths}
      <button
        type="button"
        class="shrink-0 rounded px-1.5 py-0.5 text-[11.5px] text-muted-foreground hover:bg-hover hover:text-foreground"
        onclick={() => void view()}
        data-pdf-card-open
      >
        {t('paths.menu.open')}
      </button>
      <button
        type="button"
        class="shrink-0 rounded px-1.5 py-0.5 text-[11.5px] text-muted-foreground hover:bg-hover hover:text-foreground"
        onclick={() => void external('default')}
      >
        {t('paths.menu.defaultApp')}
      </button>
      <button
        type="button"
        class="shrink-0 rounded px-1.5 py-0.5 text-[11.5px] text-muted-foreground hover:bg-hover hover:text-foreground"
        onclick={() => void external('explorer')}
      >
        {t('paths.menu.explorer')}
      </button>
    {/if}
  </div>
  {#if images.length > 0}
    <ImageStrip {images} label="toolCard.page" small />
  {/if}
</div>
