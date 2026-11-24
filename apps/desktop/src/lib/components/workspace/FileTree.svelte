<script lang="ts">
  // The context panel's Files view (W3-14 over W3-06a's listing; W3-13 phase B placed it):
  // the project's folder or one of its worktrees (the chat's own worktree first), as a lazy,
  // windowed tree. Ignored entries are dimmed, junctions and symbolic links badged (never
  // followed), protected entries never listed (the core leaves them out). A click opens a
  // preview tab, a double click (or Enter) keeps it. The bot mark shows files a chat edited.
  //
  // File operations, each only on the user's click or key, each through the core's guard:
  // New file, New folder, Rename (F2), Duplicate, Delete (to the Recycle Bin, after a
  // confirm), drag to move (after a confirm), Copy path, Copy relative path, Show in
  // Explorer. Ctrl+click and Shift+click select several. Open tabs follow a rename or move.
  import Bot from '@lucide/svelte/icons/bot';
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import ChevronsDownUp from '@lucide/svelte/icons/chevrons-down-up';
  import FilePlus from '@lucide/svelte/icons/file-plus';
  import FileText from '@lucide/svelte/icons/file-text';
  import Folder from '@lucide/svelte/icons/folder';
  import FolderGit2 from '@lucide/svelte/icons/folder-git-2';
  import FolderPlus from '@lucide/svelte/icons/folder-plus';
  import Link2 from '@lucide/svelte/icons/link-2';
  import RefreshCw from '@lucide/svelte/icons/refresh-cw';
  import { tick, untrack } from 'svelte';
  import { SvelteMap, SvelteSet } from 'svelte/reactivity';
  import * as AlertDialog from '$lib/components/ui/alert-dialog/index.js';
  import * as DropdownMenu from '$lib/components/ui/dropdown-menu/index.js';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { FsChangeBatch, RootInfo, WsScope } from '$lib/ipc/bindings';
  import { targetId, type TabRef, type TabTarget } from '$lib/layout/tabs';
  import { browser, layout, notices, worktrees } from '$lib/stores';
  import { cn } from '$lib/utils';
  import { workspace } from '$lib/workspace';
  import { joinPath, normPath } from '$lib/workspace/agents';
  import { files } from '$lib/workspace/files';
  import { openTarget } from '$lib/workspace/open';
  import { hasTree, isPage } from '$lib/workspace/preview';
  import { refusals } from '$lib/workspace/refused.svelte';
  import {
    canMoveInto,
    duplicateName,
    type Editing,
    flatten,
    type Folder as FolderState,
    join,
    movedPath,
    nameOf,
    nameProblem,
    parentOf,
    rangeBetween,
    type Row,
    sortEntries,
    topmost,
  } from '$lib/workspace/tree';
  import IconButton from '../IconButton.svelte';
  import type { ProjectViewProps } from '../layout/project-views';
  import RefusedFolder from './RefusedFolder.svelte';

  let { projectId, chat }: ProjectViewProps = $props();
  const t = i18n.t;
  const ROW = 24;

  let scope = $derived<WsScope>({ kind: 'project', id: projectId });
  let roots = $state<RootInfo[] | null>(null);
  let failed = $state(false);
  let chosen = $state<string | null>(null);
  const folders = new SvelteMap<string, FolderState>();
  const open = new SvelteSet<string>();
  const selected = new SvelteSet<string>();
  let anchor = $state<string | null>(null);
  let focused = $state<string | null>(null);
  let editing = $state<Editing | null>(null);
  let nameValue = $state('');
  let nameError = $state<string | null>(null);

  // ---- Roots ----

  let chatWorktree = $derived(
    chat?.session.worktreeId ? worktrees.get(chat.session.worktreeId)?.path : undefined,
  );
  let root = $derived.by(() => {
    if (!roots?.length) return null;
    const byPath = (p: string | undefined | null) =>
      roots?.find((r) => r.path.toLowerCase() === p?.toLowerCase());
    return (
      byPath(chosen) ?? byPath(chatWorktree) ?? roots.find((r) => r.kind === 'project') ?? roots[0] ?? null
    );
  });

  async function loadRoots(): Promise<void> {
    const id = projectId;
    roots = null;
    failed = false;
    try {
      const [listed] = await Promise.all([files.roots({ kind: 'project', id }, true), refusals.check(id)]);
      if (projectId === id) roots = listed.filter((r) => !r.isFile);
    } catch {
      if (projectId === id) failed = true;
    }
  }

  $effect(() => {
    void projectId;
    untrack(() => {
      chosen = null;
      void loadRoots();
    });
  });

  // ---- Listing ----

  async function list(path: string, quiet = false): Promise<void> {
    const at = root;
    if (!at) return;
    if (!quiet || !folders.has(path)) folders.set(path, { status: 'loading', entries: [], truncated: false });
    try {
      const listed = await workspace.fsList(at.id, path);
      if (root?.id !== at.id) return;
      folders.set(
        path,
        listed.status === 'ok'
          ? { status: 'ok', entries: sortEntries(listed.data.entries), truncated: listed.data.truncated }
          : { status: 'failed', entries: [], truncated: false },
      );
    } catch {
      folders.set(path, { status: 'failed', entries: [], truncated: false });
    }
  }

  // A new root lists its top level and hears its changes.
  $effect(() => {
    const r = root;
    if (!r) return;
    untrack(() => {
      folders.clear();
      open.clear();
      selected.clear();
      editing = null;
      void list('');
    });
    return files.watch(r, (batch) => onBatch(r, batch));
  });

  /** A change batch re-lists the folders it touched that are on screen. */
  function onBatch(r: RootInfo, batch: FsChangeBatch): void {
    if (root?.id !== r.id) return;
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- a local lookup
    const again = new Set<string>();
    if (batch.rescan) for (const path of folders.keys()) again.add(path);
    for (const c of batch.changes) {
      const parent = parentOf(c.path);
      if (folders.has(parent)) again.add(parent);
      if (c.kind === 'removed' && folders.has(c.path)) {
        folders.delete(c.path);
        open.delete(c.path);
      }
    }
    for (const top of batch.folders)
      for (const path of folders.keys())
        if (top === '' || path === top || path.startsWith(`${top}/`) || path === '') again.add(path);
    for (const path of again) void list(path, true);
  }

  function toggle(path: string): void {
    if (open.has(path)) open.delete(path);
    else {
      open.add(path);
      if (!folders.has(path)) void list(path);
    }
  }

  function collapseAll(): void {
    open.clear();
  }

  let rows = $derived(flatten(folders, open, editing));

  // ---- Windowing ----

  let scroller: HTMLElement | undefined = $state();
  let scrollTop = $state(0);
  let viewHeight = $state(400);
  let first = $derived(Math.max(0, Math.floor(scrollTop / ROW) - 8));
  let last = $derived(Math.min(rows.length, Math.ceil((scrollTop + viewHeight) / ROW) + 8));
  let shown = $derived(rows.slice(first, last));

  function scrollToRow(path: string): void {
    const at = rows.findIndex((r) => r.path === path);
    if (at < 0 || !scroller) return;
    const top = at * ROW;
    if (top < scroller.scrollTop) scroller.scrollTop = top;
    else if (top + ROW > scroller.scrollTop + scroller.clientHeight)
      scroller.scrollTop = top + ROW - scroller.clientHeight;
  }

  // ---- Marks ----

  let edited = $derived(files.edited(projectId));
  const editedOf = (path: string) => (root ? edited.get(normPath(joinPath(root.path, path))) : undefined);
  let dirtyPaths = $derived.by(() => {
    // A local set inside a derived value, not state.
    // eslint-disable-next-line svelte/prefer-svelte-reactivity
    const out = new Set<string>();
    for (const doc of files.docs.values())
      if (doc.isDirty && root && doc.target.base.toLowerCase() === root.path.toLowerCase())
        out.add(doc.target.path.toLowerCase());
    return out;
  });
  let current = $derived.by(() => {
    const target = layout.active.target;
    return target && root && target.base.toLowerCase() === root.path.toLowerCase() ? target.path : null;
  });

  // ---- Opening and selecting ----

  function targetOf(path: string): TabTarget | null {
    return root ? { scope, base: root.path, path } : null;
  }

  function openFile(path: string, keep: boolean): void {
    const target = targetOf(path);
    if (!target) return;
    // W3-06b: images, media, data and texts over the editor's limit open in their viewer.
    const entry = entryAt(path);
    openTarget(target, entry ? { kind: entry.kind, size: entry.size } : null, { keep });
    // A kept file tab (a double click, Enter) takes the focus; a preview leaves it in the tree.
    if (keep) focusEditor(targetId('file', target));
  }

  /** W4-08b: an HTML file in the browser pane, with its scripts, offline. */
  function openInBrowser(path: string): void {
    const target = targetOf(path);
    if (target) browser.openFile(target, nameOf(path));
  }

  /** The tree of a YAML, TOML or XML file (W5-05). */
  function openTree(path: string): void {
    const target = targetOf(path);
    if (target) openTarget(target, null, { asTree: true, keep: true });
  }

  /** Focuses the editor of tab `id` once it is on screen (it may still be loading). */
  function focusEditor(id: string, tries = 40): void {
    const content = document.querySelector<HTMLElement>(`[data-tab-view="${CSS.escape(id)}"] .cm-content`);
    if (content) content.focus();
    else if (tries > 0) setTimeout(() => focusEditor(id, tries - 1), 25);
  }

  function select(path: string, event: MouseEvent | KeyboardEvent | null): void {
    focused = path;
    if (event && 'shiftKey' in event && event.shiftKey && anchor) {
      selected.clear();
      for (const p of rangeBetween(rows, anchor, path)) selected.add(p);
      return;
    }
    if (event && (event.ctrlKey || event.metaKey)) {
      if (selected.has(path)) selected.delete(path);
      else selected.add(path);
      anchor = path;
      return;
    }
    selected.clear();
    selected.add(path);
    anchor = path;
  }

  function entryAt(path: string) {
    return folders.get(parentOf(path))?.entries.find((e) => e.name === nameOf(path)) ?? null;
  }

  function onrowclick(event: MouseEvent, row: Extract<Row, { kind: 'entry' }>): void {
    if (dragMoved) return;
    select(row.path, event);
    if (event.ctrlKey || event.shiftKey) return;
    if (row.entry.isDir) toggle(row.path);
    else openFile(row.path, false);
  }

  /** The selection, or the focused row: what the menu and the keys act on. */
  function targets(): string[] {
    if (selected.size > 0) return topmost([...selected]);
    return focused ? [focused] : [];
  }

  function onkeydown(event: KeyboardEvent): void {
    if (editing) return;
    const entries = rows.filter((r): r is Extract<Row, { kind: 'entry' }> => r.kind === 'entry');
    const at = entries.findIndex((r) => r.path === focused);
    const move = (to: number) => {
      const row = entries[Math.max(0, Math.min(entries.length - 1, to))];
      if (!row) return;
      select(row.path, event.shiftKey ? event : null);
      scrollToRow(row.path);
    };
    const row = entries[at];
    if (event.key === 'ArrowDown') move(at + 1);
    else if (event.key === 'ArrowUp') move(at - 1);
    else if (event.key === 'ArrowRight' && row?.entry.isDir) {
      if (!open.has(row.path)) toggle(row.path);
      else move(at + 1);
    } else if (event.key === 'ArrowLeft' && row) {
      if (row.entry.isDir && open.has(row.path)) toggle(row.path);
      else if (parentOf(row.path)) {
        select(parentOf(row.path), null);
        scrollToRow(parentOf(row.path));
      }
    } else if (event.key === 'Enter' && row) {
      if (row.entry.isDir) toggle(row.path);
      else openFile(row.path, true);
    } else if (event.key === 'F2' && row) startRename(row.path);
    else if (event.key === 'Delete') askDelete();
    else return;
    event.preventDefault();
  }

  // ---- The name box ----

  /** The folder a new entry goes into: the selected folder, a selected file's folder, or the top. */
  function newParent(): string {
    const path = focused ?? [...selected][0] ?? null;
    if (!path) return '';
    return entryAt(path)?.isDir ? path : parentOf(path);
  }

  async function startNew(mode: 'newFile' | 'newFolder', parent = newParent()): Promise<void> {
    if (parent && !open.has(parent)) toggle(parent);
    editing = { mode, parent };
    nameValue = '';
    nameError = null;
    await tick();
    scrollToRow(join(parent, ''));
  }

  async function startRename(path: string): Promise<void> {
    editing = { mode: 'rename', path };
    nameValue = nameOf(path);
    nameError = null;
    await tick();
    scrollToRow(path);
  }

  function focusName(el: HTMLInputElement): void {
    el.focus();
    const dot = el.value.lastIndexOf('.');
    el.setSelectionRange(
      0,
      dot > 0 && editing?.mode === 'rename' && !entryAt(editing.path)?.isDir ? dot : el.value.length,
    );
  }

  function errorText(code: string | null | undefined): string {
    if (code === 'exists') return t('files.exists');
    if (code === 'denied') return t('files.denied');
    if (code === 'tooLarge') return t('files.tooLarge');
    if (code === 'unavailable') return t('files.noBin');
    return t('files.failed');
  }

  async function commitName(): Promise<void> {
    const edit = editing;
    const r = root;
    if (!edit || !r) return;
    const name = nameValue.trim();
    if (edit.mode === 'rename' && name === nameOf(edit.path)) {
      editing = null;
      return;
    }
    const problem = nameProblem(name);
    if (problem === 'empty') {
      editing = null;
      return;
    }
    if (problem) {
      nameError = t('files.nameInvalid');
      return;
    }
    if (edit.mode === 'rename') {
      const to = join(parentOf(edit.path), name);
      const res = await workspace.fsRename(r.id, edit.path, to);
      if (res.status !== 'ok') {
        nameError = errorText(res.error.code);
        return;
      }
      editing = null;
      followMove(edit.path, to);
      void list(parentOf(edit.path), true);
      select(to, null);
      return;
    }
    const path = join(edit.parent, name);
    const res = await workspace.fsCreate(r.id, path, edit.mode === 'newFolder');
    if (res.status !== 'ok') {
      nameError = errorText(res.error.code);
      return;
    }
    editing = null;
    await list(edit.parent, true);
    select(path, null);
    if (edit.mode === 'newFile') openFile(path, true);
  }

  function cancelName(): void {
    editing = null;
    nameError = null;
  }

  // ---- Operations ----

  /** Open tabs (and their buffers) follow a rename or move. */
  function followMove(from: string, to: string): void {
    const r = root;
    if (!r) return;
    for (const tab of [...layout.set.tabs]) {
      if (tab.kind !== 'file' || !tab.target || tab.target.base.toLowerCase() !== r.path.toLowerCase())
        continue;
      const moved = movedPath(tab.target.path, from, to);
      if (moved === null) continue;
      const target = { ...tab.target, path: moved };
      const next: TabRef = { ...tab, id: targetId('file', target), title: nameOf(moved), target };
      layout.retarget(tab.id, next);
      files.retarget(tab.id, next);
    }
    for (const path of [...open]) {
      const moved = movedPath(path, from, to);
      if (moved !== null) {
        open.delete(path);
        open.add(moved);
        folders.delete(path);
      }
    }
  }

  async function duplicate(path: string): Promise<void> {
    const r = root;
    if (!r) return;
    const taken = new Set(folders.get(parentOf(path))?.entries.map((e) => e.name) ?? []);
    const to = join(parentOf(path), duplicateName(nameOf(path), taken));
    const res = await workspace.fsCopy(r.id, path, to);
    if (res.status !== 'ok') {
      notices.push('error', errorText(res.error.code));
      return;
    }
    await list(parentOf(path), true);
    select(to, null);
  }

  async function copyText(text: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // No clipboard (a denied permission): nothing to do.
    }
  }

  function reveal(path: string): void {
    if (!root) return;
    void workspace.openExternal(root.id, path, 'explorer', null, null);
  }

  // Delete: a confirm, then one Recycle Bin operation for the whole selection.
  let deleting = $state<string[] | null>(null);

  function askDelete(paths = targets()): void {
    if (paths.length > 0) deleting = paths;
  }

  async function confirmDelete(): Promise<void> {
    const paths = deleting;
    const r = root;
    deleting = null;
    if (!paths || !r) return;
    const res = await workspace.fsTrash(r.id, paths);
    if (res.status !== 'ok') {
      notices.push('error', errorText(res.error.code));
      return;
    }
    // Clean tabs of what went close; a tab with unsaved edits stays (its banner says the
    // file is gone, and a save writes it again).
    const close: string[] = [];
    for (const tab of layout.set.tabs) {
      if (tab.kind !== 'file' || !tab.target || tab.target.base.toLowerCase() !== r.path.toLowerCase())
        continue;
      if (paths.some((p) => movedPath(tab.target?.path ?? '', p, p) !== null) && !files.isDirty(tab.id))
        close.push(tab.id);
    }
    if (close.length) layout.forceClose(close);
    selected.clear();
    for (const parent of new Set(paths.map(parentOf))) void list(parent, true);
  }

  // Drag to move: a press that travels 6 px starts it; dropping on a folder asks first.
  let drag = $state<{ paths: string[]; x: number; y: number; over: string | null; active: boolean } | null>(
    null,
  );
  let dragMoved = false;
  let moving = $state<{ paths: string[]; folder: string } | null>(null);

  function onpointerdown(event: PointerEvent, row: Extract<Row, { kind: 'entry' }>): void {
    if (event.button !== 0 || editing) return;
    dragMoved = false;
    const paths = selected.has(row.path) ? topmost([...selected]) : [row.path];
    drag = { paths, x: event.clientX, y: event.clientY, over: null, active: false };
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  }

  function onpointermove(event: PointerEvent): void {
    if (!drag) return;
    if (!drag.active && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 6) return;
    drag.active = true;
    dragMoved = true;
    const el = document
      .elementsFromPoint(event.clientX, event.clientY)
      .map((e) => (e as HTMLElement).closest<HTMLElement>('[data-file-row],[data-tree-top]'))
      .find(Boolean);
    let over: string | null = null;
    if (el?.dataset.treeTop !== undefined) over = '';
    else if (el?.dataset.fileRow !== undefined) {
      const path = el.dataset.fileRow;
      over = entryAt(path)?.isDir ? path : parentOf(path);
    }
    drag.over = over !== null && canMoveInto(drag.paths, over) ? over : null;
  }

  function onpointerup(): void {
    const d = drag;
    drag = null;
    if (d?.active && d.over !== null) moving = { paths: d.paths, folder: d.over };
    // A click right after a drag is not a click.
    setTimeout(() => (dragMoved = false), 0);
  }

  async function confirmMove(): Promise<void> {
    const m = moving;
    const r = root;
    moving = null;
    if (!m || !r) return;
    for (const from of m.paths) {
      const to = join(m.folder, nameOf(from));
      const res = await workspace.fsRename(r.id, from, to);
      if (res.status !== 'ok') {
        notices.push('error', errorText(res.error.code));
        break;
      }
      followMove(from, to);
    }
    for (const parent of new Set([...m.paths.map(parentOf), m.folder])) void list(parent, true);
    if (m.folder && !open.has(m.folder)) toggle(m.folder);
  }

  // ---- The row menu ----

  let menuOpen = $state(false);
  let menuAnchor = $state<HTMLElement | null>(null);
  let menuPaths = $state<string[]>([]);

  function openMenu(event: MouseEvent, path: string | null): void {
    event.preventDefault();
    if (path && !selected.has(path)) select(path, null);
    menuPaths = path ? targets() : [];
    menuAnchor = event.currentTarget as HTMLElement;
    menuOpen = true;
    // W4-08b: whether an HTML file can open in the browser pane (nothing starts).
    if (path && isPage(path)) void browser.ensure();
  }

  let menuOne = $derived(menuPaths.length === 1 ? menuPaths[0] : undefined);
  let menuIsDir = $derived(menuOne !== undefined && !!entryAt(menuOne)?.isDir);
  const fullPath = (path: string) => (root ? joinPath(root.path, path) : path);
</script>

{#snippet rowView(row: Row)}
  {#if row.kind === 'note'}
    <div class="flex h-6 items-center text-[12px] text-faint" style:padding-left="{10 + row.depth * 14}px">
      {row.note === 'loading'
        ? t('layout.files.loading')
        : row.note === 'failed'
          ? t('layout.files.failed')
          : row.note === 'truncated'
            ? t('layout.files.truncated')
            : t('layout.files.empty')}
    </div>
  {:else if row.kind === 'edit'}
    {@const isFolder =
      editing?.mode === 'newFolder' || (editing?.mode === 'rename' && !!entryAt(editing.path)?.isDir)}
    <div
      class="relative flex h-6 items-center gap-1.5 pr-2"
      style:padding-left="{8 + row.depth * 14}px"
      data-name-box
    >
      {#if isFolder}
        <Folder class="ml-[18px] size-3.5 shrink-0 text-faint" />
      {:else}
        <FileText class="ml-[18px] size-3.5 shrink-0 text-faint" />
      {/if}
      <input
        class={cn(
          'h-5 min-w-0 flex-1 rounded-[4px] border bg-input px-1.5 text-[12.5px] text-foreground outline-none',
          nameError ? 'border-[var(--state-error)]' : 'border-border-strong focus:border-ring',
        )}
        aria-label={t('files.nameLabel')}
        aria-invalid={nameError !== null}
        bind:value={nameValue}
        use:focusName
        oninput={() => (nameError = null)}
        onkeydown={(e) => {
          e.stopPropagation();
          if (e.key === 'Enter') void commitName();
          else if (e.key === 'Escape') cancelName();
        }}
        onblur={() => {
          if (!nameError) void commitName();
        }}
      />
    </div>
    {#if nameError}
      <p
        class="absolute z-10 mx-2 rounded-md border border-border-strong bg-popover px-2 py-1 text-[11.5px] text-popover-foreground shadow"
        style:margin-left="{22 + row.depth * 14}px"
        role="alert"
      >
        {nameError}
      </p>
    {/if}
  {:else}
    {@const entry = row.entry}
    {@const by = entry.isDir ? undefined : editedOf(row.path)}
    {@const dirty = dirtyPaths.has(row.path.toLowerCase())}
    <button
      type="button"
      role="treeitem"
      aria-level={row.depth + 1}
      aria-selected={selected.has(row.path)}
      aria-expanded={entry.isDir ? open.has(row.path) : undefined}
      tabindex={focused === row.path || (!focused && row === rows[0]) ? 0 : -1}
      class={cn(
        'relative flex h-6 w-full items-center gap-1.5 rounded-md pr-2 text-left text-[12.5px] text-body hover:bg-hover',
        selected.has(row.path) && 'bg-selected text-foreground',
        current === row.path && !selected.has(row.path) && 'bg-hover text-foreground',
        (entry.ignored || entry.hidden) && 'opacity-50',
        drag?.active && drag.over === row.path && 'bg-selected ring-1 ring-ring',
      )}
      style:padding-left="{8 + row.depth * 14}px"
      title={row.path}
      onclick={(e) => onrowclick(e, row)}
      ondblclick={() => {
        if (!entry.isDir) openFile(row.path, true);
      }}
      oncontextmenu={(e) => openMenu(e, row.path)}
      onpointerdown={(e) => onpointerdown(e, row)}
      {onpointermove}
      {onpointerup}
      onpointercancel={onpointerup}
      data-file-row={row.path}
    >
      {#each Array.from({ length: row.depth }, (_, d) => d) as d (d)}
        <span class="absolute inset-y-0 w-px bg-border" style:left="{15 + d * 14}px" aria-hidden="true"
        ></span>
      {/each}
      {#if entry.isDir}
        {#if open.has(row.path)}
          <ChevronDown class="size-3.5 shrink-0 text-faint" />
        {:else}
          <ChevronRight class="size-3.5 shrink-0 text-faint" />
        {/if}
      {:else}
        <FileText class="ml-[18px] size-3.5 shrink-0 text-faint" />
      {/if}
      <span class={cn('min-w-0 flex-1 truncate', by && 'text-foreground')}>{entry.name}</span>
      {#if entry.link}
        <span title={entry.link === 'junction' ? t('files.junction') : t('files.symlink')} data-link-badge>
          <Link2 class="size-3 text-faint" />
        </span>
      {/if}
      {#if by}
        <span title={t('editor.editedBy', { chat: by.title })} data-file-edited>
          <Bot class="size-3 text-muted-foreground" />
        </span>
      {/if}
      {#if dirty}
        <span class="size-1.5 shrink-0 rounded-full bg-foreground/80" title={t('layout.tab.unsaved')}></span>
      {/if}
    </button>
  {/if}
{/snippet}

<div class="flex min-h-0 flex-1 flex-col" data-files-view data-file-tree>
  <div class="flex h-8 shrink-0 items-center gap-1 pr-1.5 pl-3 text-[12px]">
    {#if root && roots && roots.length > 1}
      <DropdownMenu.Root>
        <DropdownMenu.Trigger>
          {#snippet child({ props })}
            <button
              type="button"
              {...props}
              class="flex min-w-0 items-center gap-1 text-muted-foreground hover:text-foreground"
              aria-label={t('layout.files.root')}
            >
              <span class="truncate">{root.path}</span>
              <ChevronDown class="size-3 shrink-0 text-faint" />
            </button>
          {/snippet}
        </DropdownMenu.Trigger>
        <DropdownMenu.Content align="start" class="w-72">
          {#each roots as option (option.id)}
            <DropdownMenu.Item onSelect={() => (chosen = option.path)}>
              <FolderGit2 /><span class="truncate">{option.path}</span>
            </DropdownMenu.Item>
          {/each}
        </DropdownMenu.Content>
      </DropdownMenu.Root>
    {:else if root}
      <span class="min-w-0 truncate text-muted-foreground" title={root.path}>{root.path}</span>
    {/if}
    <span class="ml-auto flex shrink-0 items-center">
      <IconButton
        label={t('files.newFile')}
        size="icon-xs"
        disabled={!root}
        onclick={() => void startNew('newFile')}
      >
        <FilePlus />
      </IconButton>
      <IconButton
        label={t('files.newFolder')}
        size="icon-xs"
        disabled={!root}
        onclick={() => void startNew('newFolder')}
      >
        <FolderPlus />
      </IconButton>
      <IconButton label={t('files.collapse')} size="icon-xs" disabled={!root} onclick={collapseAll}>
        <ChevronsDownUp />
      </IconButton>
      <IconButton label={t('layout.files.refresh')} size="icon-xs" onclick={() => void loadRoots()}>
        <RefreshCw />
      </IconButton>
    </span>
  </div>

  <RefusedFolder reason={refusals.of(projectId)} />
  {#if failed}
    <p class="px-3 py-2 text-[12.5px] text-muted-foreground">{t('layout.files.failed')}</p>
  {:else if roots && !root}
    {#if !refusals.of(projectId)}
      <p class="px-3 py-2 text-[12.5px] text-muted-foreground">{t('layout.files.empty')}</p>
    {/if}
  {:else if root}
    <div
      bind:this={scroller}
      bind:clientHeight={viewHeight}
      class="min-h-0 flex-1 overflow-auto px-2 pb-3 outline-none"
      role="tree"
      tabindex="-1"
      aria-label={root.path}
      aria-multiselectable="true"
      onscroll={() => (scrollTop = scroller?.scrollTop ?? 0)}
      {onkeydown}
      oncontextmenu={(e) => {
        if (e.target === e.currentTarget) openMenu(e, null);
      }}
      data-tree-top
    >
      <div class="relative" style:height="{rows.length * ROW}px">
        <div class="absolute inset-x-0" style:top="{first * ROW}px">
          {#each shown as row (row.path)}
            {@render rowView(row)}
          {/each}
        </div>
      </div>
    </div>
  {:else}
    <p class="px-3 py-2 text-[12px] text-faint">{t('layout.files.loading')}</p>
  {/if}
</div>

<DropdownMenu.Root bind:open={menuOpen}>
  <DropdownMenu.Content customAnchor={menuAnchor} align="start" class="w-56">
    {#if menuOne && !menuIsDir}
      <DropdownMenu.Item onSelect={() => openFile(menuOne ?? '', false)}>{t('files.open')}</DropdownMenu.Item>
      {#if hasTree(menuOne, entryAt(menuOne)?.size)}
        <DropdownMenu.Item onSelect={() => openTree(menuOne ?? '')}>
          {t('preview.tree.open')}
        </DropdownMenu.Item>
      {/if}
      <DropdownMenu.Item onSelect={() => openFile(menuOne ?? '', true)}>
        {t('files.openKeep')}
      </DropdownMenu.Item>
      {#if isPage(menuOne) && browser.available}
        <DropdownMenu.Item onSelect={() => openInBrowser(menuOne ?? '')} data-file-browser>
          {t('browser.openFile')}
        </DropdownMenu.Item>
      {/if}
      <DropdownMenu.Separator />
    {/if}
    <DropdownMenu.Item
      onSelect={() =>
        void startNew('newFile', menuOne && menuIsDir ? menuOne : menuOne ? parentOf(menuOne) : '')}
    >
      {t('files.newFile')}
    </DropdownMenu.Item>
    <DropdownMenu.Item
      onSelect={() =>
        void startNew('newFolder', menuOne && menuIsDir ? menuOne : menuOne ? parentOf(menuOne) : '')}
    >
      {t('files.newFolder')}
    </DropdownMenu.Item>
    {#if menuPaths.length > 0}
      <DropdownMenu.Separator />
      {#if menuOne}
        <DropdownMenu.Item onSelect={() => void startRename(menuOne ?? '')}>
          {t('files.rename')}<DropdownMenu.Shortcut>F2</DropdownMenu.Shortcut>
        </DropdownMenu.Item>
        {#if !menuIsDir}
          <DropdownMenu.Item onSelect={() => void duplicate(menuOne ?? '')}>
            {t('files.duplicate')}
          </DropdownMenu.Item>
        {/if}
      {/if}
      <DropdownMenu.Item variant="destructive" onSelect={() => askDelete(menuPaths)}>
        {t('files.delete')}<DropdownMenu.Shortcut>Del</DropdownMenu.Shortcut>
      </DropdownMenu.Item>
      <DropdownMenu.Separator />
      <DropdownMenu.Item onSelect={() => void copyText(menuPaths.map(fullPath).join('\r\n'))}>
        {t('files.copyPath')}
      </DropdownMenu.Item>
      <DropdownMenu.Item onSelect={() => void copyText(menuPaths.join('\r\n'))}>
        {t('files.copyRelative')}
      </DropdownMenu.Item>
      {#if menuOne}
        <DropdownMenu.Item onSelect={() => reveal(menuOne ?? '')}>{t('files.reveal')}</DropdownMenu.Item>
      {/if}
    {/if}
  </DropdownMenu.Content>
</DropdownMenu.Root>

<AlertDialog.Root
  open={deleting !== null}
  onOpenChange={(next) => {
    if (!next) deleting = null;
  }}
>
  <AlertDialog.Content>
    <AlertDialog.Header>
      <AlertDialog.Title>{t('files.deleteTitle')}</AlertDialog.Title>
      <AlertDialog.Description>
        {#if deleting?.length === 1}
          {t('files.deleteOne', { name: nameOf(deleting[0] ?? '') })}
        {:else if deleting}
          {t('files.deleteMany', { count: deleting.length })}
        {/if}
      </AlertDialog.Description>
    </AlertDialog.Header>
    <AlertDialog.Footer>
      <AlertDialog.Cancel>{t('common.cancel')}</AlertDialog.Cancel>
      <AlertDialog.Action variant="destructive" onclick={() => void confirmDelete()}>
        {t('files.deleteConfirm')}
      </AlertDialog.Action>
    </AlertDialog.Footer>
  </AlertDialog.Content>
</AlertDialog.Root>

<AlertDialog.Root
  open={moving !== null}
  onOpenChange={(next) => {
    if (!next) moving = null;
  }}
>
  <AlertDialog.Content>
    <AlertDialog.Header>
      <AlertDialog.Title>{t('files.moveTitle')}</AlertDialog.Title>
      <AlertDialog.Description>
        {#if moving}
          {@const folder = moving.folder ? nameOf(moving.folder) : t('files.rootFolder')}
          {moving.paths.length === 1
            ? t('files.moveOne', { name: nameOf(moving.paths[0] ?? ''), folder })
            : t('files.moveMany', { count: moving.paths.length, folder })}
        {/if}
      </AlertDialog.Description>
    </AlertDialog.Header>
    <AlertDialog.Footer>
      <AlertDialog.Cancel>{t('common.cancel')}</AlertDialog.Cancel>
      <AlertDialog.Action onclick={() => void confirmMove()}>{t('files.moveConfirm')}</AlertDialog.Action>
    </AlertDialog.Footer>
  </AlertDialog.Content>
</AlertDialog.Root>
