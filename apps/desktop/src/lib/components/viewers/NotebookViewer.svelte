<script lang="ts">
  // Jupyter notebooks, read-only: parsed in Rust, Markdown cells
  // through the chat's safe renderer with formulas, code cells highlighted, and the outputs the
  // notebook kept. Nothing runs: there is no kernel, and JavaScript and widget outputs are only
  // named. An HTML output shows below the notebook, in the static HTML frame without scripts, on a click;
  // its top edge moves, and the window keeps its share of the height.
  // Cells and language go to the file popover. A new version on disk is read again in place.
  import { onDestroy } from 'svelte';
  import {
    Button,
    CutText,
    EmptyState,
    IconButton,
    LoadingState,
    ResizeHandle,
  } from '@monolith/design-system';
  import { X } from '@monolith/design-system/icons';
  import CodeFence from '$lib/components/markdown/CodeFence.svelte';
  import { setMarkdownImages } from '$lib/components/markdown/images';
  import Markdown from '$lib/components/markdown/Markdown.svelte';
  import type { NotebookPreview } from '$lib/ipc/bindings';
  import { i18n } from '$lib/i18n/index.svelte';
  import { targetId } from '$lib/layout/strip';
  import { layout } from '$lib/stores';
  import { PANES } from '$lib/stores/layout.svelte';
  import { FrameDocument } from '$lib/viewers/document.svelte';
  import { viewerStatus } from '$lib/viewers/files';
  import { appLook } from '$lib/viewers/frames.svelte';
  import { fileUrl, workspace } from '$lib/workspace';
  import { joinInRoot, parentOf } from '$lib/workspace/links';
  import { noteKey } from '$lib/workspace/previewData';
  import NotebookOutputs from './NotebookOutputs.svelte';
  import PreviewProblem from './PreviewProblem.svelte';
  import type { ViewerProps } from './types';
  import ViewerFrame from './ViewerFrame.svelte';
  import ViewerNote from './ViewerNote.svelte';

  let props: ViewerProps = $props();
  let { root, target, stat, onfacts } = $derived(props);
  const t = i18n.t;
  /** Cells in the page at first, and per step. */
  const STEP = 100;

  let owner = $derived(targetId('file', target));
  let nb = $state.raw<NotebookPreview | null>(null);
  let problem = $state<string | null>(null);
  let limit = $state(STEP);
  let more = $state<HTMLElement | null>(null);
  let frames = $state(false);
  let html = $state.raw<{ id: number; text: string; count: number | null } | null>(null);
  let next = 1;

  const SHARE = PANES.notebookHtml;
  let tall = $state(0);
  /** The HTML output's share of the height, per mille, and the same in px. */
  let share = $derived(layout.paneWidth('notebookHtml') ?? SHARE.default);
  const px = (mille: number) => Math.round((tall * mille) / 1000);
  const mille = (height: number) => (tall > 0 ? Math.round((height / tall) * 1000) : SHARE.default);
  function keep(height: number) {
    const next = mille(height);
    layout.setPaneWidth('notebookHtml', next === SHARE.default ? null : next);
  }

  void viewerStatus().then((s) => (frames = s.available));

  $effect(() => {
    const { id } = root;
    const { path } = target;
    void stat.version.tag;
    let alive = true;
    void workspace
      .previewNotebook(id, path)
      .then((r) => {
        if (!alive) return;
        if (r.status === 'ok') {
          nb = r.data as NotebookPreview;
          problem = null;
        } else problem = r.error.code ?? 'other';
      })
      .catch(() => {
        if (alive) problem = 'other';
      });
    return () => {
      alive = false;
    };
  });

  onDestroy(() => frame.destroy());

  $effect(() => {
    if (!nb) return onfacts?.([]);
    const language = nb.kernel ?? nb.language;
    onfacts?.([
      { key: 'viewer.fact.cells', value: String(nb.cells.length) },
      ...(language ? [{ key: 'viewer.fact.language' as const, value: language }] : []),
    ]);
  });

  // Pictures in Markdown cells: files of the notebook's own root. Remote ones stay text.
  setMarkdownImages({
    resolve: async (href) => {
      const rel = joinInRoot(parentOf(target.path), href);
      const src = rel === null ? null : fileUrl(root, rel);
      return src === null ? null : { src };
    },
  });

  const frame = new FrameDocument({
    key: () => `${root.id}|${target.path}|${stat.version.tag}|html${html?.id ?? 0}`,
    // The output's own resources are never loaded: every request gets nothing.
    on: (m) => {
      if (m.type === 'resource')
        frame.post({ v: 1, type: 'resource', doc: m.doc, req: m.req, mime: '', data: null });
    },
    async open(_lease, doc) {
      const data = new TextEncoder().encode(html?.text ?? '').buffer as ArrayBuffer;
      const message = {
        v: 1,
        type: 'open',
        doc,
        name: 'output.html',
        size: data.byteLength,
        ...appLook(),
        state: null,
        data,
        url: null,
      } as const;
      return { ok: true, message, transfer: [data] };
    },
  });

  function show(text: string, count: number | null): void {
    html = { id: next++, text, count };
    if (frame.lease) frame.attach(frame.lease);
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
</script>

{#if problem}
  <PreviewProblem {...props} code={problem} />
{:else}
  <div
    class="flex h-full min-h-0 flex-col"
    bind:clientHeight={tall}
    data-notebook-viewer={nb ? 'ok' : 'loading'}
  >
    {#if !nb}
      <LoadingState scale="page" />
    {:else if nb.cells.length === 0}
      <EmptyState scale="page" text={t('preview.notebook.empty')} />
    {:else}
      <div class="min-h-0 flex-1 overflow-auto">
        <div class="mx-auto max-w-doc-wide px-6 py-5">
          {#each nb.cells.slice(0, limit) as cell, i (i)}
            <div class="mb-4 flex gap-3" data-notebook-cell={cell.kind}>
              <span class="w-[8ch] shrink-0 pt-1.5 text-right font-mono text-caption text-faint tabular-nums">
                {#if cell.kind === 'code'}
                  {t('preview.notebook.in', { n: cell.executionCount ?? ' ' })}
                {/if}
              </span>
              <div class="min-w-0 flex-1">
                {#if cell.kind === 'markdown'}
                  <div class="text-base leading-relaxed">
                    <Markdown text={cell.source} />
                    {#each cell.attachments as image (image.name)}
                      <img
                        src={`data:${image.mime};base64,${image.data}`}
                        alt={image.name}
                        class="my-2 max-w-full rounded-xs"
                      />
                    {/each}
                  </div>
                {:else if cell.kind === 'code'}
                  <CodeFence lang={nb.language || null} text={cell.source} />
                  <NotebookOutputs
                    outputs={cell.outputs}
                    onhtml={(text) => show(text, cell.executionCount ?? null)}
                  />
                {:else}
                  <pre
                    class="overflow-x-auto rounded-sm border border-line px-3 py-2 font-mono text-code text-muted select-text">{cell.source}</pre>
                {/if}
              </div>
            </div>
          {/each}
          {#if limit < nb.cells.length}
            <span bind:this={more} class="my-4 block">
              <Button size="sm" variant="ghost" onclick={() => (limit += STEP)}>
                {t('preview.notebook.more')}
              </Button>
            </span>
          {/if}
        </div>
      </div>
    {/if}
    {#if html && frames}
      <div
        class="relative flex min-h-pane-min shrink-0 flex-col border-t border-line"
        style:height="{share / 10}%"
        data-notebook-html-pane
      >
        {#if tall > 0}
          <ResizeHandle
            axis="y"
            reverse
            class="absolute inset-x-0 top-0 -translate-y-1/2"
            label={t('preview.notebook.htmlHeight')}
            value={px(share)}
            min={px(SHARE.min)}
            max={px(SHARE.max)}
            default={px(SHARE.default)}
            onchange={(height) => layout.setPaneWidth('notebookHtml', mille(height), false)}
            onend={keep}
            onreset={() => layout.setPaneWidth('notebookHtml', null)}
            data-notebook-html-edge
          />
        {/if}
        <div
          class="flex h-8 shrink-0 items-center gap-2 border-b border-line pr-1.5 pl-4 text-label text-muted"
        >
          <CutText
            text={html.count === null
              ? t('preview.notebook.htmlTitleNoCount')
              : t('preview.notebook.htmlTitle', { n: html.count })}
            class="flex-1"
          />
          <IconButton
            size="sm"
            icon={X}
            label={t('preview.notebook.htmlClose')}
            tip={false}
            onclick={() => (html = null)}
          />
        </div>
        <div class="min-h-0 flex-1 bg-paper">
          <ViewerFrame
            page="html"
            {owner}
            onmessage={(m) => frame.message(m)}
            onlease={(l) => frame.attach(l)}
          />
        </div>
      </div>
    {/if}
    {#if nb}
      <ViewerNote
        notes={[
          { id: 'notRun', text: t('preview.notebook.notRun') },
          ...nb.notes.map((n) => ({ id: n.code, text: t(noteKey(n), { count: n.count }) })),
        ]}
      />
    {/if}
  </div>
{/if}
