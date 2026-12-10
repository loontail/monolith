<script lang="ts">
  // EPUB: the core lists the book and rebuilds a chapter as HTML without
  // anything active or remote; the chapter then shows in the static HTML frame (its sanitizer, a
  // nested `sandbox=""` frame and its CSP). The book's own pictures, style sheets and fonts come from
  // the book, through the core, by the chapter's relative names. The bar: Contents (a 220 px column
  // of the chapters), previous and next. Author and chapter go to the file popover. A new version on
  // disk opens again at the same chapter. Another chapter: the one that shows stays for a moment
  // while the next is drawn (the frame keeps it meanwhile), then a spinner covers it until the next
  // shows; the first one waits with a spinner after its own moment.
  import { onDestroy } from 'svelte';
  import { Bar, CutText, IconButton, IslandSide, LoadingState, Overdue, Pressable } from '$lib/components/ui';
  import { ChevronLeft, ChevronRight, ListTree } from '$lib/components/ui/icons';
  import type { EpubPreview, ViewerStatus } from '$lib/ipc/bindings';
  import { i18n } from '$lib/i18n/index.svelte';
  import { targetId } from '$lib/layout/strip';
  import { cn } from '$lib/utils';
  import { FrameDocument } from '$lib/viewers/document.svelte';
  import { resolveResource, viewerStatus } from '$lib/viewers/files';
  import { appLook, type Lease } from '$lib/viewers/frames.svelte';
  import { NAME_MAX, RESOURCE_COUNT_MAX, TRANSFER_MAX, type FromFrame } from '$lib/viewers/protocol';
  import { workspace } from '$lib/workspace';
  import { noteKey, unframe } from '$lib/workspace/previewData';
  import { previewTabs } from '$lib/workspace/previewTabs';
  import BarGap from './BarGap.svelte';
  import { keepsLine } from '../file/pane';
  import { paneSide } from '../shell/PaneEdge.svelte';
  import CannotShow from './CannotShow.svelte';
  import PreviewProblem from './PreviewProblem.svelte';
  import type { ViewerProps } from './types';
  import ViewerBar from './ViewerBar.svelte';
  import ViewerFrame from './ViewerFrame.svelte';
  import ViewerNote from './ViewerNote.svelte';

  let props: ViewerProps = $props();
  let { root, target, stat, onfacts } = $derived(props);
  const t = i18n.t;
  /** What the contents leave the page at least. */
  const VIEW = 320;

  let owner = $derived(targetId('file', target));
  let book = $state.raw<EpubPreview | null>(null);
  let problem = $state<string | null>(null);
  let chapter = $state(0);
  let contents = $state(true);
  let available = $state<ViewerStatus | null>(null);
  let lease = $state.raw<Lease | null>(null);
  /** Resources asked for and bytes sent, per document. */
  let asked = { doc: 0, count: 0, bytes: 0 };

  void viewerStatus().then((s) => (available = s));

  $effect(() => {
    const { id } = root;
    const { path } = target;
    void stat.version.tag;
    let alive = true;
    void workspace
      .previewEpub(id, path)
      .then((r) => {
        if (!alive) return;
        if (r.status !== 'ok') {
          problem = r.error.code ?? 'other';
          return;
        }
        problem = null;
        book = r.data as EpubPreview;
        chapter = Math.min(
          previewTabs.get<number>(owner, 'chapter') ?? 0,
          Math.max(0, book.chapters.length - 1),
        );
        previewTabs.onClose(owner, 'book', () => void workspace.previewRelease(id, path).catch(() => {}));
      })
      .catch(() => {
        if (alive) problem = 'other';
      });
    return () => {
      alive = false;
    };
  });

  onDestroy(() => frame.destroy());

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
        ...appLook(),
        state: null,
        data,
        url: null,
      } as const;
      return { ok: true, message, transfer: [data] };
    },
  });
  let status = $derived(frame.status);
  /** A chapter showed in the frame: the next one is drawn there while this one stays. */
  let drawn = $state(false);
  $effect(() => {
    if (status === 'shown') drawn = true;
    else if (status === 'failed') drawn = false;
  });
  /** The next chapter is drawn past the moment: the one that showed gave way to its wait. */
  const turning = new Overdue(() => status === 'loading' && drawn);

  $effect(() => {
    if (!book) return onfacts?.([]);
    const title = book.chapters[chapter]?.title ?? t('preview.epub.chapter', { n: chapter + 1 });
    onfacts?.([
      ...(book.authors.length > 0
        ? [{ key: 'viewer.fact.author' as const, value: book.authors.join(', ') }]
        : []),
      { key: 'viewer.fact.chapter', value: title },
    ]);
  });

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

  let notes = $derived([
    { id: 'off', text: t('preview.epub.note') },
    ...(book?.notes ?? []).map((n) => ({ id: n.code, text: t(noteKey(n), { count: n.count }) })),
  ]);
</script>

{#if problem}
  <PreviewProblem {...props} code={problem} />
{:else if available && !available.available}
  <div class="flex h-full min-h-0 flex-col" data-epub-viewer="unavailable">
    <CannotShow
      {root}
      path={target.path}
      {stat}
      text={available.reason === 'notBuilt'
        ? t('frame.unavailable.notBuilt')
        : t('frame.unavailable.noHandler')}
      data-viewer-unavailable={available.reason}
    />
  </div>
{:else}
  <div class="flex h-full min-h-0 flex-col" data-epub-viewer={book ? status : 'loading'}>
    <div class="relative flex min-h-0 flex-1">
      {#if contents && book}
        <!-- An island of its own beside the file's, with its own head. -->
        <IslandSide rest={VIEW} {...paneSide('previewSide', t('viewer.sideWidth'))}>
          <Bar inset="panel" title={t('preview.epub.contents')} />
          <nav
            class="min-h-0 flex-1 overflow-auto px-2 pb-float-room"
            aria-label={t('preview.epub.contents')}
            {@attach keepsLine}
          >
            {#each book.chapters as item, i (i)}
              <Pressable
                class={cn(
                  'flex min-h-row-tree w-full min-w-0 items-center rounded-sm pr-2 text-left text-row focus-inset row-press',
                  i === chapter ? 'row-chosen text-fg' : 'text-fg over:bg-hover',
                )}
                style="padding-left: {8 + item.depth * 15}px"
                aria-current={i === chapter ? 'page' : undefined}
                data-epub-chapter={i}
                onclick={() => go(i)}
              >
                <CutText text={item.title ?? t('preview.epub.chapter', { n: i + 1 })} tip />
              </Pressable>
            {/each}
          </nav>
        </IslandSide>
      {/if}
      <!-- The book's page scrolls in its frame, where the app cannot see: the head keeps its line. -->
      <div class="relative min-w-0 flex-1 bg-paper" {@attach available?.available ? keepsLine : null}>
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
        {#if !book || (status === 'loading' && (!drawn || turning.late))}
          <div class="absolute inset-0 z-sticky flex surface-card">
            <LoadingState scale="page" after={drawn ? 0 : undefined} />
          </div>
        {:else if status === 'failed'}
          <div class="absolute inset-0 z-sticky flex surface-card">
            <CannotShow
              {root}
              path={target.path}
              {stat}
              text={t(`frame.error.${frame.error ?? 'render'}`)}
              failed
            />
          </div>
        {/if}
      </div>
      {#if book}
        <ViewerBar label={t('viewer.bar.book')}>
          <IconButton
            size="md"
            icon={ListTree}
            label={t('preview.epub.contents')}
            active={contents}
            onclick={() => (contents = !contents)}
          />
          <BarGap />
          <IconButton
            size="md"
            icon={ChevronLeft}
            label={t('preview.epub.previous')}
            disabled={chapter === 0}
            onclick={() => go(chapter - 1)}
          />
          <IconButton
            size="md"
            icon={ChevronRight}
            label={t('preview.epub.next')}
            disabled={chapter >= book.chapters.length - 1}
            onclick={() => go(chapter + 1)}
          />
        </ViewerBar>
      {/if}
    </div>
    <ViewerNote {notes} />
  </div>
{/if}
