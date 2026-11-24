<script lang="ts">
  // Jupyter notebooks, read-only (W5-05; ide-program §2.7): parsed in Rust, Markdown cells through
  // the chat's safe renderer with formulas, code cells highlighted, and the outputs the notebook
  // kept. Nothing runs: there is no kernel, and JavaScript and widget outputs are only named. An
  // HTML output shows below the notebook, in W4-01's frame without scripts, on a click.
  import X from '@lucide/svelte/icons/x';
  import { onMount } from 'svelte';
  import { formatBytes } from '$lib/chat/composer';
  import CodeFence from '$lib/components/markdown/CodeFence.svelte';
  import { setMarkdownImages } from '$lib/components/markdown/images';
  import Markdown from '$lib/components/markdown/Markdown.svelte';
  import type { NotebookPreview } from '$lib/ipc/bindings';
  import { i18n } from '$lib/i18n/index.svelte';
  import { targetId } from '$lib/layout/tabs';
  import { FrameDocument } from '$lib/viewers/document.svelte';
  import { viewerStatus } from '$lib/viewers/files';
  import { appTheme } from '$lib/viewers/frames.svelte';
  import { fileUrl, workspace } from '$lib/workspace';
  import { joinInRoot, parentOf } from '$lib/workspace/links';
  import ViewerFrame from '../ViewerFrame.svelte';
  import NotebookOutputs from './NotebookOutputs.svelte';
  import PreviewNotes from './PreviewNotes.svelte';
  import PreviewProblem from './PreviewProblem.svelte';
  import type { ViewerProps } from './types';

  let props: ViewerProps = $props();
  let { root, target, stat } = $derived(props);
  const t = i18n.t;
  /** Cells in the page at first, and per step. */
  const STEP = 100;

  let owner = $derived(targetId('preview', target));
  let nb = $state.raw<NotebookPreview | null>(null);
  let problem = $state<string | null>(null);
  let limit = $state(STEP);
  let more = $state<HTMLElement | null>(null);
  let frames = $state(false);
  let html = $state.raw<{ id: number; text: string; count: number | null } | null>(null);
  let next = 1;

  void viewerStatus().then((s) => (frames = s.available));
  onMount(() => {
    void workspace
      .previewNotebook(root.id, target.path)
      .then((r) => {
        if (r.status === 'ok') nb = r.data as NotebookPreview;
        else problem = r.error.code ?? 'other';
      })
      .catch(() => (problem = 'other'));
    return () => frame.destroy();
  });

  // Pictures in Markdown cells: files of the notebook's own root. Remote ones stay text.
  setMarkdownImages({
    resolve: async (href) => {
      const rel = joinInRoot(parentOf(target.path), href);
      return rel === null ? null : fileUrl(root, rel);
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
        theme: appTheme(),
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
  <div class="flex h-full min-h-0 flex-col" data-notebook-viewer={nb ? 'ok' : 'loading'}>
    <div class="min-h-0 flex-1 overflow-auto">
      {#if !nb}
        <p class="p-6 text-[13px] text-faint">{t('layout.viewer.loading')}</p>
      {:else if nb.cells.length === 0}
        <p class="p-6 text-[13px] text-muted-foreground" role="status">{t('preview.notebook.empty')}</p>
      {:else}
        <div class="mx-auto max-w-[920px] px-6 py-5">
          {#each nb.cells.slice(0, limit) as cell, i (i)}
            <div class="mb-4 flex gap-3" data-notebook-cell={cell.kind}>
              <span class="w-14 shrink-0 pt-1.5 text-right font-mono text-[11.5px] text-faint tabular-nums">
                {#if cell.kind === 'code'}
                  {t('preview.notebook.in', { n: cell.executionCount ?? ' ' })}
                {/if}
              </span>
              <div class="min-w-0 flex-1">
                {#if cell.kind === 'markdown'}
                  <div class="text-[14.5px] leading-[1.7]">
                    <Markdown text={cell.source} />
                    {#each cell.attachments as image (image.name)}
                      <img
                        src={`data:${image.mime};base64,${image.data}`}
                        alt={image.name}
                        title={image.name}
                        class="my-2 max-w-full rounded"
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
                    class="overflow-x-auto rounded-md border border-border px-3 py-2 font-mono text-[12.5px] text-muted-foreground select-text">{cell.source}</pre>
                {/if}
              </div>
            </div>
          {/each}
          {#if limit < nb.cells.length}
            <button
              bind:this={more}
              type="button"
              class="my-4 text-[12.5px] text-muted-foreground hover:text-foreground"
              onclick={() => (limit += STEP)}
            >
              {t('preview.notebook.more')}
            </button>
          {/if}
        </div>
      {/if}
    </div>
    {#if html && frames}
      <div class="flex h-[45%] min-h-32 shrink-0 flex-col border-t border-border" data-notebook-html-pane>
        <div class="flex h-8 shrink-0 items-center gap-2 border-b border-border px-3 text-[12px] text-faint">
          <span class="flex-1 truncate">
            {html.count === null
              ? t('preview.notebook.htmlTitleNoCount')
              : t('preview.notebook.htmlTitle', { n: html.count })}
          </span>
          <button
            type="button"
            class="grid size-5 place-items-center rounded hover:bg-hover hover:text-foreground"
            aria-label={t('preview.notebook.htmlClose')}
            onclick={() => (html = null)}
          >
            <X class="size-3.5" />
          </button>
        </div>
        <div class="min-h-0 flex-1 bg-white">
          <ViewerFrame
            page="html"
            {owner}
            onmessage={(m) => frame.message(m)}
            onlease={(l) => frame.attach(l)}
          />
        </div>
      </div>
    {/if}
    <footer
      class="flex h-7 shrink-0 items-center gap-1.5 overflow-hidden border-t border-border px-3 text-[11.5px] whitespace-nowrap text-faint tabular-nums"
    >
      {#if nb}
        <span>
          {t(nb.cells.length === 1 ? 'preview.notebook.cell' : 'preview.notebook.cells', {
            count: nb.cells.length,
          })}
        </span>
        <span aria-hidden="true">·</span>
        <span>{t('preview.notebook.notRun')}</span>
        <PreviewNotes notes={nb.notes} />
        <span class="flex-1"></span>
        <span class="truncate">{nb.kernel ?? nb.language}</span>
        <span aria-hidden="true">·</span>
      {:else}
        <span class="flex-1"></span>
      {/if}
      <span>{formatBytes(stat.size)}</span>
    </footer>
  </div>
{/if}
