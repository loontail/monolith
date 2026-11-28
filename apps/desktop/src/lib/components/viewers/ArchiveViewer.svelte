<script lang="ts">
  // Archives: the zip family, tar, tar.gz, tar.xz, tar.zst, and single
  // gz, xz and zst files. Listed only, as a tree in a 220 px column (rows of 28, the keys of the
  // Files tree); the bar filters it by name. An entry is unpacked into the core's memory under a cap
  // and shown as text, a picture or bytes; nothing is written, so a path that climbs out of its
  // folder has nowhere to go and is marked. Entries, the unpacked size and the format go to the file
  // popover. A new version on disk is listed again with the same folders open.
  import { untrack } from 'svelte';
  import { formatBytes } from '$lib/chat/composer';
  import CodeFence from '$lib/components/markdown/CodeFence.svelte';
  import { EmptyState, Input, LoadingState, TreeRow } from '$lib/components/ui';
  import { Link2, Lock, Search } from '$lib/components/ui/icons';
  import type { ArchiveEntry, ArchiveListing } from '$lib/ipc/bindings';
  import { i18n } from '$lib/i18n/index.svelte';
  import { workspace } from '$lib/workspace';
  import { extensionOf } from '$lib/workspace/preview';
  import {
    archiveRows,
    archiveTree,
    hexDump,
    noteKey,
    pictureBlob,
    problemKey,
    unframeEntry,
    type ArchiveRow,
    type EntryHeader,
  } from '$lib/workspace/previewData';
  import PaneEdge, { paneWidth } from '../shell/PaneEdge.svelte';
  import PreviewProblem from './PreviewProblem.svelte';
  import type { ViewerProps } from './types';
  import ViewerBar from './ViewerBar.svelte';
  import ViewerNote from './ViewerNote.svelte';

  let props: ViewerProps = $props();
  let { root, target, stat, onfacts } = $derived(props);
  const t = i18n.t;
  /** The row the side stands in, and what it leaves the view at least. */
  let across = $state(0);
  const VIEW = 320;
  let most = $derived(across > 0 ? across - VIEW : Infinity);
  const ROW = 28;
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
  let open = $state.raw<ReadonlySet<string>>(new Set());
  let picked = $state<ArchiveEntry | null>(null);
  let focus = $state(0);
  let shown = $state.raw<Shown | null>(null);
  let scrollTop = $state(0);
  let height = $state(400);
  let list = $state<HTMLElement | undefined>();
  /** The tree has the keyboard's focus: its row of the keys shows. */
  let keyed = $state(false);
  let run = 0;

  $effect(() => {
    const id = root.id;
    const path = target.path;
    void stat.version.tag;
    let alive = true;
    void workspace
      .previewArchive(id, path)
      .then((r) => {
        if (!alive) return;
        if (r.status !== 'ok') {
          problem = r.error.code ?? 'other';
          return;
        }
        problem = null;
        listing = r.data as ArchiveListing;
        // What was picked is shown again from the new version, where it is still there (the same
        // place in the listing first: a path may be there twice).
        const again = untrack(() => {
          const was = picked;
          const entries = listing?.entries ?? [];
          if (!was) return null;
          return (
            entries.find((e) => e.index === was.index && e.path === was.path) ??
            entries.find((e) => e.path === was.path)
          );
        });
        if (again) void pick(again);
        else untrack(() => clearPick());
      })
      .catch(() => {
        if (alive) problem = 'other';
      });
    return () => {
      alive = false;
    };
  });

  $effect(() => () => {
    run += 1;
    drop();
  });

  let tree = $derived(archiveTree(listing?.entries ?? []));
  let rows = $derived(archiveRows(tree, open, filter));
  let from = $derived(Math.max(0, Math.floor(scrollTop / ROW) - 8));
  let to = $derived(Math.min(rows.length, Math.ceil((scrollTop + height) / ROW) + 8));
  let visible = $derived(rows.slice(from, to));
  /** The column shows entries: it is a tree, and has the keys. */
  let entries = $derived(!!listing && rows.length > 0);
  /** A row's element id: its node's id, which is unique where paths are not. */
  const domId = (row: ArchiveRow) => `archive-${encodeURIComponent(row.node.id)}`;

  $effect(() => {
    if (!listing) return onfacts?.([]);
    const unpacked = Number(listing.unpacked);
    onfacts?.([
      { key: 'viewer.fact.entries', value: listing.total.toLocaleString() },
      ...(unpacked > 0 ? [{ key: 'viewer.fact.unpacked' as const, value: formatBytes(unpacked) }] : []),
      { key: 'viewer.fact.format', value: String(listing.format).toUpperCase() },
    ]);
  });

  function drop(): void {
    if (shown?.kind === 'image') URL.revokeObjectURL(shown.url);
  }

  function clearPick(): void {
    drop();
    picked = null;
    shown = null;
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

  /** A folder opens or closes; a file is shown. */
  function press(row: ArchiveRow, at: number): void {
    focus = at;
    if (row.node.entry) void pick(row.node.entry);
    else if (!filter.trim()) toggle(row.node.path, !row.open);
  }

  function toggle(path: string, on: boolean): void {
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- a new set replaces the old one
    const next = new Set(open);
    if (on) next.add(path);
    else next.delete(path);
    open = next;
  }

  /** The tree's keys (Files' tree): up, down, Home, End, Left, Right, Enter. */
  function keys(event: KeyboardEvent): void {
    const row = rows[focus];
    let next = focus;
    switch (event.key) {
      case 'ArrowDown':
        next = Math.min(rows.length - 1, focus + 1);
        break;
      case 'ArrowUp':
        next = Math.max(0, focus - 1);
        break;
      case 'Home':
        next = 0;
        break;
      case 'End':
        next = rows.length - 1;
        break;
      case 'ArrowRight':
        if (row && !row.node.entry && !row.open && !filter.trim()) toggle(row.node.path, true);
        else if (row?.open) next = focus + 1;
        break;
      case 'ArrowLeft':
        if (row && !row.node.entry && row.open && !filter.trim()) toggle(row.node.path, false);
        else if (row && row.depth > 0)
          next = rows.slice(0, focus).findLastIndex((r) => r.depth === row.depth - 1);
        break;
      case 'Enter':
      case ' ':
        if (row) press(row, focus);
        break;
      default:
        return;
    }
    event.preventDefault();
    focus = Math.max(0, next);
    if (list) {
      const top = focus * ROW;
      if (top < list.scrollTop) list.scrollTop = top;
      else if (top + ROW > list.scrollTop + height) list.scrollTop = top + ROW - height;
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

  let notes = $derived([
    { id: 'listed', text: t('preview.archive.neverExtracted') },
    ...(listing?.notes ?? []).map((n) => ({ id: n.code, text: t(noteKey(n), { count: n.count }) })),
  ]);
</script>

{#if problem}
  <PreviewProblem {...props} code={problem} />
{:else}
  <div class="flex h-full min-h-0 flex-col" data-archive-viewer={listing ? 'ok' : 'loading'}>
    <div class="relative flex min-h-0 flex-1" bind:clientWidth={across}>
      <!-- A tree, with the keys, while it shows entries; while it says why it has none it is neither
           (a tree holds its items only). -->
      <!-- svelte-ignore a11y_no_noninteractive_tabindex (the tab stop comes and goes with the tree) -->
      <div
        bind:this={list}
        bind:clientHeight={height}
        class="shrink-0 overflow-auto surface-side border-r border-line px-1.5 focus-inset"
        style:width="{paneWidth('previewSide', most)}px"
        onscroll={(e) => (scrollTop = e.currentTarget.scrollTop)}
        onkeydown={keys}
        onfocusin={(e) => (keyed = e.target === list)}
        onfocusout={() => (keyed = false)}
        tabindex={entries ? 0 : undefined}
        role={entries ? 'tree' : undefined}
        aria-label={entries ? target.path : undefined}
        aria-activedescendant={rows[focus] ? domId(rows[focus]) : undefined}
        data-row-ring
        data-archive-tree
      >
        {#if !listing}
          <LoadingState scale="row" />
        {:else if rows.length === 0}
          <EmptyState scale="row" text={t('preview.archive.noMatch')} />
        {:else}
          <div class="relative" style:height="{rows.length * ROW + 72}px">
            {#each visible as row, k (row.node.id)}
              {@const entry = row.node.entry}
              {@const at = from + k}
              <TreeRow
                id={domId(row)}
                class="absolute inset-x-0"
                style="top: {at * ROW}px; padding-left: {8 + 15 * row.depth}px"
                depth={row.depth}
                kind={entry ? 'file' : 'folder'}
                open={row.open}
                name={row.node.name}
                status={entry?.unsafePath ? '!' : null}
                icon={entry?.encrypted
                  ? Lock
                  : entry && entry.link !== null && entry.link !== undefined
                    ? Link2
                    : undefined}
                selected={entry !== null && picked?.index === entry.index}
                focused={keyed && at === focus}
                onclick={() => press(row, at)}
                data-archive-entry={row.node.path}
              />
            {/each}
          </div>
        {/if}
      </div>
      <PaneEdge id="previewSide" label={t('viewer.sideWidth')} max={most} />
      <div class="flex min-w-0 flex-1 flex-col">
        {#if !picked || !shown}
          <EmptyState scale="page" text={t('preview.archive.pick')} />
        {:else}
          {@const note = mark(picked)}
          <div class="flex h-8 shrink-0 items-center gap-2 border-b border-line px-4 text-label text-muted">
            <span class="min-w-0 flex-1 truncate">{picked.path}</span>
            {#if note}<span class={picked.unsafePath ? 'shrink-0 text-attention' : 'shrink-0'}>
                {note}
              </span>{/if}
            {#if shown.kind === 'text' || shown.kind === 'hex' || shown.kind === 'image'}
              {#if shown.header.encoding}<span class="shrink-0">{shown.header.encoding}</span>{/if}
              <span class="shrink-0 tabular-nums">
                {t('preview.archive.size', { size: formatBytes(Number(shown.header.size)) })}
              </span>
            {/if}
          </div>
          <div class="min-h-0 flex-1 overflow-auto pb-[72px]" data-archive-entry-view={shown.kind}>
            {#if shown.kind === 'loading'}
              <LoadingState scale="page" />
            {:else if shown.kind === 'failed'}
              <EmptyState
                scale="page"
                text={shown.code === 'unsupported'
                  ? t('preview.archive.notShown')
                  : t(problemKey(shown.code), { size: formatBytes(Number(picked.size)) })}
              />
            {:else if shown.kind === 'image'}
              <div class="grid min-h-full place-items-center p-4">
                <img src={shown.url} alt={picked.path} class="preview-checker max-w-full" />
              </div>
            {:else if shown.kind === 'text' && shown.text.length <= COLOR_MAX}
              <div class="p-3"><CodeFence lang={extensionOf(picked.path) || null} text={shown.text} /></div>
            {:else}
              <pre class="px-4 py-3 font-mono text-code text-fg select-text">{shown.text}</pre>
            {/if}
          </div>
          {#if shown.kind !== 'loading' && shown.kind !== 'failed' && shown.header.truncated}
            <ViewerNote notes={[{ id: 'entryCut', text: t('preview.archive.cut') }]} />
          {/if}
        {/if}
      </div>
      {#if listing}
        <ViewerBar label={t('viewer.bar.archive')}>
          <Input
            size="xs"
            class="w-56"
            bind:value={filter}
            placeholder={t('preview.archive.filter')}
            aria-label={t('preview.archive.filter')}
            data-archive-filter
          >
            {#snippet leading()}<Search size={14} class="text-faint" />{/snippet}
          </Input>
        </ViewerBar>
      {/if}
    </div>
    <ViewerNote {notes} />
  </div>
{/if}
