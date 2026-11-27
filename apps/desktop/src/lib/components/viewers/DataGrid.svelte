<script lang="ts">
  // A table's rows as a grid (W3-06b, W5-05; files-editor.md 2.11): CSV and TSV, sheets, database
  // tables. Only the rows in view are in the page, so millions of rows scroll like a few. Cells are
  // text nodes, whatever they look like: a formula, a link or markup in a cell is its own text.
  import { fullText, scrollStop } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import { scrollRows } from '$lib/workspace/previewData';
  import { ROW_HEIGHT } from '$lib/workspace/table';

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
  }: {
    columns: readonly GridColumn[];
    widths: readonly number[];
    total: number;
    /** A row's cells, or null while its page loads. */
    row: (index: number) => readonly (string | null)[] | null;
    /** The rows in view changed. */
    want: (from: number, to: number) => void;
    /** Px under the last row (a viewer's bar floats there). */
    room?: number;
  } = $props();
  const t = i18n.t;

  /** The header row, which stays over the rows. */
  const HEADER = 26;

  let scrollTop = $state(0);
  let height = $state(400);
  let view = $derived(scrollRows(total, ROW_HEIGHT, scrollTop, Math.max(0, height - HEADER), room));
  let shown = $derived(Array.from({ length: Math.max(0, view.to - view.from) }, (_, k) => view.from + k));
  let gutter = $derived(Math.max(48, String(total).length * 8 + 20));
  let fullWidth = $derived(gutter + widths.reduce((a, b) => a + b, 0));

  $effect(() => {
    if (view.to > view.from) want(view.from, view.to);
  });
</script>

<div
  class="relative min-h-0 flex-1 overflow-auto font-mono text-caption focus-inset"
  bind:clientHeight={height}
  {@attach scrollStop}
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
    <span class="sticky left-0 shrink-0 surface-card" style:width="{gutter}px"></span>
    {#each columns as column, c (c)}
      <span
        class="flex min-w-0 items-center gap-1.5 border-l border-line px-2 font-sans font-medium text-fg"
        style:width="{widths[c] ?? 80}px"
        role="columnheader"
      >
        <span class="truncate" use:fullText>{column.name}</span>
        {#if column.hint}<span class="shrink-0 truncate font-normal text-faint">{column.hint}</span>{/if}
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
          >
            {i + 1}
          </span>
          {#if cells}
            {#each widths as w, c (c)}
              {@const cell = cells[c]}
              <span
                class={[
                  'flex min-w-0 items-center border-l border-line px-2 text-nav select-text',
                  columns[c]?.numeric && 'justify-end tabular-nums',
                ]}
                style:width="{w}px"
                role="gridcell"
              >
                {#if cell !== null && cell !== undefined}<span class="truncate" use:fullText>
                    {cell}
                  </span>{:else if columns[c]?.hint !== undefined}<span class="text-faint italic">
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
