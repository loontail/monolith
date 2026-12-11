<script lang="ts">
  // One entry of an archive in the app's own viewer for its type: text and code read-only as the
  // editor shows them, Markdown rendered, pictures, video and audio from its bytes, and workbooks,
  // databases, documents, books, notebooks and fonts read by the core through the entry's address.
  // The core unpacks it into memory, at most 16 MB; a larger one, a view that needs the file on disk
  // (PDF, 3D, old office files) or bytes of no known kind say so, with Extract beside the archive.
  import type { Snippet } from 'svelte';
  import { formatBytes } from '$lib/chat/composer';
  import Markdown from '$lib/components/markdown/Markdown.svelte';
  import { setMarkdownImages } from '$lib/components/markdown/images';
  import { LoadingState } from '@monolith/design-system';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { ArchiveEntry, FileKind, FsStat, RootInfo } from '$lib/ipc/bindings';
  import type { TabTarget } from '$lib/layout/strip';
  import { parseMarkdown } from '$lib/markdown';
  import { workspace } from '$lib/workspace';
  import { extensionOf, viewerOf, type ViewerKind } from '$lib/workspace/preview';
  import { hexDump, pictureBlob, problemKey, unframeEntry } from '$lib/workspace/previewData';
  import CannotShow from './CannotShow.svelte';
  import ReadOnlyCode from './ReadOnlyCode.svelte';
  import { type EntrySource, VIEWERS, type ViewerModule } from './types';

  interface Props {
    root: RootInfo;
    /** The archive. */
    target: TabTarget;
    stat: FsStat;
    entry: ArchiveEntry;
    visible: boolean;
    /** Extract beside the archive. */
    onextract: () => void;
    /** Asks for the archive's password (an encrypted 7z or zip entry); none where no password opens it. */
    onunlock?: (() => void) | null;
    /** A control of the entry's viewer for its header row (a workbook's sheets). */
    onheader?: (part: Snippet | null) => void;
  }

  let { root, target, stat, entry, visible, onextract, onunlock = null, onheader }: Props = $props();
  const t = i18n.t;

  /** The most an entry is unpacked to for showing (the core's cap). */
  const ENTRY_MAX = 16 * 1024 * 1024;
  /** Bytes shown as hex. */
  const HEX_MAX = 64 * 1024;
  /** Above this Markdown is shown as text. */
  const MARKDOWN_MAX = 2 * 1024 * 1024;

  /** Viewers that read through the entry's address or from its bytes. */
  const OWN: ReadonlySet<ViewerKind> = new Set([
    'image',
    'svg',
    'video',
    'audio',
    'data',
    'document',
    'epub',
    'notebook',
    'font',
  ]);
  /** Views that need the file on disk. */
  const ON_DISK: ReadonlySet<ViewerKind> = new Set(['pdf', 'model', 'cad', 'office', 'picture']);

  const MEDIA: Readonly<Record<string, string>> = {
    mp4: 'video/mp4',
    m4v: 'video/mp4',
    webm: 'video/webm',
    mov: 'video/quicktime',
    ogv: 'video/ogg',
    mp3: 'audio/mpeg',
    m4a: 'audio/mp4',
    aac: 'audio/aac',
    wav: 'audio/wav',
    flac: 'audio/flac',
    ogg: 'audio/ogg',
    oga: 'audio/ogg',
    opus: 'audio/ogg',
  };
  const IMAGE: Readonly<Record<string, string>> = {
    png: 'image/png',
    apng: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    jfif: 'image/jpeg',
    gif: 'image/gif',
    webp: 'image/webp',
    avif: 'image/avif',
    bmp: 'image/bmp',
    ico: 'image/x-icon',
    svg: 'image/svg+xml',
  };

  type Shown =
    | { kind: 'loading' }
    | { kind: 'failed'; code: string | null }
    | { kind: 'text'; text: string; encoding: string }
    | { kind: 'markdown'; text: string }
    | { kind: 'hex'; text: string }
    | { kind: 'viewer'; viewer: ViewerKind; source: EntrySource };

  let name = $derived(entry.path.slice(entry.path.lastIndexOf('/') + 1));
  let ext = $derived(extensionOf(name));
  let kind = $derived(viewerOf(name, { kind: 'text' as FileKind, size: entry.size }));
  let shown = $state.raw<Shown>({ kind: 'loading' });
  let module = $state.raw<ViewerModule | null>(null);

  setMarkdownImages({ resolve: async () => null });

  $effect(() => {
    const index = entry.index;
    const path = target.path;
    void stat.version.tag;
    let alive = true;
    let url: string | null = null;
    if (!entry.previewable) {
      shown = { kind: 'failed', code: entry.encrypted ? 'encrypted' : 'unsupported' };
      return;
    }
    if (entry.size > ENTRY_MAX) {
      shown = { kind: 'failed', code: 'tooLarge' };
      return;
    }
    if (kind && ON_DISK.has(kind)) {
      shown = { kind: 'failed', code: 'onDisk' };
      return;
    }
    shown = { kind: 'loading' };
    void workspace
      .previewArchiveEntry(root.id, path, index)
      .then(async (r) => {
        if (!alive) return;
        if (r.status !== 'ok') {
          shown = { kind: 'failed', code: r.error.code ?? null };
          return;
        }
        const got = unframeEntry(r.data);
        if (!got) {
          shown = { kind: 'failed', code: null };
          return;
        }
        const { header, body } = got;
        const view: ViewerKind | null = header.view === 'image' && !kind ? 'image' : kind;
        if (view && OWN.has(view)) {
          const type = header.mime || IMAGE[ext] || MEDIA[ext] || 'application/octet-stream';
          const blob =
            view === 'image' || view === 'svg' ? pictureBlob(type, body) : new Blob([body], { type });
          if (!blob) {
            shown = { kind: 'failed', code: 'unsupported' };
            return;
          }
          url = URL.createObjectURL(blob);
          const loaded = await VIEWERS[view]();
          if (!alive) return;
          module = loaded;
          shown = { kind: 'viewer', viewer: view, source: { bytes: body, url } };
          return;
        }
        if (header.view === 'text' && header.encoding) {
          let text: string;
          try {
            text = new TextDecoder(header.encoding).decode(body);
          } catch {
            text = new TextDecoder().decode(body);
          }
          shown =
            view === 'markdown' && text.length <= MARKDOWN_MAX
              ? { kind: 'markdown', text }
              : { kind: 'text', text, encoding: header.encoding };
          return;
        }
        shown = { kind: 'hex', text: hexDump(body.subarray(0, HEX_MAX)) };
      })
      .catch(() => {
        if (alive) shown = { kind: 'failed', code: null };
      });
    return () => {
      alive = false;
      if (url) URL.revokeObjectURL(url);
    };
  });

  /** The kind of file an entry is, as its viewer says it (for the facts of what cannot be shown). */
  const KINDS: Partial<Record<ViewerKind, FileKind>> = {
    image: 'image',
    svg: 'image',
    picture: 'image',
    video: 'video',
    audio: 'audio',
    pdf: 'pdf',
    markdown: 'markdown',
    json: 'code',
    table: 'table',
    data: 'table',
    document: 'document',
    office: 'document',
    epub: 'document',
    notebook: 'notebook',
    font: 'font',
    model: 'model3d',
    cad: 'model3d',
    archive: 'archive',
  };
  let fileKind = $derived<FileKind>(kind === null ? 'code' : (KINDS[kind] ?? 'binary'));

  /** The entry as the viewers take a file: its address, and its own size and version. */
  let address = $derived({ ...target, path: `${target.path}|${entry.index}` });
  let entryStat = $derived<FsStat>({
    name,
    isDir: false,
    size: entry.size,
    mtimeMs: entry.mtimeMs ?? stat.mtimeMs,
    kind: fileKind,
    mime: '',
    link: null,
    readOnly: true,
    version: {
      size: entry.size,
      mtimeMs: entry.mtimeMs ?? stat.mtimeMs,
      tag: `${stat.version.tag}#${entry.index}`,
      sha256: null,
    },
  } as FsStat);

  let failure = $derived.by(() => {
    if (shown.kind !== 'failed') return '';
    if (shown.code === 'onDisk') return t('preview.archive.needsFile');
    if (shown.code === 'tooLarge') return t('preview.archive.tooLarge', { size: formatBytes(entry.size) });
    if (shown.code === 'unsupported') return t('preview.archive.notShown');
    return t(problemKey(shown.code), { size: formatBytes(entry.size) });
  });
</script>

<div
  class="relative flex h-full min-h-0 flex-col"
  data-archive-entry-view={shown.kind === 'viewer' ? shown.viewer : shown.kind}
>
  {#if shown.kind === 'loading'}
    <LoadingState scale="page" />
  {:else if shown.kind === 'failed'}
    <CannotShow
      root={null}
      path={entry.path}
      {name}
      stat={{ kind: fileKind, size: entry.size }}
      text={failure}
      failed={shown.code !== 'onDisk' &&
        shown.code !== 'tooLarge' &&
        shown.code !== 'unsupported' &&
        shown.code !== 'encrypted'}
      action={shown.code === 'onDisk' || shown.code === 'tooLarge'
        ? { label: t('preview.archive.extractEntry'), onclick: onextract }
        : shown.code === 'encrypted' && onunlock
          ? { label: t('files.password.enter'), onclick: onunlock }
          : null}
    />
  {:else if shown.kind === 'text'}
    {#key entry.index}
      <ReadOnlyCode text={shown.text} {name} encoding={shown.encoding} />
    {/key}
  {:else if shown.kind === 'markdown'}
    <div class="min-h-0 flex-1 overflow-auto focus-inset">
      <article class="mx-auto max-w-doc px-8 py-6 text-base leading-relaxed">
        <Markdown blocks={parseMarkdown(shown.text)} />
      </article>
    </div>
  {:else if shown.kind === 'hex'}
    <pre
      class="min-h-0 flex-1 overflow-auto px-4 py-3 font-mono text-code text-fg select-text">{shown.text}</pre>
  {:else if module}
    {@const Viewer = module.default}
    {#key `${entry.index}:${stat.version.tag}`}
      <Viewer
        {root}
        target={address}
        stat={entryStat}
        viewer={shown.viewer}
        {visible}
        entry={shown.source}
        {onheader}
      />
    {/key}
  {/if}
</div>
