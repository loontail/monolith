<script lang="ts">
  // The tree of the Files panel: a folder of the project as a lazy, windowed
  // tree with Git's marks. The mouse selects a row as its button goes down; folders fold, a click
  // opens a file in its tab and leaves the focus here, a double click or Enter goes to its text. The
  // file of the active tab shows (its folders open) while the tree does not have the focus. Links
  // are listed, never followed;
  // protected files are never listed (the core leaves them out). The rows are what the disk lists:
  // git's marks colour them and add none (a deleted file is the Changes panel's), and a row git calls
  // deleted has its folder read again.
  //
  // File operations run on the user's click or key only, each through the core's guard: New file,
  // New folder, Rename (F2), Duplicate, Delete (to the Recycle Bin, after a question), drag to move
  // (after a question, which also asks how to go on where a name is taken: Replace sends what is
  // there to the Recycle Bin, Keep both, Skip), the paths, Show in Explorer, Add to message (the open
  // chat's draft; nothing is sent), Compress (a new archive beside them, with a password in its own
  // dialog where the user wants one). Open tabs follow a rename or
  // a move; clean tabs of deleted or replaced files close. There is no undo of a move: dragging it
  // back is one.
  //
  // Archives: entries dragged from an archive's tree onto a folder here are extracted into it (its
  // row spins meanwhile); rows dragged onto a writable archive's tree are added to it. A taken name
  // is asked about next to the folder.
  import { tick, untrack } from 'svelte';
  import { visibleText } from '@monolith/design-system/visibleText';
  import { mention, mentionPath } from '$lib/chat/mentions';
  import {
    Button,
    CardList,
    choosesOnPress,
    ConfirmDialog,
    ContextMenu,
    CutText,
    EmptyState,
    ErrorState,
    LoadingState,
    scrollEdge,
    Tip,
    TreeRow,
    type TreeRowProps,
  } from '@monolith/design-system';
  import { FileTypeIcon, Link2 } from '@monolith/design-system/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { RootInfo, WsScope } from '$lib/ipc/bindings';
  import { hasPanels, targetId, type TabRef, type TabTarget } from '$lib/layout/strip';
  import { app, layout, notices, sessions } from '$lib/stores';
  import type { CreateFormat, NewLock } from '$lib/ipc/bindings';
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
    type MovePlan,
    movedPath,
    nameOf,
    nameProblem,
    parentOf,
    planMove,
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
  import MoveDialog from './MoveDialog.svelte';
  import NameBox from './NameBox.svelte';
  import NewPasswordDialog from './NewPasswordDialog.svelte';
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
  /** Letters typed within this long are one name. */
  const TYPED_MS = 700;

  // ---- Rows ----

  let editing = $state<Editing | null>(null);
  let nameValue = $state('');
  let nameError = $state<string | null>(null);

  let rows = $derived(flatten(tree.folders, tree.open, editing));
  let top = $derived(tree.folders.get(''));

  // An open folder that shows with no listing asked for it is listed: no row turns for good.
  $effect(() => {
    if (rows.some((r) => r.kind === 'note' && r.note === 'loading' && !tree.folders.has(r.folder)))
      untrack(() => tree.fill());
  });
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

  // ---- The first showing ----
  // Until the first listing is in (the top and the open folders that show) and the folders of the
  // active file (or of one asked for) are open, the rows wait unseen in their place; then they come
  // scrolled once: where they were left, and to that file where it is out of that view. A slow
  // folder holds them no longer than `SETTLE_MS`, and a spinner says it is read meanwhile.

  /** The rows wait for their first listing at most this long, ms. */
  const SETTLE_MS = 600;
  let settled = $state(false);
  /** `SETTLE_MS` since the tree came. */
  let late = $state(false);
  $effect(() => {
    const timer = setTimeout(() => (late = true), SETTLE_MS);
    return () => clearTimeout(timer);
  });
  /** Folders opening for the active file or an ask, which the first showing waits for. */
  let opening = $state(0);
  /** The row the first showing brings in view; null once it did. */
  let wanted: string | null = null;
  let listed = $derived(
    top !== undefined &&
      top.status !== 'loading' &&
      !rows.some((r) => r.kind === 'note' && r.note === 'loading'),
  );
  let settling = false;
  $effect(() => {
    if (settled || settling || !(late || (listed && opening === 0))) return;
    settling = true;
    void tick().then(() => {
      const el = scroller;
      if (el) {
        el.scrollTop = tree.scrollTop;
        scrollTop = el.scrollTop;
      }
      if (el && wanted !== null && rows.some((r) => r.path === wanted)) {
        scrollToRow(wanted);
        wanted = null;
      }
      settled = true;
    });
  });

  /**
   * The folders of `path` open; the first showing waits for them. Then `scroll` brings its row in
   * view, unless the first showing does (or did).
   */
  async function opened(path: string): Promise<{ scroll: () => void }> {
    const mine = settled;
    if (!mine) {
      wanted = path;
      opening++;
    }
    try {
      await tree.reveal(path);
    } finally {
      if (!mine) opening--;
    }
    return {
      scroll: () => {
        if (!mine && !(settled && wanted === path)) return;
        wanted = null;
        scrollToRow(path);
      },
    };
  }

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

  // The scroll it had comes back with it (the first showing scrolls once it is settled).
  $effect(() => {
    const el = scroller;
    if (!el) return;
    untrack(() => {
      if (!settled) return;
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
    // Its rows start under what floats over its top (the panel's find field): its padding.
    const y = at * ROW;
    const pad = parseFloat(getComputedStyle(el).paddingTop) || 0;
    if (y < el.scrollTop) el.scrollTop = y;
    else if (pad + y + ROW > el.scrollTop + el.clientHeight) el.scrollTop = pad + y + ROW - el.clientHeight;
  }

  /** The DOM focus follows the tree's; `scroll` brings the row in view. */
  async function focusRow(path: string, scroll = () => scrollToRow(path)): Promise<void> {
    tree.focused = path;
    scroll();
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
      void opened(path).then(async (row) => {
        tree.selected.clear();
        tree.selected.add(path);
        tree.anchor = path;
        tree.focused = path;
        await tick();
        row.scroll();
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
      void opened(path).then(async (row) => {
        if (asked.folder) tree.expand(path);
        tree.selected.clear();
        tree.selected.add(path);
        tree.anchor = path;
        await tick();
        await focusRow(path, row.scroll);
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
  /** The question of an archive operation that writes here; its folder opens. */
  let question = $derived(
    archiveOps.question?.place.kind === 'files' && same(archiveOps.question.place.base, root.path)
      ? archiveOps.question
      : null,
  );
  $effect(() => {
    if (question && !question.folder) return;
    if (question?.folder && !tree.open.has(question.folder)) tree.expand(question.folder);
  });

  // ---- Opening and selecting ----

  const targetOf = (path: string): TabTarget => ({ scope, base: root.path, path });

  function entryAt(path: string): TreeEntry | null {
    return tree.folders.get(parentOf(path))?.entries.find((e) => e.name === nameOf(path)) ?? null;
  }

  /**
   * The letter a row's name is coloured by, of git's changes. A row is on the disk, so git's "deleted"
   * is not one (its folder is read again, below).
   */
  function statusOf(entry: TreeEntry, path: string): TreeRowProps['status'] {
    if (marks.empty) return null;
    const at = markOf(root.path, path);
    if (entry.isDir) {
      const mark = marks.folder(at);
      return mark === 'added' ? 'A' : mark ? 'M' : null;
    }
    const letter = marks.letter(at);
    return letter === 'D' ? null : letter;
  }

  // A listed file git calls deleted: a change the watcher did not bring, or git is behind. Its folder
  // is read again (once while git says so), so that the row is the disk's.
  $effect(() => {
    const m = marks;
    const gone = m.empty
      ? []
      : entries
          .filter((r) => !r.entry.isDir && m.letter(markOf(root.path, r.path)) === 'D')
          .map((r) => r.path);
    untrack(() => tree.doubt(gone));
  });

  function statOf(path: string) {
    const entry = entryAt(path);
    return entry ? { kind: entry.kind, size: entry.size } : null;
  }

  /** `stay`: the keys stay in the tree; `go`: they go to the file's text. */
  function open(path: string, how: 'stay' | 'go' | 'background'): void {
    openFile(targetOf(path), statOf(path), {
      background: how === 'background',
      focus: how === 'go' ? 'editor' : 'none',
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
    else open(row.path, 'stay');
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
      else open(row.path, 'go');
    } else if (event.key === ' ' && row) {
      if (row.entry.isDir) tree.toggle(row.path);
      else open(row.path, 'stay');
    } else if (event.key === 'F2' && row) {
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
      if (edit.mode === 'newFile') open(path, 'go');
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

  /** Compress: a new archive beside them (with `lock`, its files encrypted), then its row selected. */
  async function compress(
    paths: readonly string[],
    format: CreateFormat,
    ext: string,
    lock: NewLock | null = null,
  ): Promise<void> {
    const real = [...paths];
    if (real.length === 0) return;
    if (archiveOps.running) {
      notices.push('info', t('files.archive.busy'));
      return;
    }
    const done = await archiveOps.create({ root, paths: real, format, target: archiveName(real, ext), lock });
    const made = done?.top[0];
    if (!made) return;
    await tree.list(parentOf(made), true);
    select(made, null);
    void focusRow(made);
  }

  /** Compress with a password: the paths its dialog is for. */
  let locking = $state.raw<readonly string[] | null>(null);

  function compressLocked(lock: NewLock, format: 'zip' | 'sevenZ'): void {
    const paths = locking;
    locking = null;
    if (paths) void compress(paths, format, format === 'zip' ? 'zip' : '7z', lock);
  }

  // Delete: a question, then one Recycle Bin operation for all of them. What agents read as they
  // start, or what is managed, is not deleted from here.
  let deleting = $state.raw<string[] | null>(null);
  /** The question lists so many of several by name. */
  const DELETE_SHOWN = 6;

  function askDelete(paths = targets()): void {
    const real = paths.filter((p) => !isViewOnly(p));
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
   * The tab on screen is among those that close: the one shown before it that has the column comes
   * first, so the panel the user works in stays (the strip would show the tab to its left, maybe a
   * page). Never Git, which a file's tab going away is no reason to bring on screen.
   */
  function keepPanel(closing: readonly string[]): void {
    if (!closing.includes(layout.active.id)) return;
    const same = (tab: TabRef) => hasPanels(tab.kind) && tab.kind !== 'git';
    const back = layout.recent.find(
      (id) => !closing.includes(id) && layout.tabs.some((tab) => tab.id === id && same(tab)),
    );
    if (back !== undefined) layout.activate(back);
  }

  /** The file tabs of what is at `paths` (or inside it), in every project's tabs. */
  function tabsOf(paths: readonly string[]): TabRef[] {
    return layout.allTabs.filter(
      (tab) =>
        tab.kind === 'file' &&
        !!tab.target &&
        tab.target.base.toLowerCase() === root.path.toLowerCase() &&
        paths.some((p) => movedPath(tab.target?.path ?? '', p, p) !== null),
    );
  }

  /**
   * Clean tabs of what went close, in every project's tabs; a tab with unsaved edits stays (its strip
   * says the file is gone, and a save writes it again).
   */
  function closeTabsOf(paths: readonly string[]): void {
    const close = tabsOf(paths)
      .filter((tab) => !files.isDirty(tab.id))
      .map((tab) => tab.id);
    if (close.length) {
      keepPanel(close);
      layout.forceClose(close);
    }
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
    closeTabsOf(paths);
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

  // ---- Drag to move ----
  //
  // A press that travels 6 px starts it. From there the pointer is the tree's, also past its edges
  // (near the top or the bottom the rows scroll): the folder under it ('' the top, a file's row its
  // folder) is marked with what it holds, a closed folder opens after a moment, and what moves is
  // dimmed beside a label of it. Esc, a drop outside the tree or on a folder it may not go into
  // (itself, inside itself, where it is) ends it with nothing moved. A drop asks first, and asks how
  // to go on where a name is taken there.

  const DRAG_PX = 6;
  /** A closed folder the drag rests on opens after this long. */
  const OPEN_MS = 700;
  /** Within this far of the tree's top or bottom edge the rows scroll, faster nearer it. */
  const EDGE_PX = 28;

  interface Drag {
    paths: string[];
    x: number;
    y: number;
    active: boolean;
    /** The folder under the pointer ('' the top), or null outside the tree. */
    over: string | null;
    /** It may move there. */
    can: boolean;
    /** The pointer, in the window and over the tree's frame (the label's place). */
    px: number;
    py: number;
    lx: number;
    ly: number;
  }

  let drag = $state<Drag | null>(null);
  let dragMoved = false;
  let pointer: number | null = null;
  let resting: { folder: string; timer: ReturnType<typeof setTimeout> } | null = null;
  let frameId = 0;
  let asking = $state.raw<MovePlan | null>(null);

  /** Where a drop would go now: a folder it may go into ('' the top), else null. */
  let dropAt = $derived(drag?.active && drag.can ? drag.over : null);
  /** The folder marked as the drop place: a move's, or that of an archive's entries dragged here. */
  let marked = $derived(dropAt ?? dropFolder);
  const insideDrop = (path: string): boolean =>
    !!marked && path.toLowerCase().startsWith(`${marked.toLowerCase()}/`);
  const isDragged = (path: string): boolean =>
    !!drag?.active && drag.paths.some((p) => movedPath(path, p, p) !== null);
  /** The row at `at` in the list is chosen: selected, or the folder marked as the drop place. */
  const chosenAt = (at: number): boolean => {
    const row = rows[at];
    return row?.kind === 'entry' && (tree.selected.has(row.path) || marked === row.path);
  };
  /** Which of its sides a chosen row shares with a chosen row next to it: one plate runs over them. */
  function joinAt(at: number): 'top' | 'bottom' | 'top bottom' | undefined {
    if (!chosenAt(at)) return undefined;
    const sides = [chosenAt(at - 1) && 'top', chosenAt(at + 1) && 'bottom'].filter(Boolean);
    return sides.length > 0 ? (sides.join(' ') as 'top' | 'bottom' | 'top bottom') : undefined;
  }
  let dragLabel = $derived(
    !drag
      ? ''
      : drag.paths.length === 1
        ? visibleText(nameOf(drag.paths[0] ?? ''))
        : t('files.dragMany', { count: drag.paths.length }),
  );

  function onpointerdown(event: PointerEvent, row: Extract<Row, { kind: 'entry' }>): void {
    // The mouse selects a row as its button goes down, as Explorer and Finder do; its click opens it.
    // A row of a selection of several stays in it until the click, so the press can drag them all.
    if (!editing && event.currentTarget instanceof Element && choosesOnPress(event, event.currentTarget))
      if (!tree.selected.has(row.path)) select(row.path, null);
    if (event.button !== 0 || editing || isViewOnly(row.path)) return;
    dragMoved = false;
    // What agents read as they start, or what is managed, does not move from here.
    const paths = (tree.selected.has(row.path) ? topmost([...tree.selected]) : [row.path]).filter(
      (p) => !isViewOnly(p),
    );
    if (paths.length === 0) return;
    stopDrag();
    unlisten();
    pointer = event.pointerId;
    drag = {
      paths,
      x: event.clientX,
      y: event.clientY,
      active: false,
      over: null,
      can: false,
      px: event.clientX,
      py: event.clientY,
      lx: 0,
      ly: 0,
    };
    window.addEventListener('pointermove', ondragmove, true);
    window.addEventListener('pointerup', ondragup, true);
    window.addEventListener('pointercancel', ondragcancel, true);
    window.addEventListener('keydown', ondragkey, true);
    window.addEventListener('blur', ondragblur);
  }

  function unlisten(): void {
    window.removeEventListener('pointermove', ondragmove, true);
    window.removeEventListener('pointerup', ondragup, true);
    window.removeEventListener('pointercancel', ondragcancel, true);
    window.removeEventListener('keydown', ondragkey, true);
    window.removeEventListener('blur', ondragblur);
  }

  /** The drag ends with nothing moved (its pointer may still be down: its release is not a click). */
  function stopDrag(): void {
    const d = drag;
    drag = null;
    if (archiveDrag.current?.source.kind === 'files') archiveDrag.cancel();
    if (resting) clearTimeout(resting.timer);
    resting = null;
    cancelAnimationFrame(frameId);
    frameId = 0;
    if (d?.active && pointer !== null) {
      try {
        scroller?.releasePointerCapture(pointer);
      } catch {
        // The pointer is gone already.
      }
    }
  }

  $effect(() => () => {
    stopDrag();
    unlisten();
  });

  function ondragmove(event: PointerEvent): void {
    const d = drag;
    if (!d || event.pointerId !== pointer) return;
    if (!d.active) {
      if (Math.hypot(event.clientX - d.x, event.clientY - d.y) < DRAG_PX) return;
      d.active = true;
      dragMoved = true;
      try {
        scroller?.setPointerCapture(event.pointerId);
      } catch {
        // Not a live pointer: the window's listeners still follow it.
      }
    }
    d.px = event.clientX;
    d.py = event.clientY;
    aim();
    edgeScroll();
  }

  /** What a drag from here carries to an archive's tree. */
  function dragSource(paths: readonly string[]): DragSource {
    return { kind: 'files', root, paths, names: paths.map(nameOf) };
  }

  /** What is under the pointer: the folder it would drop into, and whether it may. */
  function aim(): void {
    const d = drag;
    if (!d?.active) return;
    const box = frame?.getBoundingClientRect();
    d.lx = d.px - (box?.left ?? 0);
    d.ly = d.py - (box?.top ?? 0);
    // Over an archive's tree: an add to it, not a move.
    const source = dragSource(d.paths);
    const place = archiveDrag.placeAt(d.px, d.py, source);
    if (place.over || place.refused) {
      archiveDrag.move(source, d.px, d.py);
      d.over = null;
      d.can = false;
      if (resting) clearTimeout(resting.timer);
      resting = null;
      return;
    }
    if (archiveDrag.current?.source.kind === 'files') archiveDrag.cancel();
    const hit = document
      .elementsFromPoint(d.px, d.py)
      .map((e) => (e as HTMLElement).closest<HTMLElement>('[data-file-row],[data-tree-top]'))
      .find(Boolean);
    let over: string | null = null;
    let onFolder: string | null = null;
    if (hit?.dataset.fileRow !== undefined) {
      const path = hit.dataset.fileRow;
      const isDir = !!entryAt(path)?.isDir;
      over = isDir ? path : parentOf(path);
      onFolder = isDir ? path : null;
    } else if (hit?.dataset.treeTop !== undefined) over = '';
    d.over = over;
    d.can = over !== null && canMoveInto(d.paths, over);
    // A closed folder it rests on opens.
    if (resting?.folder !== onFolder) {
      if (resting) clearTimeout(resting.timer);
      resting = null;
      if (onFolder !== null && d.can && !tree.open.has(onFolder)) {
        const folder = onFolder;
        resting = {
          folder,
          timer: setTimeout(() => {
            if (drag?.active && resting?.folder === folder) tree.expand(folder);
          }, OPEN_MS),
        };
      }
    }
  }

  /** How far the rows scroll a frame: near the tree's top or bottom edge (or past it), faster nearer. */
  function edgeSpeed(el: HTMLElement, d: Drag): number {
    const box = el.getBoundingClientRect();
    if (d.px < box.left || d.px > box.right) return 0;
    // Its top edge is where its rows start to show, under what floats over it.
    const up = d.py - box.top - (parseFloat(getComputedStyle(el).paddingTop) || 0);
    const down = box.bottom - d.py;
    if (up < EDGE_PX) return -Math.min(12, Math.ceil((EDGE_PX - up) / 3));
    if (down < EDGE_PX) return Math.min(12, Math.ceil((EDGE_PX - down) / 3));
    return 0;
  }

  /** The rows scroll a frame at a time while the pointer is near an edge, and the aim follows them. */
  function edgeScroll(): void {
    if (frameId) return;
    const step = () => {
      frameId = 0;
      const el = scroller;
      const d = drag;
      if (!el || !d?.active) return;
      const speed = edgeSpeed(el, d);
      const before = el.scrollTop;
      if (speed !== 0) el.scrollTop += speed;
      if (el.scrollTop === before) return;
      aim();
      frameId = requestAnimationFrame(step);
    };
    frameId = requestAnimationFrame(step);
  }

  function ondragup(event: PointerEvent): void {
    if (event.pointerId !== pointer) return;
    const d = drag;
    // Over an archive's tree: the files go into it.
    const intoArchive =
      d?.active === true && archiveDrag.current?.source.kind === 'files' && !!archiveDrag.current.over;
    if (intoArchive) void archiveDrag.drop();
    stopDrag();
    unlisten();
    pointer = null;
    if (!intoArchive && d?.active && d.can && d.over !== null) void askToMove(d.paths, d.over);
    // A click right after a drag is not a click.
    setTimeout(() => (dragMoved = false), 0);
  }

  function ondragcancel(event: PointerEvent): void {
    if (event.pointerId !== pointer) return;
    stopDrag();
    unlisten();
    pointer = null;
    dragMoved = false;
  }

  function ondragkey(event: KeyboardEvent): void {
    // A press that has not travelled yet is no drag: its Esc is the window's.
    if (event.key !== 'Escape' || !drag?.active) return;
    event.preventDefault();
    event.stopPropagation();
    stopDrag();
  }

  function ondragblur(): void {
    stopDrag();
    unlisten();
    pointer = null;
    dragMoved = false;
  }

  /** Paths one Recycle Bin call takes at most (the core's cap). */
  const TRASH_CAP = 512;

  /** The drop's question: the folder is read first (and the folders that merge), for the names there. */
  async function askToMove(paths: string[], folder: string): Promise<void> {
    const held = (path: string) => tabsOf([path]).some((tab) => files.isDirty(tab.id));
    const list = async (path: string) => {
      await tree.list(path, true);
      const listed = tree.folders.get(path);
      return listed?.status === 'ok'
        ? listed.entries.map((e) => ({ name: e.name, isDir: e.isDir, link: !!e.link }))
        : null;
    };
    asking = await planMove(paths, folder, (p) => !!entryAt(p)?.isDir, list, held);
  }

  /**
   * Moves what was dropped as the question was answered: the files it replaces go to the Recycle Bin
   * first, then each entry moves, then the folders that merged go where nothing stayed in them. What
   * fails says so once.
   */
  async function move(plan: MovePlan): Promise<void> {
    asking = null;
    const failed: { name: string; code: string | null | undefined }[] = [];
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping, not state
    const binned = new Set<string>();
    const replacing = plan.steps.filter((s) => s.replace);
    for (let at = 0; at < replacing.length; at += TRASH_CAP) {
      const chunk = replacing.slice(at, at + TRASH_CAP);
      const gone = await workspace.fsTrash(
        root.id,
        chunk.map((s) => s.to),
      );
      if (gone.status !== 'ok') {
        for (const s of chunk) failed.push({ name: nameOf(s.from), code: gone.error.code });
        continue;
      }
      for (const s of chunk) binned.add(s.to.toLowerCase());
      closeTabsOf(chunk.map((s) => s.to));
    }
    const moved: string[] = [];
    for (const step of plan.steps) {
      if (step.replace && !binned.has(step.to.toLowerCase())) continue;
      const r = await workspace.fsRename(root.id, step.from, step.to);
      if (r.status !== 'ok') {
        failed.push({ name: nameOf(step.from), code: r.error.code });
        continue;
      }
      followMove(step.from, step.to);
      moved.push(step.to);
    }
    // A folder whose contents all went goes too: removed by the core while it is empty (an empty
    // folder holds nothing the Recycle Bin could bring back), deepest first; one that kept anything
    // stays.
    if (plan.merged.length > 0)
      await workspace.fsRemoveEmptied(root.id, plan.paths, plan.merged).catch(() => null);
    if (failed.length > 0) {
      const why = errorText(failed[0]?.code);
      notices.push(
        'error',
        failed.length === 1
          ? t('files.moveFailedOne', { name: visibleText(failed[0]?.name ?? ''), why })
          : t('files.moveFailedMany', { count: failed.length, why }),
      );
    }
    if (plan.folder) tree.expand(plan.folder);
    const lists = [...plan.paths.map(parentOf), ...plan.tops.map(parentOf), plan.folder, ...plan.tops];
    await Promise.all([...new Set(lists)].map((p) => tree.list(p, true)));
    // What moved is selected where it went, and the focus goes with it unless the user put it elsewhere.
    const landed = plan.tops.filter((top) => moved.some((to) => movedPath(to, top, top) !== null));
    if (landed.length === 0) return;
    tree.selected.clear();
    for (const path of landed) tree.selected.add(path);
    tree.anchor = landed[0] ?? null;
    await tick();
    const now = document.activeElement;
    const path = landed[0];
    if ((!now || now === document.body || now === scroller || frame?.contains(now)) && path)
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
    else if (entry?.isDir) menuFor = { kind: 'folder', path };
    else menuFor = { kind: 'file', path, asText: opensElse(path) };
  }

  let actions = $derived<TreeMenuActions>({
    open: (path) => open(path, 'go'),
    openAsText: (path) => {
      const id = openFile(targetOf(path), statOf(path), { mode: 'edit' });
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
    compressLocked: (paths) => (locking = [...paths]),
    archiveName,
  });

  // The question names what the rows show: a name's hidden characters as tokens.
  let deleteText = $derived(
    deleting?.length === 1
      ? visibleText(nameOf(deleting[0] ?? ''))
      : t('files.deleteMany', { count: deleting?.length ?? 0 }),
  );
</script>

{#snippet rowView(row: Row, at: number)}
  {#if row.kind === 'note'}
    <div
      class="flex h-row-tree items-center gap-icon pr-2.5 text-row text-muted"
      style:padding-left="{10 + 15 * row.depth}px"
      data-tree-note={row.note}
    >
      {#if row.note === 'loading'}
        <LoadingState scale="row" live={false} class="w-3.5 shrink-0" />
      {:else if row.note === 'failed'}
        <CutText text={t('files.folderFailed')} />
        <Button size="sm" variant="ghost" onclick={() => void tree.list(row.folder)}>
          {t('ui.tryAgain')}
        </Button>
      {:else}
        <CutText text={t('files.truncated')} />
      {/if}
    </div>
  {:else if row.kind === 'edit'}
    {@const renamed = editing?.mode === 'rename' ? entryAt(editing.path) : null}
    {@const folder = editing?.mode === 'newFolder' || !!renamed?.isDir}
    <!-- A rename keeps the row's look: its ground and its name's colour stay while it is edited. -->
    <TreeRow
      depth={row.depth}
      inset={10}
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
          inset={10}
          kind={entry.isDir ? 'folder' : 'file'}
          open={tree.open.has(row.path)}
          name={entry.name}
          {status}
          selected={tree.selected.has(row.path) || marked === row.path}
          data-join={joinAt(at)}
          drop={marked === row.path
            ? 'target'
            : isDragged(row.path)
              ? 'moving'
              : insideDrop(row.path)
                ? 'inside'
                : null}
          busy={writing !== null && entry.isDir && same(writing, row.path)}
          ignored={entry.ignored || entry.hidden}
          dirty={dirty.has(row.path.toLowerCase())}
          tabindex={tree.focused === row.path ? 0 : -1}
          onclick={(e) => onrowclick(e, row)}
          ondblclick={() => {
            if (!entry.isDir) open(row.path, 'go');
          }}
          onauxclick={(e: MouseEvent) => {
            if (e.button === 1 && !entry.isDir) open(row.path, 'background');
          }}
          onmousedown={(e: MouseEvent) => {
            if (e.button === 1) e.preventDefault();
          }}
          onfocus={() => (tree.focused = row.path)}
          onpointerdown={(e: PointerEvent) => onpointerdown(e, row)}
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

{#snippet reading()}
  <LoadingState data-tree-reading />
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
    {@render reading()}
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
            {@attach scrollEdge}
            class={[
              // It runs on under the panel's find field (FilesPanel), which floats over its top, and
              // keeps the field's height free over its first row (`--head-room`); across, from the
              // panel's edge to its edge, so its bar stands at the edge, the rows 6 px in.
              'relative -mx-1.5 -mt-(--head-room) min-h-0 flex-1 scroll-pt-(--head-room) overflow-y-auto px-1.5 pt-(--head-room) pb-1.5 focus-region',
              !settled && 'pointer-events-none opacity-0',
            ]}
            aria-busy={!settled || undefined}
            data-tree-settled={settled || undefined}
            style:cursor={drag?.active ? (drag.can ? 'grabbing' : 'no-drop') : undefined}
            role="tree"
            tabindex={tree.focused && entries.some((r) => r.path === tree.focused) ? -1 : 0}
            aria-label={t('files.label', { folder: root.name })}
            aria-multiselectable="true"
            {onscroll}
            {onkeydown}
            {onfocusin}
            {onfocusout}
            onclick={(e) => {
              // A click beside the rows selects nothing; one in the row being named is the name's. The
              // release of a drag is no click.
              if (dragMoved) return;
              if (!(e.target as Element | null)?.closest('[data-file-row], [data-tree-edit]'))
                tree.selected.clear();
            }}
            oncontextmenucapture={oncontextmenu}
            data-tree-top
          >
            <div class="relative" style:height="{rows.length * ROW}px">
              {#each shown as { row, at } (row.path)}
                <div class="absolute inset-x-0" style:top="{at * ROW}px">
                  {@render rowView(row, at)}
                </div>
              {/each}
            </div>
          </div>
        {/snippet}
      </ContextMenu.Trigger>
      <TreeMenu target={menuFor} {actions} />
    </ContextMenu.Root>
    {#if !settled}
      <div class="absolute inset-0 flex">{@render reading()}</div>
    {/if}
    {#if marked === ''}
      <div
        class="pointer-events-none absolute inset-x-0 top-0 bottom-1.5 nested-1.5 rounded-nested ring-1 ring-edge ring-inset"
        aria-hidden="true"
        data-drop-top
      ></div>
    {/if}
    {#if drag?.active && archiveDrag.current?.source.kind !== 'files'}
      <CutText
        text={dragLabel}
        class="pointer-events-none absolute z-tip max-w-tip rounded-sm border border-line-strong surface-card px-2 py-1 text-caption text-fg"
        style="left: {drag.lx + 14}px; top: {drag.ly + 10}px"
        aria-hidden="true"
        data-drag-label
      />
    {/if}
  {/if}
  {#if question}
    <ArchiveQuestion {question} folder={question.folder ? nameOf(question.folder) : root.name} />
  {/if}
</div>

<ConfirmDialog
  open={deleting !== null}
  title={t('files.deleteTitle')}
  text={deleteText}
  confirm={{ label: t('files.deleteConfirm'), danger: true }}
  onconfirm={() => void confirmDelete()}
  oncancel={() => (deleting = null)}
>
  <!-- Several: what goes, in a card, the first few by name. -->
  {#if deleting && deleting.length > 1}
    <CardList data-delete-list>
      {#each deleting.slice(0, DELETE_SHOWN) as path (path)}
        <div class="flex min-h-row-card min-w-0 items-center gap-icon px-3 py-1.5 text-row">
          <FileTypeIcon name={nameOf(path)} folder={!!entryAt(path)?.isDir} />
          <CutText text={visibleText(nameOf(path))} tip class="flex-1" />
        </div>
      {/each}
      {#if deleting.length > DELETE_SHOWN}
        <div class="flex min-h-row-card items-center px-3 py-1.5 text-row text-muted">
          {t('files.archive.more', { n: deleting.length - DELETE_SHOWN })}
        </div>
      {/if}
    </CardList>
  {/if}
</ConfirmDialog>

<NewPasswordDialog
  open={locking !== null}
  title={t('files.lock.compressTitle')}
  formats={locking
    ? [
        { format: 'zip', name: archiveName(locking, 'zip') },
        { format: 'sevenZ', name: archiveName(locking, '7z') },
      ]
    : []}
  confirm={t('files.lock.compress')}
  onsubmit={compressLocked}
  oncancel={() => (locking = null)}
/>

<MoveDialog
  plan={asking}
  onmove={() => {
    if (asking) void move(asking);
  }}
  oncancel={() => (asking = null)}
/>
