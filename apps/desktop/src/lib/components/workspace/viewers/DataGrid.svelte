<script lang="ts">
  // A table's rows as a grid (W5-05): only the rows in view are in the page. Cells are text
  // nodes, whatever they look like: a formula, a link or markup in a cell is its own text.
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
  }: {
    columns: readonly GridColumn[];
    widths: readonly number[];
    total: number;
    /** A row's cells, or null while its page loads. */
    row: (index: number) => readonly (string | null)[] | null;
    /** The rows in view changed. */
    want: (from: number, to: number) => void;
  } = $props();
  const t = i18n.t;

  let scrollTop = $state(0);
  let height = $state(400);
  let view = $derived(scrollRows(total, ROW_HEIGHT, scrollTop, height));
  let shown = $derived(Array.from({ length: Math.max(0, view.to - view.from) }, (_, k) => view.from + k));
  let gutter = $derived(Math.max(48, String(total).length * 8 + 20));
  let fullWidth = $derived(gutter + widths.reduce((a, b) => a + b, 0));

  $effect(() => {
    if (view.to > view.from) want(view.from, view.to);
  });
</script>

<div
  class="relative min-h-0 flex-1 overflow-auto font-mono text-[12px]"
  bind:clientHeight={height}
  onscroll={(e) => (scrollTop = e.currentTarget.scrollTop)}
  role="grid"
  aria-rowcount={total + 1}
  aria-colcount={columns.length}
>
  <div
    class="sticky top-0 z-10 flex border-b border-border bg-code-head"
    style:width="{fullWidth}px"
    role="row"
  >
    <span class="sticky left-0 shrink-0 bg-code-head" style:width="{gutter}px"></span>
    {#each columns as column, c (c)}
      <span
        class="truncate border-l border-border px-2 font-sans text-[12px] leading-[26px] font-medium text-foreground"
        style:width="{widths[c] ?? 80}px"
        title={column.hint ? `${column.name} · ${column.hint}` : column.name}
        role="columnheader"
      >
        {column.name}
        {#if column.hint}<span class="font-normal text-faint">{column.hint}</span>{/if}
      </span>
    {/each}
  </div>
  <div class="relative" style:height="{view.height}px" style:width="{fullWidth}px">
    <div class="absolute left-0" style:top="{view.top}px">
      {#each shown as i (i)}
        {@const cells = row(i)}
        <div
          class="flex border-b border-border/60 hover:bg-hover"
          style:height="{ROW_HEIGHT}px"
          role="row"
          aria-rowindex={i + 2}
        >
          <span
            class="sticky left-0 shrink-0 bg-background pr-2 text-right leading-[26px] text-faint tabular-nums"
            style:width="{gutter}px"
          >
            {i + 1}
          </span>
          {#if cells}
            {#each widths as w, c (c)}
              {@const cell = cells[c]}
              <span
                class={[
                  'truncate border-l border-border/60 px-2 leading-[26px] text-body select-text',
                  columns[c]?.numeric && 'text-right tabular-nums',
                ]}
                style:width="{w}px"
                title={cell && cell.length > 24 ? cell : undefined}
                role="gridcell"
              >
                {#if cell !== null && cell !== undefined}{cell}{:else if columns[c]?.hint !== undefined}<span
                    class="text-faint/60 italic"
                  >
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
