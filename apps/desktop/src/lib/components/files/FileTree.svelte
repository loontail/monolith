<script lang="ts">
  // The tree of the Files panel: a folder of the project as a lazy, windowed
  // tree with Git's marks. Folders fold, a click opens a file as a preview tab and leaves the focus
  // here, a double click or Enter keeps it and goes to its text. The file of the active tab shows
  // (its folders open) while the tree does not have the focus. Links are listed, never followed;
  // protected files are never listed (the core leaves them out); deleted files git still tracks stand
  // as ghosts that open their Diff.
  //
  // File operations run on the user's click or key only, each through the core's guard: New file,
  // New folder, Rename (F2), Duplicate, Delete (to the Recycle Bin, after a question), drag to move
  // (after a question), the paths, Show in Explorer, Add to message (the open chat's draft; nothing is
  // sent), Compress (a new archive beside them). Open tabs follow a rename or a move; clean tabs of
  // deleted files close.
  //
  // Archives: entries dragged from an archive's tree onto a folder here are extracted into it (its
  // row spins meanwhile); rows dragged onto a writable archive's tree are added to it. A taken name
  // is asked about next to the folder.
  import { tick, untrack } from 'svelte';
  import { visibleText } from '$lib/cards/visibleText';
  import { mention, mentionPath } from '$lib/chat/mentions';
  import {
    Button,
    ConfirmDialog,
    ContextMenu,
    EmptyState,
    ErrorState,
    Spinner,
    Tip,
    TreeRow,
    type TreeRowProps,
  } from '$lib/components/ui';
  import { Link2 } from '$lib/components/ui/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { RootInfo, WsScope } from '$lib/ipc/bindings';
  import { hasPanels, targetId, type TabRef, type TabTarget } from '$lib/layout/strip';
  import { app, layout, notices, sessions } from '$lib/stores';
  import type { CreateFormat } from '$lib/ipc/bindings';
  import { workspace } from '$lib/workspace';
  import { joinPath } from '$lib/workspace/agents';
  import { archiveDrag, type DragSource } from '$lib/workspace/archiveDrag.svelte';
  import { archiveOps } from '$lib/workspace/archiveOps.svelte';
  import { archiveStem } from '$lib/workspace/archives';
  import { editorFocus } from '$lib/workspace/editorFocus.svelte';
  import { copyText } from '$lib/workspace/external';
  import { files } from '$lib/workspace/files';
  import { filesPanel } from '$lib/workspace/filesPanel.svelte';
  import { defaultMode, modesOf, openFile } from '$lib/workspace/open';
  import {
    canMoveInto,
    duplicateName,
    type Editing,
    flatten,
    isViewOnly,
    join,
    movedPath,
    nameOf,
    nameProblem,
    parentOf,
    rangeBetween,
    type Row,
    siblingsOf,
    topmost,
    type TreeEntry,
    typeAhead,
  } from '$lib/workspace/tree';
  import { type Marks, markOf } from '$lib/workspace/treeMarks';
  import type { TreeState } from '$lib/workspace/treeState.svelte';
  import ArchiveQuestion from './ArchiveQuestion.svelte';
  import NameBox from './NameBox.svelte';
  import TreeMenu, { type TreeMenuActions, type TreeMenuTarget } from './TreeMenu.svelte';

  interface Props {
    tree: TreeState;
    root: RootInfo;
    scope: WsScope;
    marks: Marks;
    /** Find in a folder of the tree. */
    onfind: (folder: string) => void;
  }

  let { tree, root, scope, marks, onfind }: Props = $props();
  const t = i18n.t;
  const ROW = 28;
  /** Rows drawn above and below the window. */
  const MORE = 8;
  /** "Reading the folder" waits this long. */
  const SLOW_MS = 150;
  /** Letters typed within this long are one name. */
  const TYPED_MS = 700;

  // ---- Rows ----

  let editing = $state<Editing | null>(null);
  let nameValue = $state('');
  let nameError = $state<string | null>(null);

  let ghosts = $derived((folder: string) => (marks.empty ? [] : marks.ghosts(markOf(root.path, folder))));
  let rows = $derived(flatten(tree.folders, tree.open, editing, ghosts));
  let top = $derived(tree.folders.get(''));
  let entries = $derived(rows.filter((r): r is Extract<Row, { kind: 'entry' }> => r.kind === 'entry'));

  let dirty = $derived.by(() => {
    // A local set inside a derived value, not state.
    // eslint-disable-next-line svelte/prefer-svelte-reactivity
    const out = new Set<string>();
    for (const doc of files.docs.values())
      if (doc.isDirty && doc.target.base.toLowerCase() === root.path.toLowerCase())
        out.add(doc.target.path.toLowerCase());
    return out;
  });

  // The first read says so only when it is slow.
  let slow = $state(false);
  $effect(() => {
    if (top?.status !== 'loading') return;
    slow = false;
    const timer = setTimeout(() => (slow = true), SLOW_MS);
    return () => clearTimeout(timer);
  });

  // ---- Windowing ----

  let frame: HTMLElement | null = $state(null);
  let scroller: HTMLElement | null = $state(null);
  let scrollTop = $state(0);
  let viewHeight = $state(600);
  let first = $derived(Math.max(0, Math.floor(scrollTop / ROW) - MORE));
  let last = $derived(Math.min(rows.length, Math.ceil((scrollTop + viewHeight) / ROW) + MORE));
  /** The rows in the window, and the focused one wherever it is: the keys always find it. */
  let shown = $derived.by(() => {
    const out = rows.slice(first, last).map((row, i) => ({ row, at: first + i }));
    const focused = tree.focused;
    const at = focused === null ? -1 : rows.findIndex((r) => r.path === focused);
    if (at >= 0 && (at < first || at >= last)) out.push({ row: rows[at] as Row, at });
    return out;
  });

  // The scroll it had comes back with it.
  $effect(() => {
    const el = scroller;
    if (!el) return;
    untrack(() => {
      el.scrollTop = tree.scrollTop;
      scrollTop = el.scrollTop;
    });
  });

  function onscroll(): void {
    scrollTop = scroller?.scrollTop ?? 0;
    tree.scrolled(scrollTop);
  }

  function scrollToRow(path: string): void {
    const at = rows.findIndex((r) => r.path === path);
    const el = scroller;
    if (at < 0 || !el) return;
    const y = at * ROW;
    if (y < el.scrollTop) el.scrollTop = y;
    else if (y + ROW > el.scrollTop + el.clientHeight) el.scrollTop = y + ROW - el.clientHeight;
  }

  /** The DOM focus follows the tree's. */
  async function focusRow(path: string): Promise<void> {
    tree.focused = path;
    scrollToRow(path);
    await tick();
    scroller
      ?.querySelector<HTMLElement>(`[data-file-row="${CSS.escape(path)}"]`)
      ?.focus({ preventScroll: true });
  }

  // ---- The active tab's file, and a folder its header asked for ----

  const here = (base: string) => base.toLowerCase() === root.path.toLowerCase();

  $effect(() => {
    const target = layout.active.kind === 'file' ? layout.active.target : undefined;
    if (!target?.path || !here(target.base)) return;
    const path = target.path;
    untrack(() => {
      // The folder asked for goes first.
      if (
        scroller?.contains(document.activeElement) ||
        (filesPanel.revealing && here(filesPanel.revealing.base))
      )
        return;
      void tree.reveal(path).then(async () => {
        tree.selected.clear();
        tree.selected.add(path);
        tree.anchor = path;
        tree.focused = path;
        await tick();
        scrollToRow(path);
      });
    });
  });

  // A file or folder the panel was asked to show (a file header's folder, the media viewer's "Show in
  // Files"): its folders open (a folder itself too), it is selected and takes the focus. The tree of
  // its root takes it; an ask of more than a moment ago is dropped, so that no tree shown later jumps.
  const REVEAL_MS = 5000;
  $effect(() => {
    const asked = filesPanel.revealing;
    if (!asked || !here(asked.base)) return;
    const path = asked.path;
    untrack(() => {
      filesPanel.revealing = null;
      if (Date.now() - asked.at > REVEAL_MS) return;
      if (path === '') {
        if (scroller) scroller.scrollTop = 0;
        tree.scrolled(0);
        return;
      }
      void tree.reveal(path).then(async () => {
        if (asked.folder) tree.expand(path);
        tree.selected.clear();
        tree.selected.add(path);
        tree.anchor = path;
        await tick();
        await focusRow(path);
      });
    });
  });

  // ---- A drop place for archives ----

  $effect(() => {
    const key = root.path.toLowerCase();
    archiveDrag.trees.set(key, root);
    return () => {
      if (archiveDrag.trees.get(key) === root) archiveDrag.trees.delete(key);
    };
  });

  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  /** The folder an archive's entries would go into, while they are dragged over this tree. */
  let dropFolder = $derived.by(() => {
    const over = archiveDrag.current?.over;
    return over?.kind === 'files' && same(over.base, root.path) ? over.folder : null;
  });
  /** The folder being written into. */
  let writing = $derived(
    archiveOps.busy && same(archiveOps.busy.base, root.path) ? archiveOps.busy.path : null,
  );
  /** The question of an archive operation, asked next to its folder here. */
  let question = $derived(
    archiveOps.question?.place.kind === 'files' && same(archiveOps.question.place.base, root.path)
      ? archiveOps.question
      : null,
  );
  /** Where the question stands: under its folder's row, inside the view. */
  let questionTop = $derived.by(() => {
    if (!question) return 0;
    const at = question.folder ? rows.findIndex((r) => r.path === question.folder) : -1;
    const y = (at + 1) * ROW - scrollTop + 4;
    return Math.max(4, Math.min(y, viewHeight - 160));
  });
  $effect(() => {
    if (question && !question.folder) return;
    if (question?.folder && !tree.open.has(question.folder)) tree.expand(question.folder);
  });

  // ---- Opening and selecting ----

  const targetOf = (path: string): TabTarget => ({ scope, base: root.path, path });

  function entryAt(path: string): TreeEntry | null {
    return tree.folders.get(parentOf(path))?.entries.find((e) => e.name === nameOf(path)) ?? null;
  }

  /** The letter a row's name is coloured by: of git's changes, or of a file gone from the disk. */
  function statusOf(entry: TreeEntry, path: string): TreeRowProps['status'] {
    const at = markOf(root.path, path);
    if (entry.isDir) {
      const mark = marks.empty ? null : marks.folder(at);
      return mark === 'added' ? 'A' : mark ? 'M' : null;
    }
    return entry.ghost ? 'D' : marks.empty ? null : marks.letter(at);
  }

  function statOf(path: string) {
    const entry = entryAt(path);
    return entry ? { kind: entry.kind, size: entry.size } : null;
  }

  function open(path: string, how: 'preview' | 'keep' | 'background'): void {
    const row = entries.find((r) => r.path === path);
    if (row?.entry.ghost) {
      openFile(targetOf(path), null, {
        mode: 'diff',
        keep: how !== 'preview',
        background: how === 'background',
      });
      return;
    }
    openFile(targetOf(path), statOf(path), {
      keep: how !== 'preview',
      background: how === 'background',
      focus: how === 'keep' ? 'editor' : 'none',
    });
  }

  /** It has text, and opens in something else. */
  function opensElse(path: string): boolean {
    const stat = statOf(path);
    return modesOf(nameOf(path), stat).includes('edit') && defaultMode(nameOf(path), stat, false) !== 'edit';
  }

  function select(
    path: string,
    event: { shiftKey?: boolean; ctrlKey?: boolean; metaKey?: boolean } | null,
  ): void {
    tree.focused = path;
    if (event?.shiftKey && tree.anchor) {
      tree.selected.clear();
      for (const p of rangeBetween(rows, tree.anchor, path)) tree.selected.add(p);
      return;
    }
    if (event?.ctrlKey || event?.metaKey) {
      if (tree.selected.has(path)) tree.selected.delete(path);
      else tree.selected.add(path);
      tree.anchor = path;
      return;
    }
    tree.selected.clear();
    tree.selected.add(path);
    tree.anchor = path;
  }

  /** The selection, or the focused row: what the menu and the keys act on. */
  function targets(): string[] {
    if (tree.selected.size > 0) return topmost([...tree.selected]);
    return tree.focused ? [tree.focused] : [];
  }

  function onrowclick(event: MouseEvent, row: Extract<Row, { kind: 'entry' }>): void {
    if (dragMoved) return;
    select(row.path, event);
    if (event.ctrlKey || event.shiftKey || event.metaKey) return;
    if (row.entry.isDir) tree.toggle(row.path);
    else open(row.path, 'preview');
  }

  // ---- Keys ----

  let typed = '';
  let typedAt = 0;

  function onkeydown(event: KeyboardEvent): void {
    if (editing || event.defaultPrevented) return;
    const at = entries.findIndex((r) => r.path === tree.focused);
    const row = entries[at];
    const page = Math.max(1, Math.floor((scroller?.clientHeight ?? ROW) / ROW) - 1);
    const move = (to: number) => {
      const next = entries[Math.max(0, Math.min(entries.length - 1, to))];
      if (!next) return;
      select(next.path, event.shiftKey ? event : null);
      void focusRow(next.path);
    };
    const ctrl = event.ctrlKey || event.metaKey;
    if (event.key === 'ArrowDown') move(at + 1);
    else if (event.key === 'ArrowUp') move(at < 0 ? 0 : at - 1);
    else if (event.key === 'Home') move(0);
    else if (event.key === 'End') move(entries.length - 1);
    else if (event.key === 'PageDown') move(at + page);
    else if (event.key === 'PageUp') move(at - page);
    else if (event.key === 'ArrowRight' && row?.entry.isDir) {
      if (!tree.open.has(row.path)) tree.expand(row.path);
      else move(at + 1);
    } else if (event.key === 'ArrowLeft' && row) {
      if (row.entry.isDir && tree.open.has(row.path)) tree.toggle(row.path);
      else if (parentOf(row.path)) {
        select(parentOf(row.path), null);
        void focusRow(parentOf(row.path));
      }
    } else if (event.key === 'Enter' && row) {
      if (row.entry.isDir) tree.toggle(row.path);
      else open(row.path, 'keep');
    } else if (event.key === ' ' && row) {
      if (row.entry.isDir) tree.toggle(row.path);
      else open(row.path, 'preview');
    } else if (event.key === 'F2' && row && !row.entry.ghost) {
      if (!isViewOnly(row.path)) void startRename(row.path);
    } else if (event.key === 'Delete') askDelete();
    else if (event.key === 'F5') tree.refresh();
    else if (ctrl && event.code === 'KeyA' && row) {
      tree.selected.clear();
      for (const p of siblingsOf(rows, row.path)) tree.selected.add(p);
    } else if (ctrl && event.code === 'KeyC' && !event.shiftKey) copyPaths(targets(), false);
    else if (event.key.length === 1 && !ctrl && !event.altKey && event.key !== ' ') {
      const now = Date.now();
      typed = now - typedAt > TYPED_MS ? event.key : typed + event.key;
      typedAt = now;
      const found = typeAhead(rows, tree.focused, typed);
      if (found) {
        select(found, null);
        void focusRow(found);
      }
    } else return;
    event.preventDefault();
    event.stopPropagation();
  }

  /** The tree's one stop for Tab: its focused row. */
  function onfocusin(event: FocusEvent): void {
    inside = true;
    // The name box takes the focus back itself.
    if (event.target !== scroller || editing) return;
    const path =
      tree.focused && entries.some((r) => r.path === tree.focused) ? tree.focused : entries[0]?.path;
    if (path) void focusRow(path);
  }

  function onfocusout(event: FocusEvent): void {
    // Away from the tree (its menu or a question of it is not away).
    const next = event.relatedTarget;
    if (next instanceof Element && !scroller?.contains(next) && !next.closest('[data-overlay]'))
      inside = false;
  }

  // ---- The focus outlives its row ----

  /** The tree had the focus last. */
  let inside = false;
  /** The focused row, and where it stands among the rows. */
  let held: { path: string; at: number } | null = null;

  // The focused row went (deleted or moved, here or by another program): the focus, which went with
  // it, goes on to the row in its place, unless the user put it somewhere else meanwhile.
  $effect(() => {
    const list = entries;
    const path = tree.focused;
    untrack(() => {
      const at = path === null ? -1 : list.findIndex((r) => r.path === path);
      const was = held;
      held = path === null || at < 0 ? null : { path, at };
      if (!was || was.path !== path || at >= 0 || !inside) return;
      void tick().then(() => {
        const now = document.activeElement;
        if (now && now !== document.body && now !== scroller) return;
        const next = entries[Math.min(was.at, entries.length - 1)];
        if (!next) return;
        select(next.path, null);
        void focusRow(next.path);
      });
    });
  });

  // ---- The name box ----

  /** The folder a new entry goes into: the focused folder, a focused file's folder, or the top. */
  function newParent(): string {
    const path = tree.focused;
    if (!path) return '';
    return entryAt(path)?.isDir ? path : parentOf(path);
  }

  async function startNew(mode: 'newFile' | 'newFolder', parent = newParent()): Promise<void> {
    if (parent && !tree.open.has(parent)) tree.expand(parent);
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

  function errorText(code: string | null | undefined): string {
    if (code === 'exists') return t('files.exists');
    if (code === 'denied') return t('files.denied');
    if (code === 'tooLarge') return t('files.tooLarge');
    if (code === 'unavailable') return t('files.noBin');
    return t('files.failed');
  }

  let committing = false;

  async function commitName(raw: string, leaving: boolean): Promise<void> {
    const edit = editing;
    if (!edit || committing) return;
    const name = raw.trim();
    if (edit.mode === 'rename' && name === nameOf(edit.path)) {
      editing = null;
      return;
    }
    const problem = nameProblem(name);
    if (problem === 'empty' || (problem && leaving)) {
      editing = null;
      nameError = null;
      return;
    }
    if (problem) {
      nameError = t('files.nameInvalid');
      return;
    }
    committing = true;
    try {
      if (edit.mode === 'rename') {
        const to = join(parentOf(edit.path), name);
        const r = await workspace.fsRename(root.id, edit.path, to);
        if (r.status !== 'ok') {
          if (leaving) {
            editing = null;
            notices.push('error', errorText(r.error.code));
          } else nameError = errorText(r.error.code);
          return;
        }
        editing = null;
        followMove(edit.path, to);
        void tree.list(parentOf(edit.path), true);
        select(to, null);
        void focusRow(to);
        return;
      }
      const path = join(edit.parent, name);
      const r = await workspace.fsCreate(root.id, path, edit.mode === 'newFolder');
      if (r.status !== 'ok') {
        if (leaving) {
          editing = null;
          notices.push('error', errorText(r.error.code));
        } else nameError = errorText(r.error.code);
        return;
      }
      editing = null;
      await tree.list(edit.parent, true);
      select(path, null);
      if (edit.mode === 'newFile') open(path, 'keep');
      else void focusRow(path);
    } finally {
      committing = false;
    }
  }

  function cancelName(): void {
    editing = null;
    nameError = null;
    if (tree.focused) void focusRow(tree.focused);
  }

  // ---- Operations ----

  /** Open tabs (and their buffers) follow a rename or move, in every mode and every project's tabs. */
  function followMove(from: string, to: string): void {
    for (const tab of [...layout.allTabs]) {
      if (tab.kind !== 'file' || !tab.target || tab.target.base.toLowerCase() !== root.path.toLowerCase())
        continue;
      const moved = movedPath(tab.target.path, from, to);
      if (moved === null) continue;
      const target = { ...tab.target, path: moved };
      const next: TabRef = { ...tab, id: targetId('file', target), title: nameOf(moved), target };
      layout.retarget(tab.id, next);
      files.retarget(tab.id, next);
    }
    tree.moved(from, to);
  }

  async function duplicate(path: string): Promise<void> {
    const taken = new Set(tree.folders.get(parentOf(path))?.entries.map((e) => e.name) ?? []);
    const to = join(parentOf(path), duplicateName(nameOf(path), taken));
    const r = await workspace.fsCopy(root.id, path, to);
    if (r.status !== 'ok') {
      notices.push('error', errorText(r.error.code));
      return;
    }
    await tree.list(parentOf(path), true);
    select(to, null);
    void focusRow(to);
  }

  function copyPaths(paths: readonly string[], relative: boolean): void {
    if (paths.length === 0) return;
    void copyText(paths.map((p) => (relative ? p : joinPath(root.path, p))).join('\r\n'));
  }

  function reveal(path: string): void {
    void workspace.fsReveal(root.id, path);
  }

  /** The open chat, while one is: Add to message writes into its draft, unless it is archived. */
  let chat = $derived(layout.chatId ? app.chat(layout.chatId) : undefined);
  let session = $derived(layout.chatId ? sessions.get(layout.chatId) : undefined);

  function addToMessage(paths: readonly string[]): void {
    if (!chat || !session || chat.session.archived) return;
    const cwd = session.init?.cwd ?? app.project(chat.session.projectId)?.path ?? null;
    const what = paths.map((p) => mention(mentionPath(joinPath(root.path, p), cwd))).join(' ');
    const draft = session.draft;
    sessions.editDraft(chat.session.id, `${draft.trim() ? draft.replace(/\s*$/u, ' ') : ''}${what} `);
    notices.push('info', t('file.added', { text: visibleText(what) }));
  }

  /** The name a new archive of `paths` most likely gets. */
  function archiveName(paths: readonly string[], ext: string): string {
    return `${archiveStem(paths, (p) => !!entryAt(p)?.isDir, root.name)}.${ext}`;
  }

  /** Compress: a new archive beside them, then its row selected. */
  async function compress(paths: readonly string[], format: CreateFormat, ext: string): Promise<void> {
    const real = paths.filter((p) => !entryAt(p)?.ghost);
    if (real.length === 0) return;
    if (archiveOps.running) {
      notices.push('info', t('files.archive.busy'));
      return;
    }
    const done = await archiveOps.create({ root, paths: real, format, target: archiveName(real, ext) });
    const made = done?.top[0];
    if (!made) return;
    await tree.list(parentOf(made), true);
    select(made, null);
    void focusRow(made);
  }

  // Delete: a question, then one Recycle Bin operation for all of them. Ghosts are gone already, and
  // what agents read as they start, or what is managed, is not deleted from here.
  let deleting = $state.raw<string[] | null>(null);

  function askDelete(paths = targets()): void {
    const real = paths.filter((p) => !entryAt(p)?.ghost && !isViewOnly(p));
    if (real.length > 0) deleting = real;
  }

  /** The row the focus goes to once `paths` are gone: the next one that stays, else the one before. */
  function stayingNear(paths: readonly string[]): string | null {
    const gone = (path: string) => paths.some((p) => movedPath(path, p, p) !== null);
    const from = entries.findIndex((r) => r.path === (tree.focused ?? paths[0]));
    const at = from < 0 ? 0 : from;
    const after = entries.slice(at).find((r) => !gone(r.path));
    const before = entries
      .slice(0, at)
      .reverse()
      .find((r) => !gone(r.path));
    return (after ?? before)?.path ?? null;
  }

  /**
   * The tab on screen is among those that close: the one shown before it that has the panels comes
   * first, so the panel the user works in stays (the strip would show the tab to its left).
   */
  function keepPanel(closing: readonly string[]): void {
    if (!closing.includes(layout.active.id)) return;
    const back = layout.recent.find(
      (id) => !closing.includes(id) && layout.tabs.some((tab) => tab.id === id && hasPanels(tab.kind)),
    );
    if (back !== undefined) layout.activate(back);
  }

  async function confirmDelete(): Promise<void> {
    const paths = deleting;
    deleting = null;
    if (!paths) return;
    const next = stayingNear(paths);
    const r = await workspace.fsTrash(root.id, paths);
    if (r.status !== 'ok') {
      notices.push('error', errorText(r.error.code));
      return;
    }
    // Clean tabs of what went close, in every project's tabs; a tab with unsaved edits stays (its strip
    // says the file is gone, and a save writes it again).
    const close = layout.allTabs
      .filter(
        (tab) =>
          tab.kind === 'file' &&
          tab.target &&
          tab.target.base.toLowerCase() === root.path.toLowerCase() &&
          paths.some((p) => movedPath(tab.target?.path ?? '', p, p) !== null) &&
          !files.isDirty(tab.id),
      )
      .map((tab) => tab.id);
    if (close.length) {
      keepPanel(close);
      layout.forceClose(close);
    }
    tree.selected.clear();
    await Promise.all([...new Set(paths.map(parentOf))].map((parent) => tree.list(parent, true)));
    // The dialog gave the focus back to a row that went: it goes on to the row that took its place,
    // unless the user put it elsewhere meanwhile.
    await tick();
    const now = document.activeElement;
    if (now && now !== document.body && !frame?.contains(now)) return;
    if (next !== null && entries.some((r) => r.path === next)) {
      select(next, null);
      void focusRow(next);
    } else (scroller ?? frame?.querySelector<HTMLElement>('button'))?.focus({ preventScroll: true });
  }

  // Drag to move: a press that travels 6 px starts it; dropping on a folder asks first.
  let drag = $state<{ paths: string[]; x: number; y: number; over: string | null; active: boolean } | null>(
    null,
  );
  let dragMoved = false;
  let moving = $state.raw<{ paths: string[]; folder: string } | null>(null);

  function onpointerdown(event: PointerEvent, row: Extract<Row, { kind: 'entry' }>): void {
    if (event.button !== 0 || editing || row.entry.ghost || isViewOnly(row.path)) return;
    dragMoved = false;
    // What agents read as they start, or what is managed, does not move from here.
    const paths = (tree.selected.has(row.path) ? topmost([...tree.selected]) : [row.path]).filter(
      (p) => !entryAt(p)?.ghost && !isViewOnly(p),
    );
    drag = { paths, x: event.clientX, y: event.clientY, over: null, active: false };
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  }

  /** What a drag from here carries to an archive's tree. */
  function dragSource(paths: readonly string[]): DragSource {
    return { kind: 'files', root, paths, names: paths.map(nameOf) };
  }

  function onpointermove(event: PointerEvent): void {
    if (!drag) return;
    if (!drag.active && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 6) return;
    drag.active = true;
    dragMoved = true;
    // Over an archive's tree: an add, not a move.
    const source = dragSource(drag.paths);
    const place = archiveDrag.placeAt(event.clientX, event.clientY, source);
    if (place.over || place.refused) {
      archiveDrag.move(source, event.clientX, event.clientY);
      drag.over = null;
      return;
    }
    if (archiveDrag.current) archiveDrag.cancel();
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
    if (archiveDrag.current?.source.kind === 'files') {
      void archiveDrag.drop();
      setTimeout(() => (dragMoved = false), 0);
      return;
    }
    if (d?.active && d.over !== null) moving = { paths: d.paths, folder: d.over };
    // A click right after a drag is not a click.
    setTimeout(() => (dragMoved = false), 0);
  }

  async function confirmMove(): Promise<void> {
    const m = moving;
    moving = null;
    if (!m) return;
    for (const from of m.paths) {
      const to = join(m.folder, nameOf(from));
      const r = await workspace.fsRename(root.id, from, to);
      if (r.status !== 'ok') {
        notices.push('error', errorText(r.error.code));
        break;
      }
      followMove(from, to);
    }
    if (m.folder) tree.expand(m.folder);
    await Promise.all([...new Set([...m.paths.map(parentOf), m.folder])].map((p) => tree.list(p, true)));
    // The focused row went with the move: the focus follows it to its new place.
    await tick();
    const now = document.activeElement;
    const path = tree.focused;
    if ((!now || now === document.body || now === scroller) && path && entries.some((r) => r.path === path))
      void focusRow(path);
  }

  // ---- The menu ----

  let menuFor = $state.raw<TreeMenuTarget | null>(null);

  function oncontextmenu(event: MouseEvent): void {
    const el = (event.target as Element | null)?.closest<HTMLElement>('[data-file-row]');
    const path = el?.dataset.fileRow;
    if (!path) {
      menuFor = { kind: 'empty' };
      return;
    }
    if (!tree.selected.has(path)) select(path, null);
    tree.focused = path;
    const paths = targets();
    const entry = entryAt(path);
    if (paths.length > 1) menuFor = { kind: 'several', paths };
    else if (entry?.ghost) menuFor = { kind: 'ghost', path };
    else if (entry?.isDir) menuFor = { kind: 'folder', path };
    else menuFor = { kind: 'file', path, asText: opensElse(path) };
  }

  let actions = $derived<TreeMenuActions>({
    open: (path) => open(path, 'keep'),
    openAsText: (path) => {
      const id = openFile(targetOf(path), statOf(path), { mode: 'edit', keep: true });
      if (id) editorFocus.request(id);
    },
    newEntry: (mode, parent) => void startNew(mode, parent),
    rename: (path) => void startRename(path),
    duplicate: (path) => void duplicate(path),
    findIn: (folder) => onfind(folder),
    addToMessage: chat && session && !chat.session.archived ? addToMessage : null,
    copyPaths,
    reveal,
    remove: (paths) => askDelete([...paths]),
    collapseAll: () => tree.collapseAll(),
    refresh: () => tree.refresh(),
    compress: root.readOnly ? null : (paths, format, ext) => void compress(paths, format, ext),
    archiveName,
  });

  // The question names what the rows show: a name's hidden characters as tokens.
  let deleteText = $derived(
    deleting?.length === 1
      ? visibleText(nameOf(deleting[0] ?? ''))
      : t('files.deleteMany', { count: deleting?.length ?? 0 }),
  );
  let moveText = $derived.by(() => {
    if (!moving) return '';
    const folder = moving.folder ? visibleText(nameOf(moving.folder)) : t('files.rootFolder');
    return moving.paths.length === 1
      ? t('files.moveOne', { name: visibleText(nameOf(moving.paths[0] ?? '')), folder })
      : t('files.moveMany', { count: moving.paths.length, folder });
  });
</script>

{#snippet rowView(row: Row)}
  {#if row.kind === 'note'}
    <div
      class="flex h-7 items-center gap-[9px] pr-2 text-row text-muted"
      style:padding-left="{8 + 15 * row.depth}px"
      data-tree-note={row.note}
    >
      {#if row.note === 'loading'}
        <span class="grid w-3.5 shrink-0 place-items-center"><Spinner size={12} /></span>
      {:else if row.note === 'failed'}
        <span class="min-w-0 truncate">{t('files.folderFailed')}</span>
        <Button size="sm" variant="ghost" onclick={() => void tree.list(row.folder)}>
          {t('ui.tryAgain')}
        </Button>
      {:else}
        <span class="min-w-0 truncate">{t('files.truncated')}</span>
      {/if}
    </div>
  {:else if row.kind === 'edit'}
    {@const renamed = editing?.mode === 'rename' ? entryAt(editing.path) : null}
    {@const folder = editing?.mode === 'newFolder' || !!renamed?.isDir}
    <!-- A rename keeps the row's look: its ground and its name's colour stay while it is edited. -->
    <TreeRow
      depth={row.depth}
      kind={folder ? 'folder' : 'file'}
      name={nameValue}
      status={renamed && editing?.mode === 'rename' ? statusOf(renamed, editing.path) : null}
      ignored={!!renamed && (renamed.ignored || renamed.hidden)}
      selected={editing?.mode === 'rename' && tree.selected.has(editing.path)}
      onclick={() => {}}
      data-tree-edit
    >
      {#snippet edit()}
        <NameBox
          bind:value={nameValue}
          problem={nameError}
          oncommit={(name, leaving) => void commitName(name, leaving)}
          oncancel={cancelName}
          oninput={() => (nameError = null)}
        />
      {/snippet}
    </TreeRow>
  {:else}
    {@const entry = row.entry}
    {@const status = statusOf(entry, row.path)}
    <Tip text={row.path} off={row.path === entry.name}>
      {#snippet children({ props })}
        <TreeRow
          {...props}
          depth={row.depth}
          kind={entry.isDir ? 'folder' : 'file'}
          open={tree.open.has(row.path)}
          name={entry.name}
          {status}
          selected={tree.selected.has(row.path) ||
            (!!drag?.active && drag.over === row.path) ||
            (dropFolder !== null && dropFolder === row.path)}
          busy={writing !== null && entry.isDir && same(writing, row.path)}
          ignored={entry.ignored || entry.hidden}
          dirty={dirty.has(row.path.toLowerCase())}
          tabindex={tree.focused === row.path ? 0 : -1}
          onclick={(e) => onrowclick(e, row)}
          ondblclick={() => {
            if (!entry.isDir) open(row.path, 'keep');
          }}
          onauxclick={(e: MouseEvent) => {
            if (e.button === 1 && !entry.isDir) open(row.path, 'background');
          }}
          onmousedown={(e: MouseEvent) => {
            if (e.button === 1) e.preventDefault();
          }}
          onfocus={() => (tree.focused = row.path)}
          onpointerdown={(e: PointerEvent) => onpointerdown(e, row)}
          {onpointermove}
          {onpointerup}
          onpointercancel={onpointerup}
          data-file-row={row.path}
          data-measure="tree-row"
        >
          {#snippet trailing()}
            {#if entry.link}
              <Tip text={entry.link === 'junction' ? t('files.junction') : t('files.symlink')}>
                {#snippet children({ props: tip })}
                  <span {...tip} class="grid shrink-0 place-items-center text-faint" data-link-badge>
                    <Link2 size={14} />
                  </span>
                {/snippet}
              </Tip>
            {/if}
          {/snippet}
        </TreeRow>
      {/snippet}
    </Tip>
  {/if}
{/snippet}

<div
  bind:this={frame}
  class="relative flex min-h-0 flex-1 flex-col"
  data-file-tree
  data-tree-base={root.path}
  data-archive-target={dropFolder === '' ? 'top' : undefined}
>
  {#if tree.failed}
    <ErrorState
      text={t('files.rootFailed')}
      actions={[{ label: t('ui.tryAgain'), onclick: () => void tree.list('') }]}
    />
  {:else if !top || (top.status === 'loading' && top.entries.length === 0)}
    {#if slow}
      <div class="flex h-7 items-center gap-[9px] pl-2 text-row text-muted" role="status" data-tree-reading>
        <Spinner size={16} />{t('files.reading')}
      </div>
    {/if}
  {:else if top.status === 'ok' && top.entries.length === 0 && !editing}
    <EmptyState
      text={t('files.empty')}
      actions={[{ label: t('files.newFile'), onclick: () => void startNew('newFile', '') }]}
    />
  {:else}
    <ContextMenu.Root>
      <ContextMenu.Trigger>
        {#snippet child({ props })}
          <div
            {...props}
            bind:this={scroller}
            bind:clientHeight={viewHeight}
            class="relative min-h-0 flex-1 overflow-y-auto pb-2.5 focus-region"
            role="tree"
            tabindex={tree.focused && entries.some((r) => r.path === tree.focused) ? -1 : 0}
            aria-label={t('files.label', { folder: root.name })}
            aria-multiselectable="true"
            {onscroll}
            {onkeydown}
            {onfocusin}
            {onfocusout}
            onclick={(e) => {
              // A click beside the rows selects nothing; one in the row being named is the name's.
              if (!(e.target as Element | null)?.closest('[data-file-row], [data-tree-edit]'))
                tree.selected.clear();
            }}
            oncontextmenucapture={oncontextmenu}
            data-tree-top
          >
            <div class="relative" style:height="{rows.length * ROW}px">
              {#each shown as { row, at } (row.path)}
                <div class="absolute inset-x-0" style:top="{at * ROW}px">
                  {@render rowView(row)}
                </div>
              {/each}
            </div>
          </div>
        {/snippet}
      </ContextMenu.Trigger>
      <TreeMenu target={menuFor} {actions} />
    </ContextMenu.Root>
  {/if}
  {#if question}
    <div class="absolute inset-x-2 z-float" style:top="{questionTop}px">
      <ArchiveQuestion {question} folder={question.folder ? nameOf(question.folder) : root.name} />
    </div>
  {/if}
</div>

<ConfirmDialog
  open={deleting !== null}
  title={t('files.deleteTitle')}
  text={deleteText}
  confirm={{ label: t('files.deleteConfirm'), danger: true }}
  onconfirm={() => void confirmDelete()}
  oncancel={() => (deleting = null)}
/>

<ConfirmDialog
  open={moving !== null}
  title={t('files.moveTitle')}
  text={moveText}
  confirm={{ label: t('files.moveConfirm') }}
  onconfirm={() => void confirmMove()}
  oncancel={() => (moving = null)}
/>
