<script lang="ts">
  // EPUB (W5-05; ide-program §2.6): the core lists the book and rebuilds a chapter as HTML
  // without anything active or remote; the chapter then shows in W4-01's static HTML frame
  // (its sanitizer, a nested `sandbox=""` frame and its CSP). The book's own pictures, style
  // sheets and fonts come from the book, through the core, by the chapter's relative names.
  import ChevronLeft from '@lucide/svelte/icons/chevron-left';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import { onMount } from 'svelte';
  import { formatBytes } from '$lib/chat/composer';
  import type { EpubPreview, ViewerStatus } from '$lib/ipc/bindings';
  import { i18n } from '$lib/i18n/index.svelte';
  import { targetId } from '$lib/layout/tabs';
  import { cn } from '$lib/utils';
  import { FrameDocument } from '$lib/viewers/document.svelte';
  import { resolveResource, viewerStatus } from '$lib/viewers/files';
  import { appTheme, type Lease } from '$lib/viewers/frames.svelte';
  import { NAME_MAX, RESOURCE_COUNT_MAX, TRANSFER_MAX, type FromFrame } from '$lib/viewers/protocol';
  import { workspace } from '$lib/workspace';
  import { previewTabs } from '$lib/workspace/previewTabs';
  import { unframe } from '$lib/workspace/previewData';
  import ViewerFrame from '../ViewerFrame.svelte';
  import PreviewNotes from './PreviewNotes.svelte';
  import PreviewProblem from './PreviewProblem.svelte';
  import type { ViewerProps } from './types';

  let props: ViewerProps = $props();
  let { root, target, stat } = $derived(props);
  const t = i18n.t;

  let owner = $derived(targetId('preview', target));
  let book = $state.raw<EpubPreview | null>(null);
  let problem = $state<string | null>(null);
  let chapter = $state(0);
  let available = $state<ViewerStatus | null>(null);
  let lease = $state.raw<Lease | null>(null);
  /** Resources asked for and bytes sent, per document. */
  let asked = { doc: 0, count: 0, bytes: 0 };

  void viewerStatus().then((s) => (available = s));
  onMount(() => {
    const { id } = root;
    const { path } = target;
    void workspace
      .previewEpub(id, path)
      .then((r) => {
        if (r.status !== 'ok') {
          problem = r.error.code ?? 'other';
          return;
        }
        book = r.data as EpubPreview;
        chapter = Math.min(previewTabs.get<number>(owner, 'chapter') ?? 0, book.chapters.length - 1);
        previewTabs.onClose(owner, 'book', () => void workspace.previewRelease(id, path).catch(() => {}));
      })
      .catch(() => (problem = 'other'));
    return () => frame.destroy();
  });

  const frame = new FrameDocument({
    key: () => `${root.id}|${target.path}|${stat.version.tag}|${chapter}`,
    on: onmessage,
    async open(_lease, doc) {
      asked = { doc, count: 0, bytes: 0 };
      const r = await workspace.previewEpubChapter(root.id, target.path, chapter);
      if (r.status !== 'ok') return { ok: false, error: 'unreadable' };
      const data = r.data;
      const message = {
        v: 1,
        type: 'open',
        doc,
        name: (book?.chapters[chapter]?.title ?? book?.title ?? '').slice(0, NAME_MAX),
        size: data.byteLength,
        theme: appTheme(),
        state: null,
        data,
        url: null,
      } as const;
      return { ok: true, message, transfer: [data] };
    },
  });
  let status = $derived(frame.status);

  /** A picture, style sheet or font of the book, within this chapter's budget. */
  async function resource(doc: number, req: number, ref: string): Promise<void> {
    const reply = (mime: string, data: ArrayBuffer | null) => {
      if (frame.lease?.doc === doc)
        frame.post({ v: 1, type: 'resource', doc, req, mime, data }, data ? [data] : []);
    };
    const part = book?.chapters[chapter] ? resolveResource(book.chapters[chapter].part, ref) : null;
    if (!part || asked.doc !== doc || asked.count >= RESOURCE_COUNT_MAX || asked.bytes >= TRANSFER_MAX) {
      reply('', null);
      return;
    }
    asked.count += 1;
    try {
      const r = await workspace.previewPart(root.id, target.path, part);
      const got = r.status === 'ok' ? unframe(r.data) : null;
      if (!got || asked.doc !== doc || asked.bytes + got.body.byteLength > TRANSFER_MAX) {
        reply('', null);
        return;
      }
      asked.bytes += got.body.byteLength;
      reply(got.header, got.body.slice().buffer);
    } catch {
      reply('', null);
    }
  }

  function onmessage(m: FromFrame): void {
    if (m.type === 'resource') void resource(m.doc, m.req, m.path);
  }

  function go(index: number): void {
    if (!book || index < 0 || index >= book.chapters.length || index === chapter) return;
    chapter = index;
    previewTabs.set(owner, 'chapter', index);
    // The frame holds another chapter: it opens this one.
    if (lease) frame.attach(lease);
  }
</script>

{#if problem}
  <PreviewProblem {...props} code={problem} />
{:else}
  <div class="flex h-full min-h-0 flex-col" data-epub-viewer={book ? status : 'loading'}>
    <div class="flex min-h-0 flex-1">
      <nav
        class="w-60 shrink-0 overflow-auto border-r border-border py-2"
        aria-label={t('preview.epub.contents')}
      >
        {#each book?.chapters ?? [] as item, i (i)}
          <button
            type="button"
            class={cn(
              'block w-full truncate px-3 py-1 text-left text-[12.5px] hover:bg-hover',
              i === chapter ? 'bg-hover text-foreground' : 'text-muted-foreground',
            )}
            style:padding-left="{12 + item.depth * 14}px"
            title={item.title ?? item.part}
            aria-current={i === chapter ? 'page' : undefined}
            data-epub-chapter={i}
            onclick={() => go(i)}
          >
            {item.title ?? t('preview.epub.chapter', { n: i + 1 })}
          </button>
        {/each}
      </nav>
      <div class="relative min-w-0 flex-1 bg-white">
        {#if book && available?.available}
          <ViewerFrame
            page="html"
            {owner}
            onmessage={(m) => frame.message(m)}
            onlease={(l) => {
              lease = l;
              frame.attach(l);
            }}
          />
        {/if}
        {#if available && !available.available}
          <div class="absolute inset-0 bg-background">
            <PreviewProblem
              {...props}
              message={available.reason === 'notBuilt'
                ? t('frame.unavailable.notBuilt')
                : t('frame.unavailable.noHandler')}
            />
          </div>
        {:else if !book || status === 'loading' || status === 'failed'}
          <div
            class="pointer-events-none absolute inset-0 z-[2] grid place-items-center bg-code"
            role="status"
          >
            <p class="text-[13px] text-muted-foreground">
              {status === 'failed' ? t(`frame.error.${frame.error ?? 'render'}`) : t('frame.loading')}
            </p>
          </div>
        {/if}
      </div>
    </div>
    <footer
      class="flex h-7 shrink-0 items-center gap-1.5 overflow-hidden border-t border-border px-3 text-[11.5px] whitespace-nowrap text-faint tabular-nums"
    >
      <button
        type="button"
        class="grid size-5 place-items-center rounded hover:bg-hover hover:text-foreground disabled:opacity-40"
        aria-label={t('preview.epub.previous')}
        disabled={chapter === 0}
        onclick={() => go(chapter - 1)}
      >
        <ChevronLeft class="size-3.5" />
      </button>
      <button
        type="button"
        class="grid size-5 place-items-center rounded hover:bg-hover hover:text-foreground disabled:opacity-40"
        aria-label={t('preview.epub.next')}
        disabled={!book || chapter >= book.chapters.length - 1}
        onclick={() => go(chapter + 1)}
      >
        <ChevronRight class="size-3.5" />
      </button>
      {#if book}
        <span>{t('preview.epub.position', { n: chapter + 1, total: book.chapters.length })}</span>
        <span aria-hidden="true">·</span>
        <span>{t('preview.epub.note')}</span>
        <PreviewNotes notes={book.notes} />
        <span class="flex-1"></span>
        <span class="truncate">
          {book.title ?? ''}{#if book.authors.length > 0}&nbsp;· {book.authors.join(', ')}{/if}
        </span>
        <span aria-hidden="true">·</span>
      {:else}
        <span class="flex-1"></span>
      {/if}
      <span>{formatBytes(stat.size)}</span>
      <span aria-hidden="true">·</span>
      <span>EPUB</span>
    </footer>
  </div>
{/if}
