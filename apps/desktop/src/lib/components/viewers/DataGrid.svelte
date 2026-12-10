<script module lang="ts">
  import { ColumnStore } from '$lib/components/ui';

  /**
   * The widths dragged in the tables seen in this run. Never written: a file's columns are the
   * file's, not the app's to keep.
   */
  const dragged = new ColumnStore(() => null);
</script>

<script lang="ts">
  // A table's rows as a grid: CSV and TSV, sheets, database
  // tables. Only the rows in view are in the page, so millions of rows scroll like a few. Cells are
  // text nodes, whatever they look like: a formula, a link or markup in a cell is its own text. The
  // line at the end of a column's head resizes it (a double click gives it its own width again); the
  // grid scrolls sideways when its columns are wider than it.
  import { ColumnWidths, CutText, ResizeHandle, scrollStop, sideScroll } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import { scrollRows } from '$lib/workspace/previewData';
  import { ROW_HEIGHT } from '$lib/workspace/table';
  import { keepsLine } from '../file/pane';

  export interface GridColumn {
    name: string;
    hint?: string;
    numeric?: boolean;
  }

  let {
    columns,
    widths,
    total,
    row,
    want,
    room = 0,
    table,
  }: {
    columns: readonly GridColumn[];
    /** Each column's own width, px. */
    widths: readonly number[];
    total: number;
    /** A row's cells, or null while its page loads. */
    row: (index: number) => readonly (string | null)[] | null;
    /** The rows in view changed. */
    want: (from: number, to: number) => void;
    /** Px under the last row (a viewer's bar floats there). */
    room?: number;
    /** Which table it is: the widths dragged in it stay while the app runs. Else while it shows. */
    table?: string;
  } = $props();
  const t = i18n.t;
  const uid = $props.id();

  /** The header row, which stays over the rows. */
  const HEADER = 26;
  /** Px a column may be dragged to. */
  const NARROWEST = 32;
  const WIDEST = 1600;

  let sized = $derived(
    new ColumnWidths(
      table ?? uid,
      widths.map((w, c) => ({ id: String(c), min: NARROWEST, max: WIDEST, initial: w })),
      dragged,
    ),
  );
  let shownWidths = $derived.by(() => {
    const now = sized.widths;
    return widths.map((_, c) => now[String(c)] ?? 0);
  });

  let scrollTop = $state(0);
  let height = $state(400);
  let view = $derived(scrollRows(total, ROW_HEIGHT, scrollTop, Math.max(0, height - HEADER), room));
  let shown = $derived(Array.from({ length: Math.max(0, view.to - view.from) }, (_, k) => view.from + k));
  let gutter = $derived(Math.max(48, String(total).length * 8 + 20));
  let fullWidth = $derived(gutter + shownWidths.reduce((a, b) => a + b, 0));

  $effect(() => {
    if (view.to > view.from) want(view.from, view.to);
  });
</script>

<!-- A table stands in columns under the pane's head: their lines meet the head's. -->
<div
  class="relative min-h-0 flex-1 overflow-auto font-mono text-caption focus-inset"
  bind:clientHeight={height}
  {@attach scrollStop}
  {@attach sideScroll}
  {@attach keepsLine}
  onscroll={(e) => (scrollTop = e.currentTarget.scrollTop)}
  role="grid"
  aria-rowcount={total + 1}
  aria-colcount={columns.length}
  data-grid
>
  <div
    class="sticky top-0 z-sticky flex border-b border-line surface-card"
    style:height="{HEADER}px"
    style:width="{fullWidth}px"
    role="row"
  >
    <!-- Over the heads scrolled under it, and their lines. -->
    <span class="sticky left-0 z-bar shrink-0 surface-card" style:width="{gutter}px"></span>
    {#each columns as column, c (c)}
      <!-- The last column closes the table on the right: its rows end there. -->
      <span
        class={[
          'relative flex min-w-0 shrink-0 items-center gap-1.5 border-l border-line px-2 font-sans font-medium text-fg',
          c === columns.length - 1 && 'border-r',
        ]}
        style:width="{shownWidths[c] ?? 80}px"
        role="columnheader"
        data-grid-column={c}
      >
        <CutText text={column.name} tip />
        {#if column.hint}<CutText text={column.hint} class="shrink-0 font-normal text-faint" />{/if}
        {#if c < widths.length}
          <ResizeHandle
            axis="x"
            class="absolute inset-y-0 right-0 translate-x-1/2"
            value={shownWidths[c] ?? 0}
            min={NARROWEST}
            max={WIDEST}
            default={sized.initial(String(c))}
            label={t('ui.columns.width', { column: column.name })}
            onchange={(width) => sized.set(String(c), width)}
            onreset={() => sized.reset(String(c))}
            data-grid-resize={c}
          />
        {/if}
      </span>
    {/each}
  </div>
  <div class="relative" style:height="{view.height + room}px" style:width="{fullWidth}px">
    <div class="absolute left-0" style:top="{view.top}px">
      {#each shown as i (i)}
        {@const cells = row(i)}
        <div
          class="flex border-b border-line over:bg-hover"
          style:height="{ROW_HEIGHT}px"
          role="row"
          aria-rowindex={i + 2}
        >
          <span
            class="sticky left-0 flex shrink-0 items-center justify-end surface-ground pr-2 text-faint tabular-nums"
            style:width="{gutter}px"
            data-gutter
          >
            {i + 1}
          </span>
          {#if cells}
            {#each shownWidths as w, c (c)}
              {@const cell = cells[c]}
              <span
                class={[
                  'flex min-w-0 shrink-0 items-center border-l border-line px-2 text-fg select-text',
                  c === shownWidths.length - 1 && 'border-r',
                  columns[c]?.numeric && 'justify-end tabular-nums',
                ]}
                style:width="{w}px"
                role="gridcell"
              >
                <!-- As wide as the cell: tabular digits are not what the cut measures, so a number
                     as wide as its words would be cut by a hair. -->
                {#if cell !== null && cell !== undefined}<CutText
                    text={String(cell)}
                    tip
                    class={columns[c]?.numeric ? 'flex-1 text-right' : 'flex-1'}
                  />{:else if columns[c]?.hint !== undefined}<span class="text-faint italic">
                    {t('preview.data.null')}
                  </span>{/if}
              </span>
            {/each}
          {/if}
        </div>
      {/each}
    </div>
  </div>
</div>
