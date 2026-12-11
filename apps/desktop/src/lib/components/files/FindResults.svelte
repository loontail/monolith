<script lang="ts">
  // The results of find in files, in place of the tree while the field has text:
  // names first, then the text results by path, one windowed list of fixed row heights. A batch that
  // arrives never moves what is under the pointer or the focus: that row stays where it is, else the
  // first row in view once the list is scrolled. A click opens a result in its tab and leaves the
  // focus here; a double click or Ctrl Enter goes to its text. Replace and Dismiss
  // are on the current row, its menu and the keys; nothing is on hover only.
  import { tick, untrack } from 'svelte';
  import { ContextMenu, ErrorState, LoadingState, scrollEdge } from '@monolith/design-system';
  import {
    ArrowUpRight,
    Copy,
    Eye,
    FolderSearch,
    FolderX,
    Replace,
    ReplaceAll,
    X,
  } from '@monolith/design-system/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { QuickOpenItem, RootInfo, SearchLine } from '$lib/ipc/bindings';
  import { copyText } from '$lib/workspace/external';
  import { type FoundFile, pathKey } from '$lib/workspace/find/merge';
  import { planFiles } from '$lib/workspace/find/plan';
  import { replacer } from '$lib/workspace/find/preview';
  import {
    buildRows,
    isStop,
    type NoteKind,
    numberWidth,
    offsets,
    type Row,
    rowAt,
    rowHeight,
  } from '$lib/workspace/find/rows';
  import { folderGlob, type FindSession } from '$lib/workspace/find/session.svelte';
  import { lineOf, type OpenHow, openResult } from '$lib/workspace/filesPanel.svelte';
  import { joinPath } from '$lib/workspace/agents';
  import { cn } from '@monolith/design-system/utils';
  import { openFile } from '$lib/workspace/open';
  import { type Marks, markOf } from '$lib/workspace/treeMarks';
  import { parentOf } from '$lib/workspace/tree';
  import FindRow from './FindRow.svelte';

  interface Props {
    session: FindSession;
    root: RootInfo;
    marks: Marks;
    /** Back to the query, with a letter typed here. */
    onquery: (letter?: string) => void;
    onreplaceall: () => void;
  }

  let { session: s, root, marks, onquery, onreplaceall }: Props = $props();
  const t = i18n.t;
  /** Rows drawn above and below the window. */
  const MORE = 8;

  // ---- Rows ----

  let top = $derived<NoteKind[]>(s.stale ? ['changed'] : []);
  let end = $derived.by<NoteKind[]>(() => {
    const out: NoteKind[] = [];
    const sum = s.summary;
    if (s.status === 'stopped') out.push('stopped');
    else if (sum?.limitHit) out.push('limit');
    if ((sum?.skippedLarge ?? 0) > 0) out.push('large');
    if ((sum?.skippedRemote ?? 0) > 0) out.push('remote');
    return out;
  });
  let rows = $derived(
    buildRows({
      names: s.namesShow ? s.names : null,
      namesMore: s.namesMore,
      files: s.files,
      collapsed: s.collapsed,
      dismissed: s.dismissed,
      context: (s.ran?.options.context ?? 0) > 0,
      top,
      end,
    }),
  );
  let tops = $derived(offsets(rows));
  let height = $derived(tops[rows.length] ?? 0);
  let stops = $derived(rows.filter(isStop));
  let numbers = $derived(
    numberWidth(
      rows.reduce((n, r) => (r.kind === 'line' || r.kind === 'context' ? Math.max(n, r.line.line) : n), 0),
    ),
  );
  let preview = $derived(
    s.showReplace && s.ran ? replacer(s.ran.options, s.replacement, s.preserveCase) : null,
  );
  let found = $derived(s.files.length > 0 || (s.namesShow && s.names.length > 0));

  const blocked = (file: FoundFile) =>
    root.readOnly
      ? ('readOnly' as const)
      : file.guarded
        ? ('guarded' as const)
        : file.lossy
          ? ('lossy' as const)
          : null;

  // ---- Windowing ----

  let scroller: HTMLElement | null = $state(null);
  let scrollTop = $state(0);
  let viewHeight = $state(600);
  let first = $derived(Math.max(0, rowAt(tops, scrollTop) - MORE));
  let last = $derived(Math.min(rows.length, rowAt(tops, scrollTop + viewHeight) + 1 + MORE));
  let shown = $derived.by(() => {
    const out = rows.slice(first, last).map((row, i) => ({ row, at: first + i }));
    const at = s.current === null ? -1 : rows.findIndex((r) => r.key === s.current);
    if (at >= 0 && (at < first || at >= last)) out.push({ row: rows[at] as Row, at });
    return out;
  });

  /**
   * The row a batch keeps in place, and how far above it the view starts: the row with the focus or
   * the one under the pointer while it is in view, else the first row in view once the list is
   * scrolled. At the top with neither, new rows come in above.
   */
  let anchor: { key: string; delta: number } | null = null;
  /** The row under the pointer. */
  let pointed: string | null = null;

  function focusedKey(): string | null {
    const el = document.activeElement;
    if (!(el instanceof HTMLElement) || !scroller?.contains(el)) return null;
    return el.closest<HTMLElement>('[data-row-key]')?.dataset.rowKey ?? null;
  }

  function remember(): void {
    const inView = (at: number) =>
      at >= 0 && (tops[at + 1] ?? 0) > scrollTop && (tops[at] ?? 0) < scrollTop + viewHeight;
    let at = -1;
    for (const key of [focusedKey(), pointed]) {
      const i = key === null ? -1 : rows.findIndex((r) => r.key === key);
      if (inView(i)) {
        at = i;
        break;
      }
    }
    if (at < 0 && scrollTop > 0) at = rowAt(tops, scrollTop);
    const row = rows[at];
    anchor = row ? { key: row.key, delta: scrollTop - (tops[at] ?? 0) } : null;
  }

  function onpointerover(event: PointerEvent): void {
    const key =
      (event.target as Element | null)?.closest<HTMLElement>('[data-row-key]')?.dataset.rowKey ?? null;
    if (key === pointed) return;
    pointed = key;
    remember();
  }

  /** The search the rows on screen are of: the anchor of another one says nothing of a new one's. */
  let anchored: unknown = null;

  $effect(() => {
    const now = tops;
    const list = rows;
    untrack(() => {
      const el = scroller;
      if (!el) return;
      // A new search's first rows (they took the place of the last one's in one step): where it
      // starts is the next effect's.
      if (s.ran !== anchored) {
        anchored = s.ran;
        return;
      }
      const at = anchor ? list.findIndex((r) => r.key === anchor?.key) : -1;
      const want = (now[at] ?? 0) + (anchor?.delta ?? 0);
      if (at >= 0 && Math.abs(el.scrollTop - want) >= 1) {
        el.scrollTop = want;
        scrollTop = el.scrollTop;
        s.scrollTop = scrollTop;
      }
      // The row the next batch keeps in place.
      remember();
    });
  });

  // A new search starts at the top; a list shown again where it was.
  $effect(() => {
    const el = scroller;
    void s.ran;
    if (!el) return;
    untrack(() => {
      el.scrollTop = s.scrollTop;
      scrollTop = el.scrollTop;
      remember();
    });
  });

  function onscroll(): void {
    scrollTop = scroller?.scrollTop ?? 0;
    s.scrollTop = scrollTop;
    remember();
  }

  function into(key: string): void {
    const at = rows.findIndex((r) => r.key === key);
    const el = scroller;
    if (at < 0 || !el) return;
    const y = tops[at] ?? 0;
    const h = rowHeight(rows[at] as Row);
    if (y < el.scrollTop) el.scrollTop = y;
    else if (y + h > el.scrollTop + el.clientHeight) el.scrollTop = y + h - el.clientHeight;
  }

  async function focusRow(key: string): Promise<void> {
    s.current = key;
    into(key);
    await tick();
    scroller
      ?.querySelector<HTMLElement>(`[data-row-key="${CSS.escape(key)}"]`)
      ?.focus({ preventScroll: true });
  }

  /** The list from the field: its current row, or the first one; false when it has none. */
  export function enter(): boolean {
    const key = s.current && stops.some((r) => r.key === s.current) ? s.current : stops[0]?.key;
    if (key) void focusRow(key);
    return key !== undefined;
  }

  // ---- The focus outlives its row ----

  /** The row that has the focus. */
  let held: string | null = null;
  /** The stops as they were, to find what came after the row that went. */
  let before: readonly Row[] = [];

  // The row with the focus left the list (replaced, dismissed, a note whose search runs again, a file
  // that matches no more after a change on disk): the focus, which went with it, goes on to the first
  // row after it that stays, else the last before it, else back to the query; unless the user put it
  // somewhere else meanwhile.
  $effect(() => {
    const list = stops;
    untrack(() => {
      const was = held;
      const old = before;
      before = list;
      if (was === null || list.some((r) => r.key === was)) return;
      held = null;
      const keys = new Set(list.map((r) => r.key));
      const at = old.findIndex((r) => r.key === was);
      const next =
        old.slice(at + 1).find((r) => keys.has(r.key)) ??
        old
          .slice(0, Math.max(0, at))
          .reverse()
          .find((r) => keys.has(r.key));
      void tick().then(() => {
        const now = document.activeElement;
        if (now && now !== document.body && now !== scroller) return;
        if (next && stops.some((r) => r.key === next.key)) void focusRow(next.key);
        else onquery();
      });
    });
  });

  function onfocusout(event: FocusEvent): void {
    // Away from the list (a menu or a dialog of a row is not away).
    const next = event.relatedTarget;
    if (next instanceof Element && !scroller?.contains(next) && !next.closest('[data-overlay]')) held = null;
    void tick().then(remember);
  }

  // ---- Acting on rows ----

  function openName(item: QuickOpenItem, how: OpenHow): void {
    const target = s.target(item.path);
    if (!target) return;
    openFile(target, null, {
      background: how === 'background',
      focus: how === 'go' ? 'editor' : 'none',
    });
    s.remember();
  }

  function activate(row: Row, how: OpenHow): void {
    if (row.kind === 'line') openResult(s, row.file, row.line.line, how);
    else if (row.kind === 'name') openName(row.item, how);
    else if (row.kind === 'more') s.moreNames();
    else if (row.kind === 'file') s.toggle(row.file.path);
    else if (row.kind === 'note') noteOf(row.note)?.action?.run();
  }

  /** The row leaves the list; the focus goes on to the one after it. */
  function dismiss(row: Row): void {
    if (row.kind === 'file') s.dismiss(row.file.path);
    else if (row.kind === 'line') s.dismiss(row.file.path, row.line.line);
  }

  /** The row is replaced and leaves the list; the focus goes on to the next, which the keys replace next. */
  function replaceRow(row: Row): void {
    if (!s.showReplace || s.replacing) return;
    const plan =
      row.kind === 'file'
        ? s.plan({ path: row.file.path })
        : row.kind === 'line'
          ? s.plan({ path: row.file.path, line: row.line.line })
          : null;
    if (plan && planFiles(plan) > 0) void s.replace(plan);
  }

  function noteOf(note: NoteKind): { text: string; action: { label: string; run: () => void } | null } {
    const again = { label: t('find.again'), run: () => void s.run() };
    switch (note) {
      case 'changed':
        return { text: t('find.changed'), action: again };
      case 'stopped':
        return { text: t('find.stopped'), action: again };
      case 'limit':
        return {
          text: t('find.limit', { count: s.lines.toLocaleString('en-US') }),
          action: s.lines < 100_000 ? { label: t('find.more'), run: () => s.more() } : null,
        };
      case 'large':
        return { text: t('find.large'), action: null };
      case 'remote':
        return { text: t('find.remote'), action: null };
    }
  }

  const fileOf = (row: Row): FoundFile | null =>
    row.kind === 'file' || row.kind === 'line' || row.kind === 'context' ? row.file : null;

  function letterOf(row: Row) {
    if (marks.empty) return null;
    if (row.kind === 'file') return marks.letter(markOf(root.path, row.file.path));
    if (row.kind === 'name') return marks.letter(markOf(root.path, row.item.path));
    return null;
  }

  // ---- Keys ----

  function onkeydown(event: KeyboardEvent): void {
    if (event.defaultPrevented) return;
    const at = stops.findIndex((r) => r.key === s.current);
    const row = stops[at];
    const page = Math.max(1, Math.floor((scroller?.clientHeight ?? 24) / 24) - 1);
    const go = (to: number) => {
      const next = stops[Math.max(0, Math.min(stops.length - 1, to))];
      if (next) void focusRow(next.key);
    };
    const ctrl = event.ctrlKey || event.metaKey;
    if (ctrl && event.altKey && event.key === 'Enter') {
      // As the button: only with Replace on, results there and nothing running.
      if (s.canReplaceAll) onreplaceall();
    } else if (ctrl && event.shiftKey && event.code === 'Digit1') {
      if (row) replaceRow(row);
    } else if (event.key === 'ArrowDown') go(at + 1);
    else if (event.key === 'ArrowUp') {
      if (at <= 0) onquery();
      else go(at - 1);
    } else if (event.key === 'Home') go(0);
    else if (event.key === 'End') go(stops.length - 1);
    else if (event.key === 'PageDown') go(at + page);
    else if (event.key === 'PageUp') go(at - page);
    else if (event.key === 'ArrowRight' && row?.kind === 'file') {
      if (!row.open) s.toggle(row.file.path);
      else go(at + 1);
    } else if (event.key === 'ArrowLeft' && row) {
      if (row.kind === 'file' && row.open) s.toggle(row.file.path);
      else if (row.kind === 'line') void focusRow(`f:${pathKey(row.file.path)}`);
    } else if (event.key === ' ' && row) {
      const file = fileOf(row);
      if (file) {
        if (row.kind === 'line') void focusRow(`f:${pathKey(file.path)}`);
        s.toggle(file.path);
      } else activate(row, 'stay');
    } else if (event.key === 'Enter' && row) activate(row, ctrl ? 'go' : 'stay');
    else if (event.key === 'Delete' && row) dismiss(row);
    else if (event.key === 'Escape') onquery();
    else if (event.key.length === 1 && !ctrl && !event.altKey) onquery(event.key);
    else return;
    event.preventDefault();
    event.stopPropagation();
  }

  function onfocusin(event: FocusEvent): void {
    if (event.target === scroller) enter();
    else remember();
  }

  // ---- The menu ----

  let menuFor = $state.raw<Row | null>(null);

  function oncontextmenu(event: MouseEvent): void {
    const el = (event.target as Element | null)?.closest<HTMLElement>('[data-row-key]');
    const row = rows.find((r) => r.key === el?.dataset.rowKey) ?? null;
    menuFor = row && (row.kind === 'line' || row.kind === 'file' || row.kind === 'name') ? row : null;
    if (menuFor) s.current = menuFor.key;
    else event.preventDefault();
  }

  /** The whole line as the file has it; the preview only when the file cannot be read or has changed there. */
  async function copyLine(file: FoundFile, line: SearchLine): Promise<void> {
    const now = await lineOf(root, file.path, line.line);
    await copyText(now?.startsWith(line.preview, line.previewStart) ? now : line.preview);
  }

  function narrow(folder: string, how: 'only' | 'out'): void {
    const glob = folderGlob(folder);
    if (!glob) return;
    if (how === 'only') s.include = glob;
    else s.exclude = s.exclude.trim() ? `${s.exclude.trim()}, ${glob}` : glob;
    s.showFilter = true;
    void s.run();
  }
</script>

<div class="flex min-h-0 flex-1 flex-col" data-find-results>
  {#if s.status === 'failed' && s.error?.kind === 'failed'}
    <ErrorState
      text={t('find.failed')}
      actions={[{ label: t('ui.tryAgain'), onclick: () => void s.run() }]}
    />
  {:else if !found && s.ran === null && (s.status === 'running' || s.status === 'waiting')}
    <!-- The first results are on their way (the pause after typing is part of it): what the panel
         showed before them stays meanwhile (FilesPanel's Handover). -->
    <LoadingState data-find-searching />
  {:else if !found && (s.status === 'done' || s.status === 'stopped' || s.ran !== null)}
    <!-- Of the search that ran: it stays while the next one runs, as results do. -->
    <p class="flex min-h-row-tree items-center pl-row-x text-row text-muted" role="status" data-find-none>
      {t('find.none')}
    </p>
  {/if}
  {#if rows.length > 0}
    <ContextMenu.Root>
      <ContextMenu.Trigger>
        {#snippet child({ props })}
          <div
            {...props}
            bind:this={scroller}
            bind:clientHeight={viewHeight}
            {@attach scrollEdge}
            class="relative -mx-1.5 min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-1.5 pb-1.5 focus-region"
            role="tree"
            tabindex={s.current && stops.some((r) => r.key === s.current) ? -1 : 0}
            aria-label={t('find.results')}
            {onscroll}
            {onkeydown}
            {onfocusin}
            {onfocusout}
            {onpointerover}
            onpointerleave={() => {
              pointed = null;
              remember();
            }}
            oncontextmenucapture={oncontextmenu}
          >
            <div class="relative" style:height="{height}px">
              {#each shown as { row, at } (row.key)}
                {@const file = fileOf(row)}
                {@const stop = isStop(row)}
                {@const current = s.current === row.key}
                <!-- svelte-ignore a11y_no_noninteractive_tabindex (a tree item; the tree has the keys) -->
                <div
                  class={cn(
                    'absolute inset-x-0 rounded-sm focus-inset',
                    stop && 'row-press',
                    current ? 'row-chosen' : stop && 'row-hover',
                  )}
                  style:top="{tops[at]}px"
                  role={stop ? 'treeitem' : 'presentation'}
                  aria-level={stop ? (row.kind === 'line' ? 2 : 1) : undefined}
                  aria-expanded={row.kind === 'file' ? row.open : undefined}
                  aria-selected={stop ? current : undefined}
                  tabindex={stop ? (current ? 0 : -1) : undefined}
                  data-row-key={stop ? row.key : undefined}
                  data-measure={row.kind === 'line'
                    ? 'find-line'
                    : row.kind === 'file'
                      ? 'find-file'
                      : undefined}
                  onclick={() => {
                    if (!stop) return;
                    s.current = row.key;
                    activate(row, 'stay');
                    void focusRow(row.key);
                  }}
                  ondblclick={() => {
                    if (row.kind === 'line' || row.kind === 'name') activate(row, 'go');
                  }}
                  onauxclick={(e) => {
                    if (e.button === 1 && (row.kind === 'line' || row.kind === 'name'))
                      activate(row, 'background');
                  }}
                  onmousedown={(e) => {
                    if (e.button === 1) e.preventDefault();
                  }}
                  onfocus={() => {
                    if (!stop) return;
                    s.current = row.key;
                    held = row.key;
                  }}
                >
                  <FindRow
                    {row}
                    {current}
                    {numbers}
                    replacing={preview}
                    blocked={file ? blocked(file) : null}
                    letter={letterOf(row)}
                    note={row.kind === 'note' ? noteOf(row.note) : null}
                    busy={s.replacing}
                    onreplace={() => replaceRow(row)}
                    ondismiss={() => dismiss(row)}
                  />
                </div>
              {/each}
            </div>
          </div>
        {/snippet}
      </ContextMenu.Trigger>
      <ContextMenu.Content label={t('find.results')}>
        {#if menuFor && (menuFor.kind === 'line' || menuFor.kind === 'name')}
          {@const row = menuFor}
          <ContextMenu.Item icon={Eye} keys="Enter" onselect={() => activate(row, 'stay')}>
            {t('find.open')}
          </ContextMenu.Item>
          <ContextMenu.Item icon={ArrowUpRight} keys="Ctrl Enter" onselect={() => activate(row, 'go')}>
            {t('find.openGo')}
          </ContextMenu.Item>
        {/if}
        {#if menuFor && (menuFor.kind === 'line' || menuFor.kind === 'file')}
          {@const row = menuFor}
          {@const file = row.file}
          {#if s.showReplace && !blocked(file)}
            <ContextMenu.Item
              icon={row.kind === 'file' ? ReplaceAll : Replace}
              keys="Ctrl Shift 1"
              onselect={() => replaceRow(row)}
            >
              {t('find.replaceHere')}
            </ContextMenu.Item>
          {/if}
          <ContextMenu.Item icon={X} keys="Del" onselect={() => dismiss(row)}>
            {t('find.dismiss')}
          </ContextMenu.Item>
          <ContextMenu.Divider />
          {#if row.kind === 'line'}
            {@const line = row.line}
            <ContextMenu.Item icon={Copy} onselect={() => void copyLine(file, line)}>
              {t('find.copyLine')}
            </ContextMenu.Item>
          {/if}
          <ContextMenu.Item icon={Copy} onselect={() => void copyText(joinPath(root.path, file.path))}>
            {t('find.copyPath')}
          </ContextMenu.Item>
          {#if parentOf(file.path)}
            <ContextMenu.Divider />
            <ContextMenu.Item icon={FolderSearch} onselect={() => narrow(parentOf(file.path), 'only')}>
              {t('find.onlyHere')}
            </ContextMenu.Item>
            <ContextMenu.Item icon={FolderX} onselect={() => narrow(parentOf(file.path), 'out')}>
              {t('find.leaveOut')}
            </ContextMenu.Item>
          {/if}
        {:else if menuFor?.kind === 'name'}
          {@const item = menuFor.item}
          <ContextMenu.Divider />
          <ContextMenu.Item icon={Copy} onselect={() => void copyText(joinPath(root.path, item.path))}>
            {t('find.copyPath')}
          </ContextMenu.Item>
        {/if}
      </ContextMenu.Content>
    </ContextMenu.Root>
  {/if}
</div>
