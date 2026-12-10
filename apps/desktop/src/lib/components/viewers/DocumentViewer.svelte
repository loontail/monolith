<script lang="ts">
  // DOCX, PPTX, ODT and ODP: parsed in Rust into an outline of text,
  // lists, tables and pictures, shown as elements and text. Remote pictures stay an address; macros,
  // scripts and embedded objects are not read. The bar: Contents (a 220 px column of the headings or
  // slides; a click goes there) and Show pages, the user's LibreOffice on that click, which then shows
  // the real pages. Author and pages or slides go to the file popover. A new version on disk is read
  // again in place.
  import { onDestroy, tick, untrack } from 'svelte';
  import {
    Bar,
    Button,
    CutText,
    EmptyState,
    IconButton,
    IslandSide,
    LoadingState,
    Pressable,
  } from '$lib/components/ui';
  import { FileType, ListTree } from '$lib/components/ui/icons';
  import type { DocBlock, DocumentPreview } from '$lib/ipc/bindings';
  import { i18n } from '$lib/i18n/index.svelte';
  import { targetId } from '$lib/layout/strip';
  import { workspace } from '$lib/workspace';
  import { noteKey } from '$lib/workspace/previewData';
  import { previewTabs } from '$lib/workspace/previewTabs';
  import DocBlocks from './DocBlocks.svelte';
  import { OfficePages } from './officePages.svelte';
  import PdfViewer from './PdfViewer.svelte';
  import { keepsLine } from '../file/pane';
  import { paneSide } from '../shell/PaneEdge.svelte';
  import PreviewProblem from './PreviewProblem.svelte';
  import type { ViewerProps } from './types';
  import ViewerBar from './ViewerBar.svelte';
  import ViewerNote from './ViewerNote.svelte';

  let props: ViewerProps = $props();
  let { root, target, stat, onfacts } = $derived(props);
  const t = i18n.t;
  /** What the contents leave the page at least. */
  const VIEW = 320;
  /** Blocks in the page at first, and per "Show more" (also when the end comes near). */
  const STEP = 400;

  let doc = $state.raw<DocumentPreview | null>(null);
  let problem = $state<string | null>(null);
  let limit = $state(STEP);
  let more = $state<HTMLElement | null>(null);
  let page = $state<HTMLElement | null>(null);
  let contents = $state(false);
  const office = new OfficePages(() => props);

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

  interface Heading {
    id: string;
    text: string;
    depth: number;
    /** Blocks before it, over all sections: what must be in the page to show it. */
    at: number;
  }

  /** The contents: each slide, or the headings of the first three levels. */
  let headings = $derived.by((): Heading[] => {
    const out: Heading[] = [];
    let before = 0;
    for (const [s, section] of (doc?.sections ?? []).entries()) {
      if (slides)
        out.push({
          id: `doc-${s}`,
          text: section.title || t('preview.document.slide', { n: s + 1 }),
          depth: 0,
          at: before,
        });
      else
        for (const [b, block] of section.blocks.entries())
          if (block.t === 'heading' && block.level <= 3) {
            const text = block.runs
              .map((r) => r.text)
              .join('')
              .trim();
            if (text) out.push({ id: `doc-${s}-${b}`, text, depth: block.level - 1, at: before + b });
          }
      before += Math.max(1, section.blocks.length);
    }
    return out;
  });

  /** The ids of a section's top headings, by block. */
  const idsOf = (s: number, blocks: readonly DocBlock[]) =>
    blocks.map((block, b) => (block.t === 'heading' && block.level <= 3 ? `doc-${s}-${b}` : undefined));

  async function go(heading: Heading): Promise<void> {
    if (limit <= heading.at) limit = heading.at + STEP;
    await tick();
    page?.querySelector(`#${heading.id}`)?.scrollIntoView({ block: 'start' });
  }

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

  $effect(() => {
    const { id } = root;
    const { path } = target;
    void stat.version.tag;
    let alive = true;
    void workspace
      .previewDocument(id, path)
      .then((r) => {
        if (!alive) return;
        if (r.status === 'ok') {
          doc = r.data as DocumentPreview;
          problem = null;
        } else problem = r.error.code ?? 'other';
      })
      .catch(() => {
        if (alive) problem = 'other';
      });
    // The package kept for its pictures goes with the tab.
    untrack(() =>
      previewTabs.onClose(
        targetId('file', target),
        'document',
        () => void workspace.previewRelease(id, path).catch(() => {}),
      ),
    );
    return () => {
      alive = false;
    };
  });

  $effect(() => {
    if (!doc) return onfacts?.([]);
    onfacts?.([
      ...(doc.author ? [{ key: 'viewer.fact.author' as const, value: doc.author }] : []),
      ...(slides ? [{ key: 'viewer.fact.slides' as const, value: String(doc.sections.length) }] : []),
    ]);
  });

  let notes = $derived.by(() => {
    const out: { id: string; text: string }[] = (doc?.notes ?? []).map((n) => ({
      id: n.code,
      text: t(noteKey(n), { count: n.count }),
    }));
    const why = office.errorKey;
    if (why) out.push({ id: 'office', text: t(why) });
    else if (office.installed === false) out.push({ id: 'office', text: t('preview.office.notInstalled') });
    return out;
  });

  onDestroy(() => office.destroy());
</script>

{#if problem}
  <PreviewProblem {...props} code={problem} />
{:else if office.pages}
  {@const pdf = office.pages}
  <div class="flex h-full min-h-0 flex-col">
    <div class="min-h-0 flex-1">
      <PdfViewer
        root={pdf.root}
        target={pdf.target}
        stat={pdf.stat}
        viewer="pdf"
        visible={props.visible}
        owner={targetId('file', props.target)}
        original={{ root: props.root, path: props.target.path }}
        {onfacts}
      />
    </div>
    <ViewerNote
      notes={[{ id: 'pages', text: t('preview.office.pages') }]}
      action={{ label: t('preview.office.back'), onclick: () => office.back() }}
    />
  </div>
{:else}
  <div class="flex h-full min-h-0 flex-col" data-document-viewer={doc ? 'ok' : 'loading'}>
    <div class="relative flex min-h-0 flex-1">
      {#if contents && doc}
        <!-- An island of its own beside the file's, with its own head. -->
        <IslandSide rest={VIEW} {...paneSide('previewSide', t('viewer.sideWidth'))}>
          <Bar inset="panel" title={t('viewer.bar.contents')} />
          <nav
            class="min-h-0 flex-1 overflow-auto px-2 pb-float-room"
            aria-label={t('viewer.bar.contents')}
            data-document-contents
            {@attach keepsLine}
          >
            {#each headings as heading (heading.id)}
              <Pressable
                class="flex min-h-row-tree w-full min-w-0 items-center rounded-sm pr-2 text-left text-row text-fg over:bg-hover focus-inset"
                style="padding-left: {8 + 15 * heading.depth}px"
                onclick={() => void go(heading)}
              >
                <CutText text={heading.text} tip />
              </Pressable>
            {:else}
              <EmptyState scale="row" text={t('viewer.noContents')} />
            {/each}
          </nav>
        </IslandSide>
      {/if}
      {#if !doc}
        <LoadingState scale="page" />
      {:else if empty}
        <EmptyState scale="page" text={t('preview.document.empty')} />
      {:else}
        <div class="min-h-0 min-w-0 flex-1 overflow-auto" bind:this={page}>
          <div
            class="mx-auto max-w-[860px] px-8 pt-6 pb-float-room text-base leading-relaxed text-fg select-text"
          >
            {#each shown as part (part.index)}
              {@const section = doc.sections[part.index]}
              {#if slides}
                <section
                  id="doc-{part.index}"
                  class="mb-5 overflow-hidden rounded-md border border-line"
                  data-slide={part.index + 1}
                >
                  <div
                    class="flex items-center gap-2 border-b border-line surface-card px-4 py-1.5 text-label text-faint"
                  >
                    <span>{t('preview.document.slide', { n: part.index + 1 })}</span>
                    {#if section.hidden}<span>{t('preview.document.hiddenSlide')}</span>{/if}
                  </div>
                  <div class="px-6 py-4">
                    {#if section.title}
                      <h2 class="mb-2 text-page text-fg">{section.title}</h2>
                    {/if}
                    <DocBlocks blocks={part.blocks} {root} path={target.path} />
                  </div>
                  {#if section.footnotes.length > 0 && !part.cut}
                    <div class="border-t border-line px-6 py-3 text-base text-muted">
                      <p class="text-label text-faint">{t('preview.document.notes')}</p>
                      <DocBlocks blocks={section.footnotes} {root} path={target.path} />
                    </div>
                  {/if}
                </section>
              {:else}
                <DocBlocks
                  blocks={part.blocks}
                  {root}
                  path={target.path}
                  ids={idsOf(part.index, part.blocks)}
                />
                {#if section.footnotes.length > 0 && !part.cut}
                  <div class="mt-8 border-t border-line pt-3 text-base text-muted">
                    <p class="text-label text-faint">{t('preview.document.footnotes')}</p>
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
              <span bind:this={more} class="my-4 block">
                <Button size="sm" variant="ghost" onclick={() => (limit += STEP)}>
                  {t('preview.document.more')}
                </Button>
              </span>
            {/if}
          </div>
        </div>
      {/if}
      {#if doc}
        <ViewerBar label={t('viewer.bar.document')}>
          <IconButton
            size="md"
            icon={ListTree}
            label={t('viewer.bar.contents')}
            active={contents}
            onclick={() => (contents = !contents)}
            data-document-contents-switch
          />
          {#if office.installed}
            <Button
              size="strip"
              variant="ghost"
              icon={FileType}
              busy={office.working}
              onclick={() => void office.convert()}
              data-office-convert
            >
              {office.working ? t('preview.office.working') : t('viewer.bar.showPages')}
            </Button>
          {/if}
        </ViewerBar>
      {/if}
    </div>
    <ViewerNote {notes} />
  </div>
{/if}
