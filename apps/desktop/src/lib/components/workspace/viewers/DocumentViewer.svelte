<script lang="ts">
  // DOCX, PPTX, ODT and ODP (W5-05; ide-program §2.6): parsed in Rust into an outline of text,
  // lists, tables and pictures, shown as elements and text. Remote pictures stay an address;
  // macros, scripts and embedded objects are not read. The real pages come from the user's
  // LibreOffice on a click.
  import { onMount } from 'svelte';
  import { formatBytes } from '$lib/chat/composer';
  import type { DocBlock, DocumentPreview, FsStat, RootInfo } from '$lib/ipc/bindings';
  import { i18n } from '$lib/i18n/index.svelte';
  import { targetId, type TabTarget } from '$lib/layout/tabs';
  import { workspace } from '$lib/workspace';
  import { previewTabs } from '$lib/workspace/previewTabs';
  import DocBlocks from './DocBlocks.svelte';
  import OfficePages from './OfficePages.svelte';
  import PdfViewer from './PdfViewer.svelte';
  import PreviewNotes from './PreviewNotes.svelte';
  import PreviewProblem from './PreviewProblem.svelte';
  import type { ViewerProps } from './types';

  let props: ViewerProps = $props();
  let { root, target, stat } = $derived(props);
  const t = i18n.t;
  /** Blocks in the page at first, and per "Show more" (also when the end comes near). */
  const STEP = 400;

  let doc = $state.raw<DocumentPreview | null>(null);
  let problem = $state<string | null>(null);
  let limit = $state(STEP);
  let more = $state<HTMLElement | null>(null);
  let pdf = $state.raw<{ root: RootInfo; target: TabTarget; stat: FsStat } | null>(null);

  let slides = $derived(doc?.format === 'pptx' || doc?.format === 'odp');
  /** The sections with as many blocks as are in the page now. */
  let shown = $derived.by(() => {
    let left = limit;
    const out: { index: number; blocks: readonly DocBlock[]; cut: boolean }[] = [];
    for (const [index, s] of (doc?.sections ?? []).entries()) {
      if (left <= 0) break;
      out.push({ index, blocks: s.blocks.slice(0, left), cut: s.blocks.length > left });
      left -= Math.max(1, s.blocks.length);
    }
    return out;
  });
  let total = $derived((doc?.sections ?? []).reduce((n, s) => n + Math.max(1, s.blocks.length), 0));
  let empty = $derived(
    !!doc && doc.sections.every((s) => s.blocks.length === 0 && !s.title && s.footnotes.length === 0),
  );

  $effect(() => {
    if (!more) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) limit += STEP;
      },
      { rootMargin: '800px' },
    );
    observer.observe(more);
    return () => observer.disconnect();
  });

  onMount(() => {
    const { id } = root;
    const { path } = target;
    void workspace
      .previewDocument(id, path)
      .then((r) => {
        if (r.status === 'ok') doc = r.data as DocumentPreview;
        else problem = r.error.code ?? 'other';
      })
      .catch(() => (problem = 'other'));
    // The package kept for its pictures goes with the tab.
    previewTabs.onClose(
      targetId('preview', target),
      'document',
      () => void workspace.previewRelease(id, path).catch(() => {}),
    );
  });

  function back(): void {
    previewTabs.finish(targetId('preview', target), 'pdf');
    previewTabs.set(targetId('preview', target), 'pdf', null);
    pdf = null;
  }
</script>

{#if problem}
  <PreviewProblem {...props} code={problem} />
{:else}
  <div class="flex h-full min-h-0 flex-col" data-document-viewer={doc ? 'ok' : 'loading'}>
    <div class="flex min-h-9 shrink-0 items-center gap-3 border-b border-border px-4 py-1">
      <span class="min-w-0 flex-1 truncate text-[12px] text-faint">
        {#if doc?.title}<span class="text-muted-foreground">{doc.title}</span>{/if}
        {#if doc?.author}{t('preview.document.by', { name: doc.author })}{/if}
      </span>
      {#if pdf}
        <button
          type="button"
          class="h-7 rounded-md border border-border px-2.5 text-[12.5px] text-body hover:bg-hover"
          onclick={back}
        >
          {t('preview.office.back')}
        </button>
      {/if}
      <div class={pdf ? 'hidden' : ''}>
        <OfficePages {props} onpages={(p) => (pdf = p)} />
      </div>
    </div>
    {#if pdf}
      <div class="min-h-0 flex-1">
        <PdfViewer
          root={pdf.root}
          target={pdf.target}
          stat={pdf.stat}
          viewer="pdf"
          visible={props.visible}
          owner={targetId('preview', props.target)}
        />
      </div>
    {:else if !doc}
      <p class="flex-1 p-6 text-[13px] text-faint">{t('layout.viewer.loading')}</p>
    {:else if empty}
      <p class="flex-1 p-6 text-[13px] text-muted-foreground" role="status">{t('preview.document.empty')}</p>
    {:else}
      <div class="min-h-0 flex-1 overflow-auto">
        <div class="mx-auto max-w-[860px] px-8 py-6 text-[14.5px] leading-[1.65] text-body select-text">
          {#each shown as part (part.index)}
            {@const section = doc.sections[part.index]}
            {#if slides}
              <section
                class="mb-5 overflow-hidden rounded-[12px] border border-border"
                data-slide={part.index + 1}
              >
                <div
                  class="flex items-center gap-2 border-b border-border bg-code-head px-4 py-1.5 text-[12px] text-faint"
                >
                  <span>{t('preview.document.slide', { n: part.index + 1 })}</span>
                  {#if section.hidden}<span>{t('preview.document.hiddenSlide')}</span>{/if}
                </div>
                <div class="px-6 py-4">
                  {#if section.title}
                    <h2 class="mb-2 text-[20px] font-semibold text-foreground">{section.title}</h2>
                  {/if}
                  <DocBlocks blocks={part.blocks} {root} path={target.path} />
                </div>
                {#if section.footnotes.length > 0 && !part.cut}
                  <div class="border-t border-border px-6 py-3 text-[13px] text-muted-foreground">
                    <p class="text-[11.5px] text-faint">{t('preview.document.notes')}</p>
                    <DocBlocks blocks={section.footnotes} {root} path={target.path} />
                  </div>
                {/if}
              </section>
            {:else}
              <DocBlocks blocks={part.blocks} {root} path={target.path} />
              {#if section.footnotes.length > 0 && !part.cut}
                <div class="mt-8 border-t border-border pt-3 text-[13px] text-muted-foreground">
                  <p class="text-[11.5px] text-faint">{t('preview.document.footnotes')}</p>
                  {#each section.footnotes as note, n (n)}
                    <div class="flex gap-2">
                      <span class="pt-2 text-faint tabular-nums">[{n + 1}]</span>
                      <div class="min-w-0"><DocBlocks blocks={[note]} {root} path={target.path} /></div>
                    </div>
                  {/each}
                </div>
              {/if}
            {/if}
          {/each}
          {#if limit < total}
            <button
              bind:this={more}
              type="button"
              class="my-4 text-[12.5px] text-muted-foreground hover:text-foreground"
              onclick={() => (limit += STEP)}
            >
              {t('preview.document.more')}
            </button>
          {/if}
        </div>
      </div>
    {/if}
    {#if !pdf}
      <footer
        class="flex h-7 shrink-0 items-center gap-1.5 overflow-hidden border-t border-border px-3 text-[11.5px] whitespace-nowrap text-faint tabular-nums"
      >
        {#if doc}
          <span>
            {slides
              ? t('preview.document.slides', { count: doc.sections.length })
              : t('preview.document.outline')}
          </span>
          <PreviewNotes notes={doc.notes} />
        {/if}
        <span class="flex-1"></span>
        <span>{formatBytes(stat.size)}</span>
        {#if doc}<span aria-hidden="true">·</span><span class="uppercase">{doc.format}</span>{/if}
      </footer>
    {/if}
  </div>
{/if}
