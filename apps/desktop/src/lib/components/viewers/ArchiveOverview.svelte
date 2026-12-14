<script lang="ts">
  // An archive with nothing picked in its tree: what it is (its format, its newest entry), its
  // figures (files, folders, packed and unpacked), what to look at first (paths that lead out of
  // the folder, entries that unpack to far more than they take up, entries with a password, links)
  // and the README it carries, rendered; a new version's README stays until the next one is read.
  import { untrack } from 'svelte';
  import { CutText, Latest, scrollStop } from '@monolith/design-system';
  import { formatBytes } from '$lib/chat/composer';
  import { formatDateTime } from '$lib/chat/format';
  import Markdown from '$lib/components/markdown/Markdown.svelte';
  import { setMarkdownImages } from '$lib/components/markdown/images';
  import { FileTypeIcon, Link2, Lock, TriangleAlert } from '@monolith/design-system/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { ArchiveEntry, ArchiveListing, RootInfo } from '$lib/ipc/bindings';
  import { parseMarkdown, type Block } from '$lib/markdown';
  import { workspace } from '$lib/workspace';
  import { archiveCounts, formatLabel, lookFirst, newest, readmeOf } from '$lib/workspace/archives';
  import { unframeEntry } from '$lib/workspace/previewData';

  interface Props {
    root: RootInfo;
    /** The archive's path and name, and its size on disk. */
    path: string;
    name: string;
    size: number;
    tag: string;
    listing: ArchiveListing;
  }

  let { root, path, name, size, tag, listing }: Props = $props();
  const t = i18n.t;

  /** A README above this is not rendered here. */
  const README_MAX = 256 * 1024;

  let counts = $derived(archiveCounts(listing.entries));
  let warnings = $derived(lookFirst(listing.entries));
  let latest = $derived(newest(listing.entries));
  let readme = $derived(readmeOf(listing.entries));
  let kind = $derived(t('preview.archive.kind', { format: formatLabel(listing.format) }));
  /** The README as it shows: a new version's stays as it was until the next one is read. */
  const shownReadme = new Latest<{ path: string; blocks: Block[] }>();

  setMarkdownImages({ resolve: async () => null });

  async function readReadme(entry: ArchiveEntry): Promise<{ path: string; blocks: Block[] }> {
    const r = await workspace.previewArchiveEntry(root.id, path, entry.index);
    const got = r.status === 'ok' ? unframeEntry(r.data) : null;
    if (!got || got.header.view !== 'text') throw new Error('no text');
    let text: string;
    try {
      text = new TextDecoder(got.header.encoding ?? 'utf-8').decode(got.body);
    } catch {
      text = new TextDecoder().decode(got.body);
    }
    const blocks = /\.(md|markdown)$/iu.test(entry.path)
      ? parseMarkdown(text)
      : parseMarkdown(`\`\`\`\n${text}\n\`\`\``);
    return { path: entry.path, blocks };
  }

  $effect(() => {
    const entry = readme;
    const version = tag;
    untrack(() => {
      if (!entry || entry.size > README_MAX) shownReadme.clear();
      else void shownReadme.load(`${version}:${entry.index}:${entry.path}`, () => readReadme(entry));
    });
  });

  let figures = $derived([
    { value: counts.files.toLocaleString(), label: t('preview.archive.count.files') },
    { value: counts.folders.toLocaleString(), label: t('preview.archive.count.folders') },
    { value: formatBytes(size), label: t('preview.archive.count.packed') },
    { value: formatBytes(Number(listing.unpacked)), label: t('preview.archive.count.unpacked') },
  ]);
</script>

<div class="min-h-0 flex-1 overflow-auto focus-inset" {@attach scrollStop} data-archive-overview>
  <div class="mx-auto grid max-w-overview gap-5 px-8 py-8">
    <div class="flex items-center gap-3">
      <FileTypeIcon {name} class="size-6" />
      <div class="grid min-w-0">
        <CutText text={name} tip class="text-title font-semibold" />
        <span class="text-label text-muted">
          {latest === null ? kind : t('preview.archive.newest', { kind, date: formatDateTime(latest) })}
        </span>
      </div>
    </div>
    <div class="grid grid-cols-4 overflow-hidden rounded-lg border border-line" data-archive-figures>
      {#each figures as f, i (f.label)}
        <div class="grid gap-0.5 px-4 py-3 {i > 0 ? 'border-l border-line' : ''}">
          <span class="font-semibold tabular-nums">{f.value}</span>
          <span class="text-label text-muted">{f.label}</span>
        </div>
      {/each}
    </div>
    {#if warnings.length > 0}
      <div class="grid gap-2">
        <span class="font-semibold">{t('preview.archive.lookFirst')}</span>
        <div class="overflow-hidden rounded-lg border border-line" data-archive-warnings>
          {#each warnings as w, i (`${w.kind}:${w.path}`)}
            <div class="flex items-start gap-3 px-4 py-2.5 {i > 0 ? 'border-t border-line' : ''}">
              {#if w.kind === 'encrypted'}
                <Lock size={16} class="mt-0.5 shrink-0 text-muted" />
              {:else if w.kind === 'link'}
                <Link2 size={16} class="mt-0.5 shrink-0 text-muted" />
              {:else}
                <TriangleAlert
                  size={16}
                  class="mt-0.5 shrink-0 {w.kind === 'unsafe' ? 'text-error' : 'text-attention'}"
                />
              {/if}
              <div class="grid min-w-0">
                <CutText text={w.path} at="start" tip />
                <span class="text-label text-muted">
                  {#if w.kind === 'unsafe'}
                    {t('preview.archive.warn.unsafe')}
                  {:else if w.kind === 'large'}
                    {t('preview.archive.warn.large', {
                      size: formatBytes(w.size),
                      packed: formatBytes(w.packed),
                    })}
                  {:else if w.kind === 'encrypted'}
                    {listing.format === 'sevenZ' || listing.format === 'zip'
                      ? t('preview.archive.warn.locked')
                      : t('preview.archive.warn.encrypted')}
                  {:else}
                    {t('preview.archive.warn.link', { target: w.target })}
                  {/if}
                </span>
              </div>
            </div>
          {/each}
        </div>
      </div>
    {/if}
    {#if shownReadme.value}
      {@const shown = shownReadme.value}
      <div class="overflow-hidden rounded-lg border border-line" data-archive-readme>
        <div class="flex items-center gap-icon border-b border-line px-4 py-2 text-label text-muted">
          <FileTypeIcon name={shown.path} />
          <CutText text={shown.path} at="start" tip />
        </div>
        <article class="px-4 py-3 text-base leading-relaxed">
          <Markdown blocks={shown.blocks} />
        </article>
      </div>
    {/if}
  </div>
</div>
