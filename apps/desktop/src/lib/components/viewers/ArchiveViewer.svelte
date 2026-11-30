<script lang="ts">
  // Archives: the zip family, tar, tar.gz, tar.xz, tar.zst, 7z, and single gz, xz and zst files. On the
  // left the archive's tree as the Files panel draws it (rows of 28, the icons of each type, a
  // filter on top, the keys of the Files tree), each entry's marks at its end: a lock (a password),
  // a link's target, "!" for a path that leads out of the folder. On the right the picked entry in
  // the app's own viewer for its type (ArchiveEntryView), with its path, sizes and date above it;
  // with nothing picked, the archive's figures, what to look at first and its README.
  //
  // The header says the format, the files and the sizes, Read-only for an archive that takes no
  // files, and Extract all (into a new folder beside the archive) with Extract to… in its menu, and
  // for a zip or a 7z Set, Change or Remove password (the archive written again, in Monolith's own
  // dialogs: a new password typed twice, a removal confirmed). Entries dragged onto a folder of the
  // Files panel are extracted there; files dragged from the Files panel onto a folder of this tree
  // are added to the archive (zip and tar; a compressed tar is written again whole). Nothing is
  // extracted or written except by the user's own gesture. A new version on disk is listed again
  // with the same folders open. An encrypted 7z or zip asks for its password in Monolith's own dialog
  // (a 7z's header when the archive opens, entries when one is opened); the core keeps it in memory
  // while the tab is open, and the tree shows its entries then.
  import { type Snippet, untrack } from 'svelte';
  import { formatBytes } from '$lib/chat/composer';
  import { formatDateTime } from '$lib/chat/format';
  import { visibleText } from '$lib/cards/visibleText';
  import {
    Button,
    ConfirmDialog,
    CopyButton,
    EmptyState,
    IconButton,
    LoadingState,
    Menu,
    SearchField,
    Tag,
    TreeRow,
  } from '$lib/components/ui';
  import { ChevronDown, ChevronRight, Download, FileTypeIcon, Link2, Lock } from '$lib/components/ui/icons';
  import type { ArchiveEntry, ArchiveListing, NewLock } from '$lib/ipc/bindings';
  import { i18n } from '$lib/i18n/index.svelte';
  import { workspace } from '$lib/workspace';
  import { archiveDrag } from '$lib/workspace/archiveDrag.svelte';
  import { archiveLocks } from '$lib/workspace/archiveLocks.svelte';
  import { archiveKey, archiveOps, shownAt } from '$lib/workspace/archiveOps.svelte';
  import { dragPick, formatLabel, writable } from '$lib/workspace/archives';
  import { filesPanel, trees } from '$lib/workspace/filesPanel.svelte';
  import { archiveRows, archiveTree, noteKey, type ArchiveRow } from '$lib/workspace/previewData';
  import ArchiveCard from '../files/ArchiveCard.svelte';
  import ArchiveQuestion from '../files/ArchiveQuestion.svelte';
  import NewPasswordDialog from '../files/NewPasswordDialog.svelte';
  import PaneEdge, { paneWidth } from '../shell/PaneEdge.svelte';
  import ArchiveEntryView from './ArchiveEntryView.svelte';
  import ArchiveOverview from './ArchiveOverview.svelte';
  import CannotShow from './CannotShow.svelte';
  import PreviewProblem from './PreviewProblem.svelte';
  import type { ViewerProps } from './types';
  import ViewerNote from './ViewerNote.svelte';

  let props: ViewerProps = $props();
  let { root, target, stat, visible, onfacts, onheader } = $derived(props);
  const t = i18n.t;
  /** The row the side stands in, and what it leaves the view at least. */
  let across = $state(0);
  const VIEW = 320;
  let most = $derived(across > 0 ? across - VIEW : Infinity);
  const ROW = 28;

  let listing = $state.raw<ArchiveListing | null>(null);
  let problem = $state<string | null>(null);
  /** Listed again once a password is given. */
  let unlocks = $state(0);
  /** The password was asked for as the archive opened. */
  let asked = false;
  let filter = $state('');
  let open = $state.raw<ReadonlySet<string>>(new Set());
  let picked = $state.raw<ArchiveEntry | null>(null);
  /** Rows picked with Ctrl (by their node's id), for a drag of several. */
  let chosen = $state.raw<ReadonlySet<string>>(new Set());
  let focus = $state(0);
  let scrollTop = $state(0);
  let height = $state(400);
  let list = $state<HTMLElement | undefined>();
  /** The tree has the keyboard's focus: its row of the keys shows. */
  let keyed = $state(false);

  let name = $derived(target.path.split('/').pop() || target.base);
  let key = $derived(archiveKey(root, target.path));
  let place = $derived({ kind: 'archive' as const, key });

  $effect(() => {
    const id = root.id;
    const path = target.path;
    void stat.version.tag;
    void unlocks;
    let alive = true;
    void workspace
      .previewArchive(id, path)
      .then((r) => {
        if (!alive) return;
        if (r.status !== 'ok') {
          problem = r.error.code ?? 'other';
          // Its header is encrypted: the password is asked for once as it opens.
          if (problem === 'encrypted' && !asked) {
            asked = true;
            void untrack(() => unlock());
          }
          return;
        }
        problem = null;
        listing = r.data as ArchiveListing;
        // What was picked is shown again from the new version, where it is still there (the same
        // place in the listing first: a path may be there twice).
        untrack(() => {
          const was = picked;
          const entries = listing?.entries ?? [];
          picked = was
            ? (entries.find((e) => e.index === was.index && e.path === was.path) ??
              entries.find((e) => e.path === was.path) ??
              null)
            : null;
        });
      })
      .catch(() => {
        if (alive) problem = 'other';
      });
    return () => {
      alive = false;
    };
  });

  let tree = $derived(archiveTree(listing?.entries ?? []));
  let rows = $derived(archiveRows(tree, open, filter));
  let from = $derived(Math.max(0, Math.floor(scrollTop / ROW) - 8));
  let to = $derived(Math.min(rows.length, Math.ceil((scrollTop + height) / ROW) + 8));
  let shownRows = $derived(rows.slice(from, to));
  /** The column shows entries: it is a tree, and has the keys. */
  let entries = $derived(!!listing && rows.length > 0);
  /** A row's element id: its node's id, which is unique where paths are not. */
  const domId = (row: ArchiveRow) => `archive-${encodeURIComponent(row.node.id)}`;
  let takes = $derived(listing ? writable(listing.write) : false);
  /** A zip or a 7z written here: its password can be set, changed or removed. */
  let lockable = $derived(
    !!listing && listing.write === 'inPlace' && (listing.format === 'zip' || listing.format === 'sevenZ'),
  );

  // A place to drop files on, while it takes them.
  $effect(() => {
    const k = key;
    const l = listing;
    if (!l) return;
    archiveDrag.zones.set(k, { root, path: target.path, name, write: l.write });
    return () => {
      archiveDrag.zones.delete(k);
    };
  });

  /** The folder files dragged here would go into ("" for the top). */
  let dropFolder = $derived.by(() => {
    const over = archiveDrag.current?.over;
    return over?.kind === 'archive' && over.key === key ? over.folder : null;
  });

  $effect(() => {
    if (!listing) return onfacts?.([]);
    const unpacked = Number(listing.unpacked);
    onfacts?.([
      { key: 'viewer.fact.entries', value: listing.total.toLocaleString() },
      ...(unpacked > 0 ? [{ key: 'viewer.fact.unpacked' as const, value: formatBytes(unpacked) }] : []),
      { key: 'viewer.fact.format', value: formatLabel(listing.format) },
    ]);
  });

  const filesWords = (n: number) =>
    n === 1 ? t('preview.archive.filesOne') : t('preview.archive.files', { n });
  const parentOf = (path: string) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');
  const join = (dir: string, n: string) => (dir ? `${dir}/${n}` : n);
  /** The archive's name without its archive extension: the folder Extract all makes. */
  let stem = $derived(
    name.replace(
      /\.(tar\.(gz|xz|zst|bz2)|tgz|txz|tzst|zip|tar|gz|xz|zst|jar|war|whl|nupkg|vsix|apk|crate)$/iu,
      '',
    ) || name,
  );
  let extracting = $derived(
    archiveOps.card?.kind === 'running' &&
      archiveOps.card.what === 'extract' &&
      shownAt(archiveOps.card, place),
  );

  /** The header's words: the format, the files and the sizes. */
  let summary = $derived.by(() => {
    const l = listing;
    if (!l) return '';
    const unpacked = Number(l.unpacked);
    const words = {
      format: formatLabel(l.format),
      files: filesWords(l.entries.filter((e) => !e.isDir).length),
      size: formatBytes(stat.size),
      unpacked: formatBytes(unpacked),
    };
    return t(unpacked > 0 ? 'preview.archive.summaryUnpacked' : 'preview.archive.summary', words);
  });

  // The header slot: the summary, Read-only where nothing is added, Extract all with its menu.
  $effect(() => {
    if (!listing) return;
    onheader?.(head);
    return () => onheader?.(null);
  });

  /** A control of the picked entry's viewer (a workbook's sheets), in the entry's own header row. */
  let entryPart = $state.raw<Snippet | null>(null);

  /** Asks for the archive's password; the core takes a right one and the archive is listed again. */
  async function unlock(): Promise<void> {
    if (await archiveLocks.request(root, target.path)) unlocks += 1;
  }

  /** Lists the Files panel's folder again and shows what came. */
  function showIn(base: string, folder: string, path: string | undefined): void {
    void trees.of(base).list(folder, true);
    if (path) filesPanel.showFolder(base, path);
  }

  async function extractAll(): Promise<void> {
    const parent = parentOf(target.path);
    const into = join(parent, stem);
    const done = await archiveOps.extract({
      archive: { root, path: target.path },
      entries: [],
      strip: '',
      to: root,
      into,
      fresh: true,
      place,
      target: stem,
    });
    const first = done?.top[0];
    if (first) showIn(root.path, parent, first.split('/').slice(0, into.split('/').length).join('/'));
  }

  async function extractTo(): Promise<void> {
    const r = await workspace.archivePickFolder(root.id).catch(() => null);
    if (!r || r.status !== 'ok' || !r.data) return;
    const where = r.data;
    const done = await archiveOps.extract({
      archive: { root, path: target.path },
      entries: [],
      strip: '',
      to: where.root,
      into: where.path,
      place,
      target: where.path || where.root.name,
    });
    if (done) showIn(where.root.path, where.path, where.path || undefined);
  }

  /** One entry beside the archive. */
  async function extractEntry(entry: ArchiveEntry): Promise<void> {
    const into = parentOf(target.path);
    const done = await archiveOps.extract({
      archive: { root, path: target.path },
      entries: [entry.index],
      strip: parentOf(entry.path),
      to: root,
      into,
      place,
      target: into || root.name,
    });
    if (done) showIn(root.path, into, done.top[0]);
  }

  // ---- The password ----

  /** Its dialog: a password set or changed, or a removal asked about. */
  let locking = $state<'set' | 'change' | null>(null);
  let removing = $state(false);

  async function setPassword(lock: NewLock): Promise<void> {
    const had = listing?.encrypted ?? false;
    locking = null;
    await archiveOps.password({
      archive: { root, path: target.path },
      password: lock.password,
      names: lock.names,
      had,
      target: name,
    });
  }

  async function removePassword(): Promise<void> {
    removing = false;
    await archiveOps.password({
      archive: { root, path: target.path },
      password: null,
      names: false,
      had: true,
      target: name,
    });
  }

  /** A folder opens or closes; a file is shown. Ctrl adds a row to (or takes it from) a drag. */
  function press(row: ArchiveRow, at: number, event?: MouseEvent): void {
    if (dragged) return;
    focus = at;
    if (event?.ctrlKey || event?.metaKey) {
      // eslint-disable-next-line svelte/prefer-svelte-reactivity -- a new set replaces the old one
      const next = new Set(chosen);
      if (next.has(row.node.id)) next.delete(row.node.id);
      else next.add(row.node.id);
      chosen = next;
      return;
    }
    chosen = new Set();
    const entry = row.node.entry;
    if (entry) {
      picked = entry;
      // An encrypted entry of a 7z or a zip: its password first.
      if (locked(entry)) void unlock();
    } else if (!filter.trim()) toggle(row.node.path, !row.open);
  }

  /** An entry that opens with the archive's password, none given yet. */
  const locked = (entry: ArchiveEntry): boolean =>
    entry.encrypted && !entry.previewable && (listing?.format === 'sevenZ' || listing?.format === 'zip');

  function toggle(path: string, on: boolean): void {
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- a new set replaces the old one
    const next = new Set(open);
    if (on) next.add(path);
    else next.delete(path);
    open = next;
  }

  /** The tree's keys (Files' tree): up, down, Home, End, Left, Right, Enter, Escape. */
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
      case 'Escape':
        if (!picked) return;
        picked = null;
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

  // ---- Dragging entries to the Files panel ----

  let pressed: { row: ArchiveRow; x: number; y: number; active: boolean } | null = null;
  /** A click right after a drag is not a click. */
  let dragged = false;

  function onpointerdown(event: PointerEvent, row: ArchiveRow): void {
    if (event.button !== 0 || !listing) return;
    dragged = false;
    pressed = { row, x: event.clientX, y: event.clientY, active: false };
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  }

  function onpointermove(event: PointerEvent): void {
    const p = pressed;
    if (!p || !listing) return;
    if (!p.active && Math.hypot(event.clientX - p.x, event.clientY - p.y) < 6) return;
    p.active = true;
    dragged = true;
    const nodes = chosen.has(p.row.node.id)
      ? rows.filter((r) => chosen.has(r.node.id)).map((r) => r.node)
      : [p.row.node];
    const pick = dragPick(nodes, listing.entries);
    archiveDrag.move(
      {
        kind: 'archive',
        key,
        root,
        path: target.path,
        entries: pick.entries,
        strip: pick.strip,
        names: pick.names,
      },
      event.clientX,
      event.clientY,
    );
  }

  function onpointerup(): void {
    const p = pressed;
    pressed = null;
    if (p?.active && archiveDrag.current?.source.kind === 'archive') void archiveDrag.drop();
    else if (archiveDrag.current?.source.kind === 'archive') archiveDrag.cancel();
    setTimeout(() => (dragged = false), 0);
  }

  function mark(entry: ArchiveEntry): string | null {
    if (entry.unsafePath) return t('preview.archive.unsafe');
    if (entry.encrypted && !entry.previewable) return t('preview.archive.encrypted');
    if (entry.link !== null && entry.link !== undefined)
      return entry.link
        ? t('preview.archive.link', { target: entry.link })
        : t('preview.archive.linkUnknown');
    return null;
  }

  let notes = $derived([
    ...(listing?.notes ?? []).map((n) => ({ id: n.code, text: t(noteKey(n), { count: n.count }) })),
    ...(listing && !writable(listing.write)
      ? [
          {
            id: 'write',
            text:
              listing.write === 'signed'
                ? t('preview.archive.note.signed')
                : listing.write === 'single'
                  ? t('preview.archive.note.single')
                  : t('preview.archive.note.readOnly'),
          },
        ]
      : []),
    ...(listing?.write === 'rewrite' ? [{ id: 'rewrite', text: t('preview.archive.note.rewrite') }] : []),
  ]);

  /** The question of an operation on this archive. */
  let question = $derived(
    archiveOps.question?.place.kind === 'archive' && archiveOps.question.place.key === key
      ? archiveOps.question
      : null,
  );
  let crumbs = $derived(picked ? picked.path.split('/').filter(Boolean) : []);
</script>

{#snippet head()}
  <span class="min-w-0 shrink-[998] truncate text-label text-faint" data-file-head>{summary}</span>
  {#if listing && !writable(listing.write)}
    <Tag text={t('preview.archive.readOnly')} data-file-head-badge />
  {/if}
  <span class="ml-auto flex shrink-0 items-center pl-2" data-file-head-action>
    <Button size="sm" variant="outline" icon={Download} busy={extracting} onclick={() => void extractAll()}>
      {t('preview.archive.extractAll')}
    </Button>
    <Menu.Root kind="action">
      <Menu.Trigger>
        {#snippet child({ props: trigger })}
          <IconButton {...trigger} size="sm" icon={ChevronDown} label={t('preview.archive.moreWays')} />
        {/snippet}
      </Menu.Trigger>
      <Menu.Content width={200} align="end" label={t('preview.archive.moreWays')}>
        <Menu.Item onselect={() => void extractTo()}>{t('preview.archive.extractTo')}</Menu.Item>
        {#if lockable && listing}
          <Menu.Divider />
          {#if listing.encrypted}
            <Menu.Item onselect={() => (locking = 'change')}>
              <span data-archive-lock="change">{t('preview.archive.changePassword')}</span>
            </Menu.Item>
            <Menu.Item onselect={() => (removing = true)}>
              <span data-archive-lock="remove">{t('preview.archive.removePassword')}</span>
            </Menu.Item>
          {:else}
            <Menu.Item onselect={() => (locking = 'set')}>
              <span data-archive-lock="set">{t('preview.archive.setPassword')}</span>
            </Menu.Item>
          {/if}
        {/if}
      </Menu.Content>
    </Menu.Root>
  </span>
{/snippet}

{#if problem === 'encrypted'}
  <div class="flex h-full min-h-0 flex-col" data-archive-viewer="locked">
    <CannotShow
      {root}
      path={target.path}
      {name}
      {stat}
      text={t('preview.problem.encrypted')}
      action={{ label: t('files.password.enter'), onclick: () => void unlock() }}
    />
  </div>
{:else if problem}
  <PreviewProblem {...props} code={problem} />
{:else}
  <div class="flex h-full min-h-0 flex-col" data-archive-viewer={listing ? 'ok' : 'loading'}>
    <div class="relative flex min-h-0 flex-1" bind:clientWidth={across}>
      <div
        class="flex shrink-0 flex-col surface-side border-r border-line"
        data-archive-side
        style:width="{paneWidth('previewSide', most)}px"
      >
        {#if listing}
          <div class="px-2 pt-2 pb-1.5">
            <SearchField
              bind:value={filter}
              placeholder={t('preview.archive.filter', { name })}
              aria-label={t('preview.archive.filter', { name })}
              onclear={() => (filter = '')}
              data-archive-filter
            />
          </div>
        {/if}
        <!-- A tree, with the keys, while it shows entries; while it says why it has none it is neither
             (a tree holds its items only). -->
        <!-- svelte-ignore a11y_no_noninteractive_tabindex (the tab stop comes and goes with the tree) -->
        <div
          bind:this={list}
          bind:clientHeight={height}
          class="relative min-h-0 flex-1 overflow-auto rounded-sm px-1.5 focus-inset {dropFolder === ''
            ? 'bg-selected'
            : ''}"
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
          data-archive-drop={key}
          data-archive-writable={takes ? 'yes' : 'no'}
        >
          {#if !listing}
            <LoadingState scale="row" />
          {:else if rows.length === 0}
            <EmptyState scale="row" text={t('preview.archive.noMatch')} />
          {:else}
            <div class="relative" style:height="{rows.length * ROW + 72}px">
              {#each shownRows as row, k (row.node.id)}
                {@const entry = row.node.entry}
                {@const at = from + k}
                {@const link = entry && entry.link !== null && entry.link !== undefined}
                <TreeRow
                  id={domId(row)}
                  class="absolute inset-x-0"
                  style="top: {at * ROW}px; padding-left: {8 + 15 * row.depth}px"
                  depth={row.depth}
                  kind={entry ? 'file' : 'folder'}
                  open={row.open}
                  name={row.node.name}
                  status={entry?.unsafePath ? '!' : null}
                  ignored={!!entry?.encrypted && !entry.previewable}
                  icon={entry?.encrypted ? Lock : link ? Link2 : undefined}
                  selected={(entry !== null && picked?.index === entry.index) ||
                    chosen.has(row.node.id) ||
                    (dropFolder !== null && dropFolder !== '' && !entry && dropFolder === row.node.path)}
                  focused={keyed && at === focus}
                  onclick={(e: MouseEvent) => press(row, at, e)}
                  onpointerdown={(e: PointerEvent) => onpointerdown(e, row)}
                  {onpointermove}
                  {onpointerup}
                  onpointercancel={onpointerup}
                  data-archive-entry={row.node.path}
                  data-archive-folder={entry ? parentOf(row.node.path) : row.node.path}
                >
                  {#snippet trailing()}
                    {#if link && entry?.link}
                      <span class="max-w-[45%] shrink-0 truncate text-label text-faint">{entry.link}</span>
                    {/if}
                  {/snippet}
                </TreeRow>
              {/each}
            </div>
          {/if}
        </div>
      </div>
      <PaneEdge id="previewSide" label={t('viewer.sideWidth')} max={most} />
      <div class="relative flex min-w-0 flex-1 flex-col">
        {#if picked && listing}
          {@const entry = picked}
          {@const note = mark(entry)}
          <div
            class="flex h-9 shrink-0 items-center gap-2 border-b border-line pr-2 pl-4 text-label"
            data-archive-entry-head
          >
            <FileTypeIcon name={entry.path} />
            <span class="flex min-w-0 flex-1 items-center truncate text-muted">
              {#each crumbs as crumb, i (i)}
                {#if i > 0}<ChevronRight
                    size={12}
                    class="mx-0.5 shrink-0 text-faint"
                    aria-hidden="true"
                  />{/if}
                <span class={i === crumbs.length - 1 ? 'truncate text-fg' : 'truncate'}>{crumb}</span>
              {/each}
            </span>
            {#if note}<span class={entry.unsafePath ? 'shrink-0 text-error' : 'shrink-0 text-muted'}>
                {note}
              </span>{/if}
            <span class="shrink-0 text-muted tabular-nums">
              {formatBytes(Number(entry.size))}{#if Number(entry.packed) > 0}&nbsp;· {t(
                  'preview.archive.packed',
                  {
                    size: formatBytes(Number(entry.packed)),
                  },
                )}{/if}{#if entry.mtimeMs !== null && entry.mtimeMs !== undefined}&nbsp;· {formatDateTime(
                  entry.mtimeMs,
                )}{/if}
            </span>
            {#if entryPart}
              {@render entryPart()}
            {/if}
            <IconButton
              size="sm"
              icon={Download}
              label={t('preview.archive.extractEntry')}
              disabled={(!entry.previewable && !locked(entry)) || entry.unsafePath}
              onclick={() => void extractEntry(entry)}
              data-archive-extract-entry
            />
            <CopyButton size="sm" text={entry.path} label={t('preview.archive.copyPath')} />
          </div>
          <div class="min-h-0 flex-1">
            <ArchiveEntryView
              {root}
              {target}
              {stat}
              {entry}
              {visible}
              onextract={() => void extractEntry(entry)}
              onunlock={listing.format === 'sevenZ' || listing.format === 'zip' ? () => void unlock() : null}
              onheader={(part) => (entryPart = part)}
            />
          </div>
        {:else if listing}
          <ArchiveOverview
            {root}
            path={target.path}
            {name}
            size={stat.size}
            tag={stat.version.tag}
            {listing}
          />
        {:else}
          <LoadingState scale="page" />
        {/if}
        {#if archiveOps.card && shownAt(archiveOps.card, place)}
          <div class="absolute right-3 bottom-3 z-float w-[320px] max-w-[calc(100%-24px)]">
            <ArchiveCard card={archiveOps.card} />
          </div>
        {/if}
      </div>
      {#if question}
        <ArchiveQuestion
          {question}
          folder={question.folder ? question.folder.split('/').pop() || question.folder : name}
        />
      {/if}
    </div>
    <ViewerNote {notes} />
  </div>
{/if}

<NewPasswordDialog
  open={locking !== null}
  title={locking === 'change'
    ? t('files.lock.changeTitle', { name: visibleText(name) })
    : t('files.lock.setTitle', { name: visibleText(name) })}
  format={listing?.format === 'sevenZ' ? 'sevenZ' : 'zip'}
  names={locking === 'change' ? (listing?.namesEncrypted ?? false) : true}
  confirm={locking === 'change' ? t('files.lock.change') : t('files.lock.set')}
  onsubmit={(lock) => void setPassword(lock)}
  oncancel={() => (locking = null)}
/>

<ConfirmDialog
  open={removing}
  title={t('files.lock.removeTitle', { name: visibleText(name) })}
  text={t('files.lock.removeText')}
  confirm={{ label: t('files.lock.remove'), danger: true }}
  onconfirm={() => void removePassword()}
  oncancel={() => (removing = false)}
/>
