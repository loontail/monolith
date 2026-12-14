<script lang="ts">
  // A file's diff: the changed lines with three around each change,
  // longer runs folded into a row that opens, unified or the two sides beside each other. Lines are picked
  // on their numbers; the picked lines, else the current run of changes, are staged, unstaged or
  // discarded from the Git tab's line strip (`tools: 'strip'`) or from a small bar over the picked lines
  // (`tools: 'bar'`, the file tab). Windowed: some 120 rows are in the page, the tints reach the end of
  // the longest line. The text is the repository's: hidden characters show as tokens. The edge between
  // the two sides moves; the window keeps the old side's share. A file the editor has a grammar for
  // is code in the editor's colours, every line of it (each side read as one text by that grammar,
  // $lib/git/diff/syntax), the colours filling in as each side is read; any other text is plain, its
  // unchanged lines quiet. Only where lines can be staged are picked ones drawn:
  // their number cells filled, the buttons counting them; a diff that is only read marks nothing.
  // Another file or side asked for: the diff that shows stays, as it was, for a moment (Steady), then
  // gives way to a spinner until the other is read, which then shows from its top (`shows` says which
  // shows: none once it gave way).
  import { untrack } from 'svelte';
  import {
    Button,
    ContextMenu,
    DiffRow,
    EmptyState,
    ErrorState,
    LoadingState,
    Notice,
    ResizeHandle,
    Steady,
  } from '@monolith/design-system';
  import type { DiffRun, DiffLine as RowLine } from '@monolith/design-system';
  import { Ban, Copy, Maximize2, Minus, Plus, Trash2 } from '@monolith/design-system/icons';
  import { isHidden, visibleText } from '@monolith/design-system/visibleText';
  import { LineWords } from '@monolith/design-system/diffWords';
  import { git } from '$lib/git';
  import { gitApi, type DiffSource, type DiffWhat } from '$lib/git/api';
  import { DiffDoc, type LineOp } from '$lib/git/diff/doc.svelte';
  import { loadSyntax, type Syntax } from '$lib/git/diff/load';
  import { rowsOf, widthOf, type Line, type Row } from '$lib/git/diff/rows';
  import type { DiffColours, DiffSide } from '$lib/git/diff/syntax';
  import { blockAt, editLine, nextBlock } from '$lib/git/diff/selection';
  import { failureText } from '$lib/git/words';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { TabTarget } from '$lib/layout/strip';
  import { layout as windowLayout } from '$lib/stores';
  import { PANES } from '$lib/stores/layout.svelte';
  import { copyText } from '$lib/workspace/external';
  import VisibleText from '../cards/VisibleText.svelte';
  import ImageDiff from './ImageDiff.svelte';
  import LineStrip from './LineStrip.svelte';
  import SubmoduleDiff from './SubmoduleDiff.svelte';
  import { primaryCaps } from './toolbar';

  interface Props {
    repoId: string;
    source: DiffSource;
    layout?: 'unified' | 'split';
    tools?: 'strip' | 'bar' | 'none';
    visible?: boolean;
    /** The file in a root, for the work tree's side of a picture. */
    target?: TabTarget | null;
    /** Opens Edit at a line of the file as it is now. */
    onopen?: (line: number) => void;
    /** Another diff of the same file is asked for ("Show unstaged"). */
    onsource?: (source: DiffSource) => void;
    /** What the diff that was read is (text, a picture, a submodule …); null while there is none. */
    what?: DiffWhat | null;
    /** The source whose diff shows; null until one was read. */
    shows?: DiffSource | null;
  }

  let {
    repoId,
    source: asked,
    layout = 'unified',
    tools = 'none',
    visible = true,
    target = null,
    onopen,
    onsource,
    what = $bindable(null),
    shows = $bindable(null),
  }: Props = $props();
  const t = i18n.t;
  const id = $props.id();

  /** Rows drawn above and below what shows, and the most there are. */
  const OVER = 20;
  const MOST = 120;
  /** The pane's padding above and below the rows, px. */
  const PAD = 10;
  /** A fold's and a note's height, px. */
  const BAND = 28;

  let repo = $derived(git.repo(repoId) ?? null);
  const doc = new DiffDoc({
    api: gitApi,
    repo: () => repo,
    source: () => asked,
    visible: () => visible,
  });
  doc.follow();
  /**
   * What shows: the asked source as the checkout is now (a new file that was staged meanwhile …),
   * once its diff was read; the one before until then.
   */
  let source = $derived(doc.sourceShown ?? doc.source);
  /** The diff that showed gave way to the other's wait. */
  let away = $state(false);
  $effect(() => {
    shows = away ? null : doc.sourceShown;
  });

  // The checkout is kept fresh while its diff shows.
  $effect(() => {
    if (visible && repo) return repo.look('panel');
  });

  let diff = $derived(doc.diff);
  $effect(() => {
    what = diff?.what ?? null;
  });
  let all = $derived(
    diff && diff.what === 'text' ? rowsOf(diff, doc.lines, { layout, open: doc.open, whole: doc.whole }) : [],
  );
  /** The rows of the list; the notes stand above and below it. */
  let rows = $derived(all.filter((r): r is Exclude<Row, { kind: 'note' }> => r.kind !== 'note'));
  let notes = $derived(all.filter((r) => r.kind === 'note').map((r) => r.note));
  let actions = $derived(doc.actions());
  /** Lines can be staged or unstaged here: picked ones are drawn, and the buttons count them. */
  let stages = $derived(actions === 'work' || actions === 'staged');

  // ---- Syntax ----

  const NEWLINE = String.fromCharCode(10);

  /** The module of the colours, once it is loaded. */
  let kit = $state.raw<Syntax | null>(null);
  void loadSyntax().then(
    (k) => (kit = k),
    () => {
      // Plain text: the lines are all there.
    },
  );
  /** The editor's grammar of the file: its lines are code, the unchanged ones not quiet. */
  let grammar = $derived(kit && doc.lines.length > 0 ? kit.grammarOf(source.path, doc.lines) : null);
  /** The colours of the lines, of this file's diff; null while there are none. */
  let colours = $state.raw<DiffColours | null>(null);
  /** Counts the sides that were coloured: the rows drawn take their runs again. */
  let painted = $state(0);
  $effect(() => {
    const lines = doc.lines;
    const path = source.path;
    const [k, g] = [kit, grammar];
    if (untrack(() => colours)?.path !== path) colours = null;
    if (!k || !g || lines.length === 0) return;
    const job = { stopped: false };
    void k
      .parserOf(g)
      .then((parser) => {
        if (!parser || job.stopped) return;
        const next = new k.DiffColours(path, lines);
        // The rows keep the colours they have until a side of the new reading is coloured.
        return next.parse(parser, job, () => {
          colours = next;
          painted++;
        });
      })
      .catch(() => {
        // Plain text: the lines are all there.
      });
    return () => {
      job.stopped = true;
    };
  });
  /** The words that changed in each changed line, from the line it takes the place of. */
  let changes = $derived(new LineWords(doc.lines));

  /** A line's runs on a side, where the file is coloured. */
  function runsOf(line: Line, side: DiffSide = 'new'): readonly DiffRun[] | null {
    void painted;
    return colours?.runs(line, side) ?? null;
  }

  // ---- Geometry ----

  let scroller = $state<HTMLElement>();
  let lh = $state(21);
  let top = $state(0);
  let height = $state(600);
  $effect(() => {
    if (!scroller) return;
    const value = parseFloat(getComputedStyle(scroller).getPropertyValue('--lh-code'));
    if (value > 0) lh = value;
  });

  const tall = (row: Row) => (row.kind === 'line' || row.kind === 'pair' ? lh : BAND);
  let offsets = $derived.by(() => {
    const at = new Float64Array(rows.length + 1);
    for (let i = 0; i < rows.length; i++) at[i + 1] = (at[i] ?? 0) + tall(rows[i] as Row);
    return at;
  });
  let total = $derived(offsets[rows.length] ?? 0);

  /** The row at a height of the list. */
  function rowAt(y: number): number {
    let [lo, hi] = [0, rows.length - 1];
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if ((offsets[mid] ?? 0) <= y) lo = mid;
      else hi = mid - 1;
    }
    return Math.max(0, lo);
  }

  /** The notes above the rows (a rename, a mode), px. */
  let lead = $derived(notes.filter((n) => n !== 'truncated').length * BAND);
  let from = $derived(Math.max(0, rowAt(top - lead - PAD) - OVER));
  let to = $derived(Math.min(rows.length, rowAt(top - lead + height) + OVER + 1, from + MOST));
  let shown = $derived(rows.slice(from, to).map((row, k) => ({ row, i: from + k })));

  /** How wide the numbers are. */
  let digits = $derived(String(doc.lines.reduce((n, l) => Math.max(n, l.old ?? 0, l.new ?? 0), 0)).length);
  const gutter = (n: number) => `max(24px, ${n}ch)`;
  /** Columns of the widest line of a side. */
  const widest = (side: 'old' | 'new' | 'both') =>
    widthOf(
      side === 'both'
        ? doc.lines
        : doc.lines.filter((l) => l.kind === 'context' || l.kind === (side === 'old' ? 'del' : 'add')),
      isHidden,
    );
  /** How wide a half of the two sides is with its widest line: its edges, number, sign and gaps. */
  const half = (n: number) => `calc(64px + ${gutter(digits)} + ${n}ch)`;
  let halves = $derived({ old: half(widest('old')), new: half(widest('new')) });
  /** The old side's share of the split, per mille. */
  const SPLIT = PANES.diffSplit;
  let share = $derived(windowLayout.paneWidth('diffSplit') ?? SPLIT.default);
  /**
   * Unified: as wide as the longest line. Split: the halves share what is seen of the list, and the list
   * scrolls sideways as far as a half reaches past its own; both halves move together.
   */
  let width = $derived.by(() => {
    if (layout === 'unified') return `max(100%, calc(64px + ${gutter(digits)} + ${widest('both')}ch))`;
    const a = share / 10;
    return `max(100%, calc(${100 - a}% + ${halves.old}), calc(${a}% + ${halves.new}))`;
  });
  /** What is seen of the list, px: a split row stays in it while the list scrolls sideways. */
  let seen = $state(0);
  let left = $state(0);
  const px = (mille: number) => Math.round((seen * mille) / 1000);
  const mille = (at: number) => (seen > 0 ? Math.round((at / seen) * 1000) : SPLIT.default);
  function keep(at: number): void {
    const next = mille(at);
    windowLayout.setPaneWidth('diffSplit', next === SPLIT.default ? null : next);
  }

  // ---- What a row is ----

  const rowLine = (line: Line): RowLine => ({
    kind: line.kind,
    old: line.old,
    new: line.new,
    text: line.text,
  });

  /** The line of a row a click or a key means; a split row's side by its number or its half. */
  function lineOf(row: Row | undefined, side: 'old' | 'new' | null = null): Line | null {
    if (!row) return null;
    if (row.kind === 'line') return row.line;
    if (row.kind !== 'pair') return null;
    if (side === 'old') return row.left;
    if (side === 'new') return row.right;
    // The changed side first: that is what is picked.
    if (row.left?.kind === 'del') return row.left;
    return row.right ?? row.left;
  }

  /** A line an action applies to: picked, or, while none is, of the current run in the Git tab. */
  const marked = (line: Line | null) =>
    line !== null &&
    (doc.picked.has(line.at) ||
      (tools === 'strip' && doc.picked.size === 0 && line.block >= 0 && line.block === doc.current));

  const picked = (row: Row) =>
    row.kind === 'line'
      ? doc.picked.has(row.line.at)
      : row.kind === 'pair' &&
        ((row.left !== null && doc.picked.has(row.left.at)) ||
          (row.right !== null && doc.picked.has(row.right.at)));

  /** A line without text: its option still has a name for a screen reader. */
  const blank = (row: Row) =>
    row.kind === 'line'
      ? row.line.text === ''
      : row.kind === 'pair' && (row.left?.text ?? '') === '' && (row.right?.text ?? '') === '';

  // ---- The cursor of the keys ----

  let cursor = $state(-1);
  /** The first row of the current run, where the keys start. */
  function start(): number {
    const block = doc.current === null ? undefined : doc.blocks[doc.current];
    const at = block ? rows.findIndex((r) => lineOf(r)?.at === block.from) : -1;
    return Math.max(0, at);
  }

  function reveal(i: number): void {
    if (!scroller) return;
    const y = lead + PAD + (offsets[i] ?? 0);
    const h = tall(rows[i] as Row);
    if (y < scroller.scrollTop) scroller.scrollTop = y - PAD;
    else if (y + h > scroller.scrollTop + scroller.clientHeight)
      scroller.scrollTop = y + h - scroller.clientHeight + PAD;
  }

  function go(i: number, extend = false): void {
    if (rows.length === 0) return;
    const next = Math.max(0, Math.min(rows.length - 1, i));
    // Shift and an arrow pick from the line the cursor leaves.
    const was = lineOf(rows[cursor < 0 ? next : cursor]);
    cursor = next;
    reveal(next);
    const line = lineOf(rows[next]);
    if (extend && line) {
      if (doc.anchor === null && was) doc.anchor = was.at;
      doc.pick(line.at, true);
    }
  }

  /** The next or the last run of changes becomes current, and shows. */
  function block(step: 1 | -1): void {
    const next = nextBlock(doc.blocks, doc.current, step);
    if (!next) return;
    doc.current = next.id;
    const i = rows.findIndex(
      (r) => lineOf(r)?.at === next.from || (r.kind === 'pair' && r.right?.at === next.from),
    );
    if (i >= 0) {
      cursor = i;
      reveal(i);
    }
  }

  /** The fold a row is opens or closes. */
  function unfold(row: Row): void {
    if (row.kind !== 'fold' || !row.openable) return;
    if (!doc.open.delete(row.id)) doc.open.add(row.id);
  }

  // ---- Acting on lines ----

  function act(op: LineOp, lines?: number[]): void {
    void doc.act(op, lines);
  }

  /** The strip's and Enter's way: the picked lines, else the current run. */
  function primary(): void {
    if (actions === 'work') act('stage');
    else if (actions === 'staged') act('unstage');
  }

  function showUnstaged(): void {
    if (source.kind === 'work')
      onsource?.({ kind: 'unstaged', path: source.path, from: source.from ?? null });
  }

  function open(line: Line | null): void {
    if (!line || !onopen) return;
    const n = editLine(doc.lines, line.at);
    if (n !== null) onopen(n);
  }

  // ---- The pointer: numbers pick lines, rows pick their run ----

  let dragging = $state<'old' | 'new' | null>(null);

  /** The side of the element of `target` that carries it in `key` (`data-diff-number`, `data-diff-half`). */
  function sideIn(target: EventTarget | null, key: 'diffNumber' | 'diffHalf'): 'old' | 'new' | null {
    const attribute = key === 'diffNumber' ? '[data-diff-number]' : '[data-diff-half]';
    const el = target instanceof Element ? target.closest<HTMLElement>(attribute) : null;
    const side = el?.dataset[key];
    return side === 'old' || side === 'new' ? side : null;
  }
  /** A number cell: there lines are picked. */
  const numberOf = (target: EventTarget | null) => sideIn(target, 'diffNumber');
  /** The side a split row's element is on, its number or its text. */
  const sideOf = (target: EventTarget | null) =>
    layout === 'split' ? (numberOf(target) ?? sideIn(target, 'diffHalf')) : null;

  const indexOf = (target: EventTarget | null): number => {
    const el = target instanceof Element ? target.closest<HTMLElement>('[data-row]') : null;
    return el ? Number(el.dataset.row) : -1;
  };

  function onpointerdown(event: PointerEvent): void {
    if (event.button !== 0) return;
    const i = indexOf(event.target);
    const row = rows[i];
    if (!row) return;
    if (row.kind === 'fold') return;
    const side = numberOf(event.target);
    cursor = i;
    if (side === null) {
      // A click on the text: its run of changes is the current one; text is selected as usual.
      const line = lineOf(row, sideOf(event.target));
      const own = line ? blockAt(doc.blocks, doc.lines, line.at) : null;
      if (own) doc.current = own.id;
      return;
    }
    const line = lineOf(row, layout === 'split' ? side : null);
    // A diff that is only read picks nothing: its numbers are as its text.
    if (!line || !stages) return;
    event.preventDefault();
    // The pointer's focus: no ring, the bars say what is picked.
    scroller?.focus({ preventScroll: true, focusVisible: false } as FocusOptions);
    doc.pick(line.at, event.shiftKey);
    dragging = side;
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  }

  function onpointermove(event: PointerEvent): void {
    if (dragging === null || !scroller) return;
    const box = scroller.getBoundingClientRect();
    const y = event.clientY - box.top + scroller.scrollTop - lead - PAD;
    const i = rowAt(Math.max(0, y));
    const line = lineOf(rows[i], layout === 'split' ? dragging : null);
    if (line) doc.pick(line.at, true);
  }

  function onpointerup(): void {
    dragging = null;
  }

  /**
   * The menu of lines: the changed line under the pointer is picked unless it is one of the picked. On an
   * unchanged line while none is picked the menu only copies that line. Shift+F10 and the menu key open
   * it on the list itself: then it is the line of the keys.
   */
  function oncontextmenucapture(event: MouseEvent): void {
    const own = indexOf(event.target);
    const i = own >= 0 ? own : event.target === scroller ? (cursor < 0 ? start() : cursor) : -1;
    const row = rows[i];
    const line = row && row.kind !== 'fold' ? lineOf(row, own >= 0 ? sideOf(event.target) : null) : null;
    unchanged = null;
    if (!line) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    cursor = i;
    if (line.kind === 'context') {
      if (doc.picked.size === 0) unchanged = line.at;
    } else if (!doc.picked.has(line.at)) doc.pick(line.at);
  }

  /** The unchanged line the menu was opened on while none is picked: it copies that line, nothing else. */
  let unchanged = $state<number | null>(null);
  /** What the menu acts on: the picked lines, else the current run, else nothing. */
  let menuActs = $derived(unchanged === null ? actions : 'none');

  /** The text of some lines, one under the other. */
  const textOf = (lines: readonly number[]): string =>
    lines.map((at) => doc.lines[at]?.text ?? '').join(NEWLINE);

  function ondblclick(event: MouseEvent): void {
    const row = rows[indexOf(event.target)];
    if (row && row.kind !== 'fold') open(lineOf(row, sideOf(event.target)));
  }

  // ---- Keys ----

  function onkeydown(event: KeyboardEvent): void {
    const ctrl = event.ctrlKey || event.metaKey;
    const plain = !ctrl && !event.altKey;
    const page = Math.max(1, Math.floor(height / lh) - 1);
    const here = cursor < 0 ? start() : cursor;
    const line = lineOf(rows[here]);
    switch (true) {
      case event.key === 'ArrowDown' && event.altKey:
      case event.key === 'F7' && !event.shiftKey:
      case (event.key === 'j' || event.key === 'J') && plain && !event.shiftKey:
        block(1);
        break;
      case event.key === 'ArrowUp' && event.altKey:
      case event.key === 'F7' && event.shiftKey:
      case (event.key === 'k' || event.key === 'K') && plain && !event.shiftKey:
        block(-1);
        break;
      case event.key === 'ArrowDown' && !ctrl:
        go(cursor < 0 ? here : here + 1, event.shiftKey);
        break;
      case event.key === 'ArrowUp' && !ctrl:
        go(cursor < 0 ? here : here - 1, event.shiftKey);
        break;
      case event.key === 'PageDown':
        go(here + page, event.shiftKey);
        break;
      case event.key === 'PageUp':
        go(here - page, event.shiftKey);
        break;
      case event.key === 'Home' && plain:
        go(0);
        break;
      case event.key === 'End' && plain:
        go(rows.length - 1);
        break;
      case event.key === ' ' && plain: {
        const row = rows[here];
        if (row?.kind === 'fold') unfold(row);
        else if (line) doc.toggle(line.at);
        cursor = here;
        break;
      }
      case ctrl && !event.shiftKey && event.code === 'KeyA': {
        const own = line ? blockAt(doc.blocks, doc.lines, line.at) : null;
        if (own) doc.current = own.id;
        doc.pickBlock();
        break;
      }
      case ctrl && !event.shiftKey && !event.altKey && event.code === 'KeyC': {
        // As the menu's Copy: the picked lines, else the current run. Words the pointer selected in
        // the lines are the browser's to copy.
        const selection = document.getSelection();
        if (selection && !selection.isCollapsed && scroller?.contains(selection.anchorNode)) return;
        const these = doc.these();
        if (these.length === 0) return;
        void copyText(textOf(these));
        break;
      }
      case event.key === 'Enter' && plain: {
        const row = rows[here];
        if (row?.kind === 'fold') unfold(row);
        else if (tools === 'strip' && actions !== 'none') primary();
        else open(line);
        break;
      }
      case event.key === 'Delete' && plain:
        if (actions === 'work' && (tools === 'strip' || doc.picked.size > 0)) act('discard');
        break;
      case event.key === 'Escape' && plain:
        // Picked lines go first; then the view goes back (the Git tab's Esc).
        if (!doc.clear()) return;
        break;
      default:
        return;
    }
    event.preventDefault();
    event.stopPropagation();
  }

  function onfocus(): void {
    if (cursor < 0 && rows.length > 0) cursor = start();
  }

  let active = $derived(cursor >= from && cursor < to ? `${id}-r${cursor}` : undefined);

  // A new file or side starts at the top, in the frame it shows in.
  let before: DiffSource | null = null;
  $effect.pre(() => {
    const next = source;
    untrack(() => {
      if (before !== null && (before.kind !== next.kind || before.path !== next.path)) {
        if (scroller) scroller.scrollTop = 0;
        top = 0;
      }
      before = next;
      cursor = -1;
    });
  });

  // ---- The bar over picked lines ----

  let firstPicked = $derived.by(() => {
    if (tools !== 'bar' || doc.picked.size === 0) return -1;
    const lowest = Math.min(...doc.picked);
    return rows.findIndex((r) => r.kind !== 'fold' && picked(r) && (lineOf(r)?.at ?? -1) >= lowest);
  });
  let barTop = $derived(
    firstPicked < 0 ? 0 : Math.max(4, lead + PAD + (offsets[firstPicked] ?? 0) - top - 40),
  );
  let busy = $derived(doc.busy);
  let label = $derived(t('git.diff.label', { file: visibleText(source.path) }));

  /**
   * A line action of the bar that failed: the file tab says why itself, where no strip of the checkout
   * may show. It is the checkout's failure: closed here, it is gone there too.
   */
  let failed = $derived.by(() => {
    const at = repo?.failure;
    if (tools !== 'bar' || !at) return null;
    const { op } = at;
    const lines = op.op === 'stageLines' || op.op === 'unstageLines' || op.op === 'discardLines';
    return lines && op.source.path === source.path ? at : null;
  });
</script>

{#snippet text(value: string)}<VisibleText text={value} />{/snippet}

<!-- The picked lines, counted; else the current run of changes. -->
{#snippet lineWords(op: 'stage' | 'unstage')}
  {@const n = doc.picked.size}
  {#if op === 'stage'}
    {n === 0 ? t('git.lines.stage') : n === 1 ? t('git.lines.stageOne') : t('git.lines.stageMany', { n })}
  {:else}
    {n === 0
      ? t('git.lines.unstage')
      : n === 1
        ? t('git.lines.unstageOne')
        : t('git.lines.unstageMany', { n })}
  {/if}
{/snippet}

{#snippet lineButtons(strip: boolean)}
  {#if actions === 'work'}
    <Button
      variant="ghost"
      size="sm"
      busy={busy === 'discard'}
      disabled={busy !== null}
      onclick={() => act('discard', strip ? undefined : [...doc.picked])}
      data-git-lines="discard"
    >
      {t('git.lines.discard')}
    </Button>
    <Button
      variant="quiet"
      size="sm"
      busy={busy === 'stage'}
      disabled={busy !== null}
      onclick={() => act('stage', strip ? undefined : [...doc.picked])}
      data-git-lines="stage"
    >
      {@render lineWords('stage')}
    </Button>
  {:else if actions === 'staged'}
    <Button
      variant="quiet"
      size="sm"
      busy={busy === 'unstage'}
      disabled={busy !== null}
      onclick={() => act('unstage', strip ? undefined : [...doc.picked])}
      data-git-lines="unstage"
    >
      {@render lineWords('unstage')}
    </Button>
  {:else if actions === 'showUnstaged' && onsource}
    <Button variant="quiet" size="sm" onclick={showUnstaged} data-git-lines="unstaged">
      {t('git.lines.showUnstaged')}
    </Button>
  {/if}
{/snippet}

<div
  class="relative flex min-h-0 min-w-0 flex-1 flex-col"
  data-git-diff={source.path}
  data-measure="git-diff"
>
  <Steady of={{ value: source, pending: doc.switching }} bind:late={away}>
    {#snippet children(drawn)}
      {#if tools === 'strip' && actions !== 'none' && (actions !== 'showUnstaged' || onsource)}
        <LineStrip>{@render lineButtons(true)}</LineStrip>
      {/if}
      {#if failed}
        <div class="shrink-0 px-glyph pt-2.5">
          <Notice icon={Ban} tone="error" role="alert" onclose={() => repo?.dismiss()} data-git-lines-failed>
            {visibleText(failureText(failed.failure, failed.op, repo))}
          </Notice>
        </div>
      {/if}
      {#if diff === null && doc.error}
        <div class="px-glyph py-2.5">
          <ErrorState
            scale="row"
            text={t('git.diff.failed', { reason: doc.error.message })}
            actions={[{ label: t('git.tryAgain'), onclick: () => void doc.read() }]}
          />
        </div>
      {:else if diff === null}
        {#if doc.waiting}<LoadingState scale="page" />{/if}
      {:else if diff.what === 'binary' && diff.image}
        <ImageDiff {repoId} source={drawn} {diff} {target} />
      {:else if diff.what === 'submodule'}
        <SubmoduleDiff {repoId} {diff} />
      {:else if diff.what !== 'text' || rows.length === 0}
        <div class="px-glyph py-2.5">
          {#if diff.what === 'binary'}
            <EmptyState scale="row" text={t('git.diff.binary')} />
          {:else if diff.what === 'protected'}
            <EmptyState scale="row" text={t('git.diff.protected')} />
          {:else if diff.what === 'notDownloaded'}
            <EmptyState
              scale="row"
              text={t('git.diff.notDownloaded')}
              actions={[
                { label: t('git.diff.download'), onclick: () => void repo?.act({ op: 'download', source }) },
              ]}
            />
          {:else if diff.from !== null && diff.from !== diff.path}
            <EmptyState scale="row" text={t('git.diff.renamed', { path: visibleText(diff.from) })} />
          {:else if diff.oldMode !== null && diff.newMode !== null && diff.oldMode !== diff.newMode}
            <EmptyState scale="row" text={t('git.diff.mode', { from: diff.oldMode, to: diff.newMode })} />
          {:else}
            <EmptyState scale="row" text={t('git.diff.empty')} />
          {/if}
        </div>
      {:else}
        <ContextMenu.Root>
          <ContextMenu.Trigger>
            {#snippet child({ props })}
              <div
                {...props}
                bind:this={scroller}
                bind:clientHeight={height}
                bind:clientWidth={seen}
                class="group/diff min-h-0 flex-1 overflow-auto font-mono text-code focus-inset"
                style="--diff-gutter: {gutter(digits)}; --diff-x: {left}px"
                tabindex="0"
                role="listbox"
                aria-multiselectable="true"
                aria-label={label}
                aria-activedescendant={active}
                data-row-ring
                onscroll={(e) => {
                  top = e.currentTarget.scrollTop;
                  left = e.currentTarget.scrollLeft;
                }}
                {onkeydown}
                {onfocus}
                {oncontextmenucapture}
                data-git-diff-rows={rows.length}
              >
                {#each notes.filter((n) => n !== 'truncated') as note (note)}
                  <div
                    class="flex h-7 items-center px-glyph font-sans text-label text-muted"
                    data-git-note={note}
                  >
                    {note === 'renamed'
                      ? t('git.diff.renamed', { path: visibleText(diff.from ?? '') })
                      : t('git.diff.mode', { from: diff.oldMode ?? '', to: diff.newMode ?? '' })}
                  </div>
                {/each}
                <!-- svelte-ignore a11y_no_static_element_interactions (the pointer picks lines on their numbers) -->
                <div
                  class="relative"
                  style="height: {total + 2 * PAD}px; width: {width}"
                  {onpointerdown}
                  {onpointermove}
                  {onpointerup}
                  onpointercancel={onpointerup}
                  {ondblclick}
                >
                  {#each shown as { row, i } (row.kind === 'line' ? `l${row.line.at}` : row.kind === 'pair' ? `p${row.left?.at ?? ''}:${row.right?.at ?? ''}` : `f${row.id}`)}
                    <div
                      id="{id}-r{i}"
                      role="option"
                      aria-selected={picked(row)}
                      class={['absolute inset-x-0', i === cursor && 'group-focus-visible/diff:focus-cursor']}
                      style="top: {PAD + (offsets[i] ?? 0)}px"
                      data-row={i}
                    >
                      {#if blank(row)}<span class="sr-only">{t('git.diff.blank')}</span>{/if}
                      {#if row.kind === 'line'}
                        <DiffRow
                          row={rowLine(row.line)}
                          selected={stages && doc.picked.has(row.line.at)}
                          current={marked(row.line)}
                          runs={runsOf(row.line)}
                          changed={changes.of(row.line.at)}
                          code={grammar !== null}
                          {text}
                        />
                      {:else if row.kind === 'pair'}
                        <!-- In what is seen of the list; each half's lines move by what it was scrolled. -->
                        <div
                          class="sticky left-0 grid"
                          style="width: {seen > 0 ? `${seen}px` : '100%'}"
                          style:grid-template-columns="{share / 10}% minmax(0, 1fr)"
                        >
                          {#each [row.left, row.right] as line, side (side)}
                            {@const name = side === 0 ? 'old' : 'new'}
                            <div class="min-w-0 overflow-hidden" data-diff-half={name}>
                              {#if line}
                                <div
                                  style="width: max(calc(100% + var(--diff-x)), {halves[
                                    name
                                  ]}); transform: translateX(calc(-1 * var(--diff-x)))"
                                >
                                  <DiffRow
                                    row={rowLine(line)}
                                    gutter={name}
                                    selected={stages && doc.picked.has(line.at)}
                                    current={marked(line)}
                                    runs={runsOf(line, name)}
                                    changed={changes.of(line.at)}
                                    code={grammar !== null}
                                    {text}
                                  />
                                </div>
                              {:else}
                                <div class="h-(--lh-code) bg-hover" aria-hidden="true"></div>
                              {/if}
                            </div>
                          {/each}
                        </div>
                      {:else if row.openable}
                        <!-- The row is the option the list's keys open; a button inside an option would be
                         a control in a control (axe nested-interactive). The pointer opens it here, a
                         control to it (`data-press`: the arrow, and a veil as it is pressed). -->
                        <div class="border-y border-line">
                          <!-- svelte-ignore a11y_click_events_have_key_events (its list has the keys) -->
                          <!-- svelte-ignore a11y_no_static_element_interactions (the option is the control) -->
                          <div
                            class="sticky left-0 flex h-control-sm w-full max-w-[min(100%,100cqw)] items-center gap-2 px-glyph text-left font-sans text-label text-faint select-none over:bg-hover over:text-fg down:veil-pressed"
                            onclick={() => unfold(row)}
                            data-press
                            data-git-fold={row.count}
                          >
                            <Maximize2 size={14} />
                            {row.open ? t('git.diff.hideUnchanged') : t('git.diff.showUnchanged')}
                          </div>
                        </div>
                      {:else}
                        <DiffRow row={{ kind: 'fold', from: row.id, count: row.count, text: '' }} />
                      {/if}
                    </div>
                  {/each}
                </div>
                {#if notes.includes('truncated')}
                  <div
                    class="sticky left-0 flex h-7 items-center gap-3 px-glyph font-sans text-label text-muted"
                  >
                    {t('git.diff.truncated')}
                    {#if onopen}
                      <Button variant="link" size="sm" onclick={() => onopen?.(1)}>
                        {t('git.diff.openFile')}
                      </Button>
                    {/if}
                  </div>
                {/if}
              </div>
            {/snippet}
          </ContextMenu.Trigger>
          <ContextMenu.Content label={t('git.lines.menu')}>
            {#if menuActs === 'work'}
              <ContextMenu.Item icon={Plus} onselect={() => act('stage')}>
                {@render lineWords('stage')}
              </ContextMenu.Item>
            {:else if menuActs === 'staged'}
              <ContextMenu.Item icon={Minus} onselect={() => act('unstage')}>
                {@render lineWords('unstage')}
              </ContextMenu.Item>
            {/if}
            <ContextMenu.Item
              icon={Copy}
              keys={primaryCaps('KeyC').join(' ')}
              onselect={() => void copyText(textOf(unchanged === null ? doc.these() : [unchanged]))}
            >
              {t('git.lines.copy')}
            </ContextMenu.Item>
            {#if menuActs === 'work'}
              <ContextMenu.Divider />
              <ContextMenu.Item icon={Trash2} danger keys="Del" onselect={() => act('discard')}>
                {t('git.lines.discard')}
              </ContextMenu.Item>
            {/if}
          </ContextMenu.Content>
        </ContextMenu.Root>
        {#if layout === 'split' && seen > 0}
          <!-- Over the list, beside its rows: a separator is no option of the list. -->
          <ResizeHandle
            axis="x"
            class="absolute bottom-0 -translate-x-1/2"
            style="left: {px(share)}px; height: {height}px"
            label={t('git.diff.splitWidth')}
            value={px(share)}
            min={px(SPLIT.min)}
            max={px(SPLIT.max)}
            default={px(SPLIT.default)}
            onchange={(at) => windowLayout.setPaneWidth('diffSplit', mille(at), false)}
            onend={keep}
            onreset={() => windowLayout.setPaneWidth('diffSplit', null)}
            data-git-diff-edge
          />
        {/if}
        {#if firstPicked >= 0 && actions !== 'none'}
          <div
            class="absolute right-glyph z-sticky flex gap-1 rounded-md border border-line surface-card p-1 shadow-pop"
            style="top: {barTop}px"
            data-git-linebar-float
          >
            {@render lineButtons(false)}
          </div>
        {/if}
      {/if}
    {/snippet}
  </Steady>
</div>
