<script lang="ts">
  // Archives: the zip family, tar, tar.gz, tar.xz, tar.zst, 7z, and single gz, xz and zst files. On the
  // left the archive's tree as the Files panel draws it (rows of 28, the icons of each type, a
  // filter on top, the keys of the Files tree), each entry's marks at its end: a lock (a password),
  // a link's target, "!" for a path that leads out of the folder. On the right the picked entry in
  // the app's own viewer for its type (ArchiveEntryView), with its path, sizes and date above it;
  // with nothing picked, the archive's figures, what to look at first and its README. Another entry
  // picked, the one that shows stays, its row with it, until the next one is read (Handover).
  //
  // The header says the format, the files and the sizes, Read-only for an archive that takes no
  // files, and Extract all (into a new folder beside the archive) with Extract to… in its menu, and
  // for a zip or a 7z Set, Change or Remove password (the archive written again, in Monolith's own
  // dialogs: a new password typed twice, a removal confirmed). Entries dragged onto a folder of the
  // Files panel are extracted there; files dragged from the Files panel onto a folder of this tree
  // are added to the archive (zip and tar; a compressed tar is written again whole).
  //
  // An archive that takes files also changes inside: its entries and folders move by a drag within
  // the tree (the folder a drop goes into ringed, the tree scrolling at its edges, Esc ends it; a
  // folder merges with one of its name, files of the same name are asked about, and what lands on
  // the other kind of its name stays where it is, the question saying so), and Rename (F2, in
  // place), Delete (Del, after a question) and New folder are in the rows' menu. Each change
  // writes the archive again once (changes made meanwhile go together in the next write), with
  // Undo; an encrypted archive stays encrypted with its password. Nothing is extracted or written
  // except by the user's own gesture. A new version on disk is listed again with the same folders
  // open. An encrypted 7z or zip asks for its password in Monolith's own dialog (a 7z's header when
  // the archive opens, entries when one is opened); the core keeps it in memory while the tab is
  // open, and the tree shows its entries then.
  import { type Snippet, tick, untrack } from 'svelte';
  import { formatBytes } from '$lib/chat/composer';
  import { formatDateTime } from '$lib/chat/format';
  import {
    Bar,
    Button,
    ConfirmDialog,
    ContextMenu,
    CopyButton,
    Crumb,
    Crumbs,
    CutText,
    EmptyState,
    Handover,
    IconButton,
    IslandSide,
    LoadingState,
    Menu,
    SearchField,
    Tag,
    TreeRow,
  } from '@monolith/design-system';
  import { visibleText } from '@monolith/design-system/visibleText';
  import { ChevronDown, Download, FileTypeIcon, Link2, Lock } from '@monolith/design-system/icons';
  import type { ArchiveEdit, ArchiveEntry, ArchiveListing, NewLock } from '$lib/ipc/bindings';
  import { i18n } from '$lib/i18n/index.svelte';
  import { POP_WIDTH } from '@monolith/design-system/sizes';
  import { notices } from '$lib/stores';
  import { workspace } from '$lib/workspace';
  import { archiveDrag } from '$lib/workspace/archiveDrag.svelte';
  import { archiveLocks } from '$lib/workspace/archiveLocks.svelte';
  import { archiveKey, archiveOps, shownAt } from '$lib/workspace/archiveOps.svelte';
  import {
    afterEdits,
    canMoveWithin,
    dragPick,
    formatLabel,
    topmostIn,
    writable,
  } from '$lib/workspace/archives';
  import { copyText } from '$lib/workspace/external';
  import { filesPanel, trees } from '$lib/workspace/filesPanel.svelte';
  import {
    archiveRows,
    archiveTree,
    noteKey,
    type ArchiveNode,
    type ArchiveRow,
  } from '$lib/workspace/previewData';
  import { nameProblem } from '$lib/workspace/tree';
  import ArchiveCard from '../files/ArchiveCard.svelte';
  import ArchiveQuestion from '../files/ArchiveQuestion.svelte';
  import ArchiveTreeMenu, {
    type ArchiveMenuActions,
    type ArchiveMenuTarget,
  } from '../files/ArchiveTreeMenu.svelte';
  import DragLabel from '../files/DragLabel.svelte';
  import NameBox from '../files/NameBox.svelte';
  import NewPasswordDialog from '../files/NewPasswordDialog.svelte';
  import { paneSide } from '../shell/PaneEdge.svelte';
  import ArchiveEntryView from './ArchiveEntryView.svelte';
  import ArchiveOverview from './ArchiveOverview.svelte';
  import CannotShow from './CannotShow.svelte';
  import PreviewProblem from './PreviewProblem.svelte';
  import type { ViewerProps } from './types';
  import ViewerNote from './ViewerNote.svelte';

  let props: ViewerProps = $props();
  let { root, target, stat, visible, onfacts, onheader } = $derived(props);
  const t = i18n.t;
  /** What the tree leaves the entry at least. */
  const VIEW = 320;
  const ROW = 28;
  /** A drag starts this far from its press. */
  const DRAG_PX = 6;
  /** The edge band where a drag scrolls the tree, and how long a closed folder waits to open. */
  const EDGE_PX = 28;
  const OPEN_MS = 600;
  /** The row of a new folder's name. */
  const NEW_ID = '\u0000new';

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

  // ---- Naming in place: a rename, or a new folder ----

  type Naming = { mode: 'rename'; node: ArchiveNode } | { mode: 'newFolder'; parent: string };
  let naming = $state.raw<Naming | null>(null);
  let nameValue = $state('');
  let nameError = $state<string | null>(null);

  let tree = $derived(archiveTree(listing?.entries ?? []));
  let shownRows = $derived(archiveRows(tree, open, filter));
  /** The rows, with a new folder's name box at the top of its folder. */
  let rows = $derived.by((): ArchiveRow[] => {
    const n = naming;
    if (n?.mode !== 'newFolder') return shownRows;
    const at =
      n.parent === '' ? 0 : shownRows.findIndex((r) => !r.node.entry && r.node.path === n.parent) + 1;
    const depth = at === 0 ? 0 : (shownRows[at - 1]?.depth ?? -1) + 1;
    const node: ArchiveNode = { id: NEW_ID, path: n.parent, name: '', entry: null, children: [] };
    return [...shownRows.slice(0, at), { node, depth, open: false }, ...shownRows.slice(at)];
  });
  let from = $derived(Math.max(0, Math.floor(scrollTop / ROW) - 8));
  let to = $derived(Math.min(rows.length, Math.ceil((scrollTop + height) / ROW) + 8));
  let windowRows = $derived(rows.slice(from, to));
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

  /** Px the header gives the summary; under `SUMMARY_LEAST` it is left out. */
  let summaryRoom = $state(Infinity);
  const SUMMARY_LEAST = 64;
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

  /**
   * The controls of the entries' viewers (a workbook's sheets), each in its entry's own header row,
   * by the pane's key: the one that goes takes its own away, not the one that comes.
   */
  let entryParts = $state.raw<Readonly<Record<string, Snippet>>>({});
  function setEntryPart(key: string, part: Snippet | null): void {
    // Called from the entry viewer's own effect: what it reads here must not make that effect
    // depend on the parts it writes, or the two would run each other for good.
    const now = untrack(() => entryParts);
    const rest = Object.fromEntries(Object.entries(now).filter(([k]) => k !== key));
    entryParts = part ? { ...rest, [key]: part } : rest;
  }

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

  /** Entries and folders of the tree (by their paths) beside the archive. */
  async function extractPaths(paths: readonly string[]): Promise<void> {
    const l = listing;
    if (!l) return;
    const nodes = rows.map((r) => r.node).filter((n) => n.id !== NEW_ID && paths.includes(n.path));
    if (nodes.length === 0) return;
    const pick = dragPick(nodes, l.entries);
    const into = parentOf(target.path);
    const done = await archiveOps.extract({
      archive: { root, path: target.path },
      entries: pick.entries,
      strip: pick.strip,
      to: root,
      into,
      place,
      target: into || root.name,
    });
    if (done) showIn(root.path, into, done.top[0]);
  }

  // ---- Changes inside the archive ----

  /** Writes changes into the archive; folders open before stay open where they went. */
  async function change(edits: ArchiveEdit[]): Promise<void> {
    const done = await archiveOps.edit({ archive: { root, path: target.path }, edits, target: name });
    if (done === false) {
      notices.push('info', t('files.archive.busy'));
      return;
    }
    if (!done) return;
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- a new set replaces the old one
    const next = new Set<string>();
    for (const p of open) {
      const at = afterEdits(p, edits);
      if (at !== null) next.add(at);
    }
    for (const e of edits) if (e.kind === 'move' && e.into) next.add(e.into);
    open = next;
  }

  /** Moves dragged entries and folders into `into` ("" the top). */
  function moveInto(paths: readonly string[], into: string): void {
    const moving = topmostIn(paths);
    if (!canMoveWithin(moving, into)) return;
    void change([{ kind: 'move', paths: moving, into }]);
  }

  /** The paths of the rows picked with Ctrl, or the focused one. */
  function targets(): string[] {
    if (chosen.size > 0) return topmostIn(rows.filter((r) => chosen.has(r.node.id)).map((r) => r.node.path));
    const row = rows[focus];
    return row && row.node.id !== NEW_ID ? [row.node.path] : [];
  }

  async function startNew(parent: string): Promise<void> {
    if (!takes) return;
    if (parent && !open.has(parent)) toggle(parent, true);
    filter = '';
    naming = { mode: 'newFolder', parent };
    nameValue = '';
    nameError = null;
    await tick();
    scrollToNode(NEW_ID);
  }

  async function startRename(path: string): Promise<void> {
    const node = rows.find((r) => r.node.id !== NEW_ID && r.node.path === path)?.node;
    if (!takes || !node) return;
    naming = { mode: 'rename', node };
    nameValue = node.name;
    nameError = null;
    await tick();
    scrollToNode(node.id);
  }

  /** The names in a folder of the tree now. */
  function namesIn(folder: string): Set<string> {
    const at = (path: string, node: ArchiveNode): ArchiveNode | null => {
      if (node.path === path && node.entry === null) return node;
      for (const child of node.children)
        if (child.entry === null && (path === child.path || path.startsWith(`${child.path}/`)))
          return at(path, child);
      return null;
    };
    return new Set((at(folder, tree)?.children ?? []).map((c) => c.name));
  }

  function commitName(raw: string, leaving: boolean): void {
    const n = naming;
    if (!n) return;
    const value = raw.trim();
    if (n.mode === 'rename' && value === n.node.name) {
      naming = null;
      return;
    }
    const wrong = nameProblem(value);
    if (wrong === 'empty' || (wrong && leaving)) {
      cancelName();
      return;
    }
    if (wrong) {
      nameError = t('files.nameInvalid');
      return;
    }
    const folder = n.mode === 'rename' ? parentOf(n.node.path) : n.parent;
    if (namesIn(folder).has(value)) {
      if (leaving) cancelName();
      else nameError = t('files.exists');
      return;
    }
    naming = null;
    nameError = null;
    void change(
      n.mode === 'rename'
        ? [{ kind: 'rename', path: n.node.path, name: value }]
        : [{ kind: 'newFolder', path: join(n.parent, value) }],
    );
    list?.focus();
  }

  function cancelName(): void {
    naming = null;
    nameError = null;
    list?.focus();
  }

  // Delete: a question first.
  let deleting = $state.raw<string[] | null>(null);

  function askDelete(paths: readonly string[] = targets()): void {
    if (!takes || paths.length === 0) return;
    deleting = topmostIn(paths);
  }

  function confirmDelete(): void {
    const paths = deleting;
    deleting = null;
    if (!paths) return;
    chosen = new Set();
    if (picked && paths.some((p) => picked?.path === p || picked?.path.startsWith(`${p}/`))) picked = null;
    void change([{ kind: 'delete', paths }]);
  }

  let deleteText = $derived(
    deleting?.length === 1
      ? t('preview.archive.deleteText', { what: visibleText(deleting[0]?.split('/').pop() ?? '') })
      : t('preview.archive.deleteText', { what: t('files.deleteMany', { count: deleting?.length ?? 0 }) }),
  );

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

  // ---- Rows ----

  /** A folder opens or closes; a file is shown. Ctrl adds a row to (or takes it from) a drag. */
  function press(row: ArchiveRow, at: number, event?: MouseEvent): void {
    if (dragged || row.node.id === NEW_ID) return;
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

  function scrollToNode(id: string): void {
    const at = rows.findIndex((r) => r.node.id === id);
    if (at < 0 || !list) return;
    const top = at * ROW;
    if (top < list.scrollTop) list.scrollTop = top;
    else if (top + ROW > list.scrollTop + height) list.scrollTop = top + ROW - height;
  }

  /**
   * The tree's keys (Files' tree): up, down, Home, End, Left, Right, Enter, Escape; where the archive
   * takes changes F2 renames and Delete deletes.
   */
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
      case 'F2':
        if (!takes || !row || row.node.id === NEW_ID) return;
        void startRename(row.node.path);
        break;
      case 'Delete':
        if (!takes) return;
        askDelete();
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

  // ---- Dragging entries: to the Files panel (extracted), or within the tree (moved) ----

  let pressed: { row: ArchiveRow; x: number; y: number; active: boolean; px: number; py: number } | null =
    null;
  /** A click right after a drag is not a click. */
  let dragged = false;
  /** A drag within the tree: what moves, the folder under the pointer ("" the top), and whether it may go there. */
  let inner = $state.raw<{ paths: string[]; over: string | null; can: boolean } | null>(null);
  let resting: { folder: string; timer: ReturnType<typeof setTimeout> } | null = null;
  let frameId = 0;

  /** Where a move would go now, or null. */
  let moveTo = $derived(inner?.can ? inner.over : null);
  const isMoving = (path: string): boolean =>
    !!inner && inner.paths.some((p) => path === p || path.startsWith(`${p}/`));
  const insideMove = (path: string): boolean =>
    moveTo !== null && moveTo !== '' && path.startsWith(`${moveTo}/`);

  function onpointerdown(event: PointerEvent, row: ArchiveRow): void {
    if (event.button !== 0 || !listing || naming || row.node.id === NEW_ID) return;
    dragged = false;
    pressed = {
      row,
      x: event.clientX,
      y: event.clientY,
      active: false,
      px: event.clientX,
      py: event.clientY,
    };
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  }

  /** The folder of this tree under a point ("" its top), or null outside it. */
  function folderAt(x: number, y: number): string | null {
    for (const el of document.elementsFromPoint(x, y)) {
      const zone = el.closest<HTMLElement>('[data-archive-drop]');
      if (!zone) continue;
      if (zone.dataset.archiveDrop !== key) return null;
      const node = el.closest<HTMLElement>('[data-archive-node]');
      if (!node) return '';
      const row = rows.find((r) => r.node.id === node.dataset.archiveNode);
      if (!row || row.node.id === NEW_ID) return '';
      return row.node.entry ? parentOf(row.node.path) : row.node.path;
    }
    return null;
  }

  function onpointermove(event: PointerEvent): void {
    const p = pressed;
    if (!p || !listing) return;
    if (!p.active && Math.hypot(event.clientX - p.x, event.clientY - p.y) < DRAG_PX) return;
    if (!p.active) window.addEventListener('keydown', ondragkey, true);
    p.active = true;
    dragged = true;
    p.px = event.clientX;
    p.py = event.clientY;
    aim(p);
    edgeScroll();
  }

  /** What is under the pointer: the Files panel (an extraction), or a folder of this tree (a move). */
  function aim(p: NonNullable<typeof pressed>): void {
    const l = listing;
    if (!l) return;
    const nodes = chosen.has(p.row.node.id)
      ? rows.filter((r) => chosen.has(r.node.id)).map((r) => r.node)
      : [p.row.node];
    const pick = dragPick(nodes, l.entries);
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
      p.px,
      p.py,
    );
    const over = takes ? folderAt(p.px, p.py) : null;
    const paths = topmostIn(nodes.map((n) => n.path));
    const can = over !== null && canMoveWithin(paths, over);
    inner = over === null ? null : { paths, over, can };
    archiveDrag.within(can ? over : null, over !== null);
    // A closed folder it rests on opens.
    const onFolder = can && over && !open.has(over) ? over : null;
    if (resting?.folder !== onFolder) {
      if (resting) clearTimeout(resting.timer);
      resting = null;
      if (onFolder !== null) {
        const folder = onFolder;
        resting = {
          folder,
          timer: setTimeout(() => {
            if (pressed?.active && resting?.folder === folder) toggle(folder, true);
          }, OPEN_MS),
        };
      }
    }
  }

  /** The rows scroll a frame at a time while the pointer is near the tree's top or bottom edge. */
  function edgeScroll(): void {
    if (frameId) return;
    const step = () => {
      frameId = 0;
      const p = pressed;
      if (!p?.active || !list || inner === null) return;
      const box = list.getBoundingClientRect();
      const up = p.py - box.top;
      const down = box.bottom - p.py;
      const speed =
        up < EDGE_PX
          ? -Math.min(12, Math.ceil((EDGE_PX - up) / 3))
          : down < EDGE_PX
            ? Math.min(12, Math.ceil((EDGE_PX - down) / 3))
            : 0;
      const before = list.scrollTop;
      if (speed !== 0) list.scrollTop += speed;
      if (list.scrollTop === before) return;
      aim(p);
      frameId = requestAnimationFrame(step);
    };
    frameId = requestAnimationFrame(step);
  }

  /** The drag ends with nothing done. */
  function endDrag(): void {
    pressed = null;
    inner = null;
    if (resting) clearTimeout(resting.timer);
    resting = null;
    cancelAnimationFrame(frameId);
    frameId = 0;
    window.removeEventListener('keydown', ondragkey, true);
  }

  function ondragkey(event: KeyboardEvent): void {
    if (event.key !== 'Escape' || !pressed?.active) return;
    event.preventDefault();
    event.stopPropagation();
    if (archiveDrag.current?.source.kind === 'archive') archiveDrag.cancel();
    endDrag();
  }

  $effect(() => () => endDrag());

  function onpointerup(): void {
    const p = pressed;
    const move = inner;
    endDrag();
    if (p?.active && move?.can && move.over !== null) {
      if (archiveDrag.current?.source.kind === 'archive') archiveDrag.cancel();
      moveInto(move.paths, move.over);
    } else if (p?.active && archiveDrag.current?.source.kind === 'archive') void archiveDrag.drop();
    else if (archiveDrag.current?.source.kind === 'archive') archiveDrag.cancel();
    setTimeout(() => (dragged = false), 0);
  }

  // ---- The rows' menu ----

  let menuFor = $state.raw<ArchiveMenuTarget | null>(null);

  function oncontextmenu(event: MouseEvent): void {
    const el = (event.target as Element | null)?.closest<HTMLElement>('[data-archive-node]');
    const at = el ? rows.findIndex((r) => r.node.id === el.dataset.archiveNode) : -1;
    const row = rows[at];
    if (!row || row.node.id === NEW_ID) {
      menuFor = { kind: 'empty' };
      return;
    }
    focus = at;
    if (chosen.size > 1 && chosen.has(row.node.id)) {
      menuFor = { kind: 'several', paths: targets() };
      return;
    }
    // The row the menu is for shows picked, as in the Files tree.
    if (!chosen.has(row.node.id)) chosen = new Set([row.node.id]);
    menuFor = row.node.entry
      ? { kind: 'file', path: row.node.path }
      : { kind: 'folder', path: row.node.path };
  }

  let actions = $derived<ArchiveMenuActions>({
    extract: (paths) => void extractPaths(paths),
    copyPath: (path) => void copyText(path),
    edit: takes
      ? {
          newFolder: (parent) => void startNew(parent),
          rename: (path) => void startRename(path),
          remove: (paths) => askDelete(paths),
        }
      : null,
  });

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
  /**
   * What the right side shows: the picked entry of this version (what it was read from goes with it,
   * so one that stays while the next is read stays as it was), else the archive's overview.
   */
  let pane = $derived.by(() => {
    const entry = picked;
    const format = listing?.format;
    const shown = {
      stat,
      listing: listing as ArchiveListing,
      asksPassword: format === 'sevenZ' || format === 'zip',
    };
    if (!entry) return { key: 'overview', entry: null, ...shown };
    return { key: `entry:${entry.index}:${entry.path}:${stat.version.tag}`, entry, ...shown };
  });
</script>

{#snippet head()}
  <!-- What the archive holds gives way before the name and the folders it is in; with less room
       than a few words it is left out, never a letter or two of it. -->
  <span class="flex min-w-0 shrink-[99999]" bind:clientWidth={summaryRoom}>
    <CutText
      text={summary}
      tip
      class={['text-label text-faint', summaryRoom < SUMMARY_LEAST && 'invisible']}
      data-file-head
    />
  </span>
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
      <Menu.Content width={POP_WIDTH.sm} align="end" label={t('preview.archive.moreWays')}>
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

<!-- A row's chevron stands under the filter's glyph in the head (12 px into the field, the field
     and the rows 6 into the pane), as the Files panel's under its field's. -->
{#snippet rowView(row: ArchiveRow, at: number)}
  {@const entry = row.node.entry}
  {@const link = entry && entry.link !== null && entry.link !== undefined}
  {@const named = row.node.id === NEW_ID || (naming?.mode === 'rename' && naming.node.id === row.node.id)}
  {#if named}
    <TreeRow
      id={domId(row)}
      class="absolute inset-x-0"
      style="top: {at * ROW}px; padding-left: {12 + 15 * row.depth}px"
      depth={row.depth}
      kind={entry ? 'file' : 'folder'}
      name={nameValue}
      onclick={() => {}}
      data-archive-edit
    >
      {#snippet edit()}
        <NameBox
          bind:value={nameValue}
          problem={nameError}
          oncommit={(n, leaving) => commitName(n, leaving)}
          oncancel={cancelName}
          oninput={() => (nameError = null)}
        />
      {/snippet}
    </TreeRow>
  {:else}
    <TreeRow
      id={domId(row)}
      class="absolute inset-x-0"
      style="top: {at * ROW}px; padding-left: {12 + 15 * row.depth}px"
      depth={row.depth}
      kind={entry ? 'file' : 'folder'}
      open={row.open}
      name={row.node.name}
      status={entry?.unsafePath ? '!' : null}
      ignored={!!entry?.encrypted && !entry.previewable}
      icon={entry?.encrypted ? Lock : link ? Link2 : undefined}
      selected={(entry !== null && picked?.index === entry.index) ||
        chosen.has(row.node.id) ||
        (dropFolder !== null && dropFolder !== '' && !entry && dropFolder === row.node.path) ||
        (!entry && moveTo !== null && moveTo === row.node.path)}
      drop={!entry && moveTo !== null && moveTo === row.node.path
        ? 'target'
        : isMoving(row.node.path)
          ? 'moving'
          : insideMove(row.node.path)
            ? 'inside'
            : null}
      focused={keyed && at === focus}
      onclick={(e: MouseEvent) => press(row, at, e)}
      onpointerdown={(e: PointerEvent) => onpointerdown(e, row)}
      {onpointermove}
      {onpointerup}
      onpointercancel={onpointerup}
      data-archive-entry={row.node.path}
      data-archive-node={row.node.id}
      data-archive-folder={entry ? parentOf(row.node.path) : row.node.path}
    >
      {#snippet trailing()}
        {#if link && entry?.link}
          <CutText text={entry.link} at="start" tip class="max-w-[45%] shrink-0 text-label text-faint" />
        {/if}
      {/snippet}
    </TreeRow>
  {/if}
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
    <div class="relative flex min-h-0 flex-1">
      <!-- The tree: an island of its own beside the file's, its filter in its head. -->
      <IslandSide rest={VIEW} {...paneSide('previewSide', t('viewer.sideWidth'))} data-archive-side>
        <Bar inset="browser" gap={8}>
          {#if listing}
            <SearchField
              bind:value={filter}
              size="head"
              placeholder={t('preview.archive.filter', { name })}
              aria-label={t('preview.archive.filter', { name })}
              onclear={() => (filter = '')}
              class="min-w-0 flex-1"
              data-archive-filter
            />
          {/if}
        </Bar>
        <div class="relative flex min-h-0 flex-1 flex-col">
          <ContextMenu.Root>
            <ContextMenu.Trigger>
              {#snippet child({ props: menu })}
                <!-- A tree, with the keys, while it shows entries; while it says why it has none it is
                     neither (a tree holds its items only). -->
                <!-- svelte-ignore a11y_no_noninteractive_tabindex (the tab stop comes and goes with the tree) -->
                <div
                  {...menu}
                  bind:this={list}
                  bind:clientHeight={height}
                  class="relative min-h-0 flex-1 overflow-auto rounded-sm px-1.5 focus-inset {dropFolder ===
                  ''
                    ? 'bg-selected'
                    : ''}"
                  style:cursor={inner ? (inner.can ? 'grabbing' : 'no-drop') : undefined}
                  onscroll={(e) => (scrollTop = e.currentTarget.scrollTop)}
                  onkeydown={keys}
                  onfocusin={(e) => (keyed = e.target === list)}
                  onfocusout={() => (keyed = false)}
                  oncontextmenucapture={oncontextmenu}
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
                      {#each windowRows as row, k (row.node.id)}
                        {@render rowView(row, from + k)}
                      {/each}
                    </div>
                  {/if}
                </div>
              {/snippet}
            </ContextMenu.Trigger>
            {#if listing}
              <ArchiveTreeMenu target={menuFor} {actions} />
            {/if}
          </ContextMenu.Root>
          {#if moveTo === ''}
            <div
              class="pointer-events-none absolute inset-0 rounded-md ring-1 ring-edge ring-inset"
              aria-hidden="true"
              data-archive-drop-top
            ></div>
          {/if}
        </div>
      </IslandSide>
      <div class="relative flex min-w-0 flex-1 flex-col">
        {#if listing}
          <!-- Another entry picked, or a new version of the one picked: the entry that shows, its row
               with it, stays until the next one is read. -->
          <Handover key={pane.key} value={pane} data-archive-pane>
            {#snippet children(shown)}
              {#if shown.entry}
                {@const entry = shown.entry}
                {@const note = mark(entry)}
                {@const crumbs = entry.path.split('/').filter(Boolean)}
                {@const part = entryParts[shown.key]}
                <div
                  class="flex h-9 shrink-0 items-center gap-2 border-b border-line pr-2 pl-4 text-label"
                  data-archive-entry-head
                >
                  <FileTypeIcon name={entry.path} />
                  <!-- Its path, the entry's own name last in the text's colour. -->
                  <Crumbs class="flex-1 overflow-hidden" data-archive-entry-path>
                    {#each crumbs as crumb, i (i)}
                      <Crumb sep={i > 0 ? '›' : undefined} text={crumb} current={i === crumbs.length - 1} />
                    {/each}
                  </Crumbs>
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
                  {#if part}
                    {@render part()}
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
                    stat={shown.stat}
                    {entry}
                    {visible}
                    onextract={() => void extractEntry(entry)}
                    onunlock={shown.asksPassword ? () => void unlock() : null}
                    onheader={(next) => setEntryPart(shown.key, next)}
                  />
                </div>
              {:else}
                <ArchiveOverview
                  {root}
                  path={target.path}
                  {name}
                  size={shown.stat.size}
                  tag={shown.stat.version.tag}
                  listing={shown.listing}
                />
              {/if}
            {/snippet}
          </Handover>
        {:else}
          <LoadingState scale="page" />
        {/if}
        {#if archiveOps.card && shownAt(archiveOps.card, place)}
          <div class="absolute right-3 bottom-3 z-float w-notice max-w-[calc(100%-var(--spacing)*6)]">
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

{#if inner && archiveDrag.current?.home}
  <DragLabel drag={archiveDrag.current} />
{/if}

<ConfirmDialog
  open={deleting !== null}
  title={t('preview.archive.deleteTitle')}
  text={deleteText}
  confirm={{ label: t('preview.archive.deleteConfirm'), danger: true }}
  onconfirm={confirmDelete}
  oncancel={() => (deleting = null)}
/>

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
