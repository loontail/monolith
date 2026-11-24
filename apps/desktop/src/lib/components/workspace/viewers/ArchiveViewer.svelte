<script lang="ts">
  // Archives (W5-05; ide-program §2.9): the zip family, tar, tar.gz, tar.xz, tar.zst, and single
  // gz, xz and zst files. Listed only: an entry is unpacked into the core's memory under a cap
  // and shown as text, a picture or bytes; nothing is written, so a path that climbs out of its
  // folder has nowhere to go and is marked.
  import FileIcon from '@lucide/svelte/icons/file';
  import Link2 from '@lucide/svelte/icons/link-2';
  import Lock from '@lucide/svelte/icons/lock';
  import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
  import { onMount } from 'svelte';
  import { formatBytes } from '$lib/chat/composer';
  import CodeFence from '$lib/components/markdown/CodeFence.svelte';
  import type { ArchiveEntry, ArchiveListing } from '$lib/ipc/bindings';
  import { i18n } from '$lib/i18n/index.svelte';
  import { cn } from '$lib/utils';
  import { workspace } from '$lib/workspace';
  import { extensionOf } from '$lib/workspace/preview';
  import {
    archiveRows,
    hexDump,
    pictureBlob,
    problemKey,
    unframeEntry,
    type EntryHeader,
  } from '$lib/workspace/previewData';
  import PreviewNotes from './PreviewNotes.svelte';
  import PreviewProblem from './PreviewProblem.svelte';
  import type { ViewerProps } from './types';

  let props: ViewerProps = $props();
  let { root, target, stat } = $derived(props);
  const t = i18n.t;
  const ROW = 24;
  /** Above this a text entry is plain (no colours). */
  const COLOR_MAX = 200_000;

  type Shown =
    | { kind: 'loading' }
    | { kind: 'failed'; code: string | null }
    | { kind: 'text'; text: string; header: EntryHeader }
    | { kind: 'image'; url: string; header: EntryHeader }
    | { kind: 'hex'; text: string; header: EntryHeader };

  let listing = $state.raw<ArchiveListing | null>(null);
  let problem = $state<string | null>(null);
  let filter = $state('');
  let picked = $state<ArchiveEntry | null>(null);
  let shown = $state.raw<Shown | null>(null);
  let scrollTop = $state(0);
  let height = $state(400);
  let run = 0;

  onMount(() => {
    void workspace
      .previewArchive(root.id, target.path)
      .then((r) => {
        if (r.status === 'ok') listing = r.data as ArchiveListing;
        else problem = r.error.code ?? 'other';
      })
      .catch(() => (problem = 'other'));
    return () => {
      run += 1;
      drop();
    };
  });

  let rows = $derived(archiveRows(listing?.entries ?? [], filter));
  let from = $derived(Math.max(0, Math.floor(scrollTop / ROW) - 8));
  let to = $derived(Math.min(rows.length, Math.ceil((scrollTop + height) / ROW) + 8));
  let visible = $derived(rows.slice(from, to));

  function drop(): void {
    if (shown?.kind === 'image') URL.revokeObjectURL(shown.url);
  }

  async function pick(entry: ArchiveEntry): Promise<void> {
    picked = entry;
    drop();
    run += 1;
    const mine = run;
    if (!entry.previewable) {
      shown = { kind: 'failed', code: entry.encrypted ? 'encrypted' : 'unsupported' };
      return;
    }
    shown = { kind: 'loading' };
    try {
      const r = await workspace.previewArchiveEntry(root.id, target.path, entry.index);
      if (mine !== run) return;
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
      if (header.view === 'text') shown = { kind: 'text', text: new TextDecoder().decode(body), header };
      else if (header.view === 'image') {
        const blob = pictureBlob(header.mime, body);
        shown = blob
          ? { kind: 'image', url: URL.createObjectURL(blob), header }
          : { kind: 'failed', code: 'unsupported' };
      } else shown = { kind: 'hex', text: hexDump(body), header };
    } catch {
      if (mine === run) shown = { kind: 'failed', code: null };
    }
  }

  function mark(entry: ArchiveEntry): string | null {
    if (entry.unsafePath) return t('preview.archive.unsafe');
    if (entry.encrypted) return t('preview.archive.encrypted');
    if (entry.link !== null && entry.link !== undefined)
      return entry.link
        ? t('preview.archive.link', { target: entry.link })
        : t('preview.archive.linkUnknown');
    return null;
  }
</script>

{#if problem}
  <PreviewProblem {...props} code={problem} />
{:else}
  <div class="flex h-full min-h-0 flex-col" data-archive-viewer={listing ? 'ok' : 'loading'}>
    <div class="flex min-h-0 flex-1">
      <div class="flex w-[46%] max-w-[640px] min-w-56 flex-col border-r border-border">
        <input
          type="search"
          class="m-2 h-7 shrink-0 rounded-md border border-border bg-transparent px-2 text-[12.5px] text-foreground outline-none placeholder:text-faint focus:border-ring"
          placeholder={t('preview.archive.filter')}
          aria-label={t('preview.archive.filter')}
          bind:value={filter}
        />
        {#if !listing}
          <p class="px-4 py-2 text-[13px] text-faint">{t('layout.viewer.loading')}</p>
        {:else if rows.length === 0}
          <p class="px-4 py-2 text-[13px] text-faint" role="status">{t('preview.archive.noMatch')}</p>
        {:else}
          <div
            class="min-h-0 flex-1 overflow-auto"
            bind:clientHeight={height}
            onscroll={(e) => (scrollTop = e.currentTarget.scrollTop)}
            role="listbox"
            aria-label={target.path}
          >
            <div class="relative" style:height="{rows.length * ROW}px">
              {#each visible as item, k (item.entry.index)}
                {@const entry = item.entry}
                {@const note = mark(entry)}
                <button
                  type="button"
                  role="option"
                  aria-selected={picked?.index === entry.index}
                  class={cn(
                    'absolute right-0 left-0 flex items-center gap-1.5 px-3 text-left text-[12.5px] hover:bg-hover',
                    picked?.index === entry.index && 'bg-hover',
                  )}
                  style:top="{(from + k) * ROW}px"
                  style:height="{ROW}px"
                  title={note ? `${entry.path} · ${note}` : entry.path}
                  data-archive-entry={entry.path}
                  onclick={() => void pick(entry)}
                >
                  {#if entry.unsafePath}
                    <TriangleAlert class="size-3.5 shrink-0 text-state-attention" />
                  {:else if entry.encrypted}
                    <Lock class="size-3.5 shrink-0 text-faint" />
                  {:else if entry.link !== null && entry.link !== undefined}
                    <Link2 class="size-3.5 shrink-0 text-faint" />
                  {:else}
                    <FileIcon class="size-3.5 shrink-0 text-faint" />
                  {/if}
                  <span class="min-w-0 flex-1 truncate">
                    <span class="text-faint">{item.folder}</span><span class="text-body">{item.name}</span>
                  </span>
                  {#if Number(entry.size) > 0}
                    <span class="shrink-0 text-[11.5px] text-faint tabular-nums">
                      {formatBytes(Number(entry.size))}
                    </span>
                  {/if}
                </button>
              {/each}
            </div>
          </div>
        {/if}
      </div>
      <div class="flex min-w-0 flex-1 flex-col">
        {#if !picked || !shown}
          <p class="grid flex-1 place-items-center p-6 text-[13px] text-faint">{t('preview.archive.pick')}</p>
        {:else}
          <div
            class="flex h-8 shrink-0 items-center gap-2 border-b border-border px-3 text-[12px] text-faint"
          >
            <span class="min-w-0 flex-1 truncate text-muted-foreground">{picked.path}</span>
            {#if picked.unsafePath}
              <span class="truncate text-state-attention">{t('preview.archive.unsafe')}</span>
            {/if}
            {#if shown.kind === 'text' || shown.kind === 'hex' || shown.kind === 'image'}
              {#if shown.header.truncated}
                <span class="shrink-0 text-state-attention">{t('preview.archive.cut')}</span>
              {/if}
              {#if shown.header.encoding}<span class="shrink-0">{shown.header.encoding}</span>{/if}
              <span class="shrink-0 tabular-nums">
                {t('preview.archive.size', { size: formatBytes(Number(shown.header.size)) })}
              </span>
            {/if}
          </div>
          <div class="min-h-0 flex-1 overflow-auto" data-archive-entry-view={shown.kind}>
            {#if shown.kind === 'loading'}
              <p class="p-4 text-[13px] text-faint">{t('layout.viewer.loading')}</p>
            {:else if shown.kind === 'failed'}
              <p class="p-4 text-[13px] text-muted-foreground" role="status">
                {shown.code === 'unsupported'
                  ? t('preview.archive.notShown')
                  : t(problemKey(shown.code), { size: formatBytes(Number(picked.size)) })}
              </p>
            {:else if shown.kind === 'image'}
              <div class="grid min-h-full place-items-center p-4">
                <img src={shown.url} alt={picked.path} class="preview-checker max-w-full" />
              </div>
            {:else if shown.kind === 'text' && shown.text.length <= COLOR_MAX}
              <div class="p-3"><CodeFence lang={extensionOf(picked.path) || null} text={shown.text} /></div>
            {:else}
              <pre
                class="px-4 py-3 font-mono text-[12.5px] leading-[1.6] text-body select-text">{shown.text}</pre>
            {/if}
          </div>
        {/if}
      </div>
    </div>
    <footer
      class="flex h-7 shrink-0 items-center gap-1.5 overflow-hidden border-t border-border px-3 text-[11.5px] whitespace-nowrap text-faint tabular-nums"
    >
      {#if listing}
        <span>
          {t(listing.total === 1 ? 'preview.archive.entry' : 'preview.archive.entries', {
            count: listing.total.toLocaleString(),
          })}
        </span>
        {#if Number(listing.unpacked) > 0}
          <span aria-hidden="true">·</span>
          <span>{t('preview.archive.unpacked', { size: formatBytes(Number(listing.unpacked)) })}</span>
        {/if}
        <span aria-hidden="true">·</span>
        <span>{t('preview.archive.neverExtracted')}</span>
        <PreviewNotes notes={listing.notes} />
      {/if}
      <span class="flex-1"></span>
      <span>{formatBytes(stat.size)}</span>
    </footer>
  </div>
{/if}
