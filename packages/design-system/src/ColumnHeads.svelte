<script lang="ts">
  // The head of a table whose columns are resized (`ColumnWidths`): the names, and between two
  // columns an edge that is dragged, or moved with the arrows; a double click forgets the drag. An
  // edge before the column that fills sizes the column before it, one after it the column after it:
  // the dragged edge follows the pointer. A column the table left out has no head
  // and no edge. Plain, the edge shows its line only under the pointer, while dragged and with the
  // keys on it. `ruled`: a table's head drawn as one, a line along its top and its foot and a rule at
  // the right edge of every column but the last, from the one line to the other (the table carries
  // them on down its rows); the edge's line lies on its rule, a step stronger under the pointer and
  // while dragged. Without a head row: ColumnEdges.
  import { i18n } from '$lib/i18n/index.svelte';
  import { cn } from './base/utils';
  import CutText from './CutText.svelte';
  import ResizeHandle from './ResizeHandle.svelte';
  import type { ColumnHeadsProps } from './types';

  let { columns, heads, cell, ruled = false, class: className, ...rest }: ColumnHeadsProps = $props();
  const t = i18n.t;

  const specOf = (id: string) => columns.specs.find((s) => s.id === id);
  /** The heads of the columns the table shows. */
  let shown = $derived(heads.filter((h) => specOf(h.id)?.fill || columns.width(h.id) > 0));
  let ids = $derived(shown.map((h) => h.id));
  /** The column the line after column `i` sizes (`ColumnWidths.edge`), with its name. */
  function sized(i: number): { id: string; label: string; reverse: boolean } | null {
    const edge = columns.edge(ids, i);
    const head = edge && shown.find((h) => h.id === edge.id);
    return edge && head ? { ...edge, label: head.label } : null;
  }
</script>

<div
  {...rest}
  class={cn(
    'flex shrink-0 items-center',
    ruled
      ? 'ruled h-7 text-caption font-medium text-muted'
      : 'h-8 border-b border-line text-label text-faint',
    className,
  )}
  data-column-heads
  data-ruled={ruled ? '' : undefined}
>
  {#each shown as head, i (head.id)}
    {@const fill = specOf(head.id)?.fill ?? false}
    {@const line = sized(i)}
    <span
      class={cn(
        'relative flex h-full min-w-0 items-center',
        fill ? 'flex-1' : 'shrink-0',
        ruled && i < shown.length - 1 && 'rule',
        head.class,
      )}
      style:width={fill ? undefined : `${columns.width(head.id)}px`}
      data-column={head.id}
    >
      <CutText text={head.label} tip class="min-w-0" />
      {@render cell?.(head.id)}
      {#if line}
        <!-- Ruled, its line (the middle of its 7 px) lies on the column's rule. -->
        <ResizeHandle
          axis="x"
          class={ruled
            ? 'absolute inset-y-0 -right-handle-out w-handle'
            : 'absolute inset-y-0 -right-handle-out'}
          value={columns.width(line.id)}
          min={specOf(line.id)?.min ?? 0}
          max={columns.most(line.id)}
          default={columns.initial(line.id)}
          reverse={line.reverse}
          label={t('ui.columns.width', { column: line.label })}
          onchange={(width) => columns.set(line.id, width)}
          onreset={() => columns.reset(line.id)}
          data-column-resize={line.id}
        />
      {/if}
    </span>
  {/each}
</div>

<style>
  /* The table's ground, its top and foot lines inside it, edge to edge. */
  .ruled {
    background-color: var(--surface);
    box-shadow:
      inset 0 1px 0 var(--line),
      inset 0 -1px 0 var(--line);
  }
  /* The rule at a column's right edge, from the top line to the foot line, under its edge. */
  .rule::after {
    content: '';
    position: absolute;
    inset-block: 0;
    right: 0;
    width: 1px;
    background-color: var(--line);
    pointer-events: none;
  }
  /* Under the pointer and while dragged, the edge's line on the rule takes the edge's colour. */
  .ruled :global([data-column-resize]:is(:hover, [data-dragging]) > span) {
    background-color: var(--edge);
  }
  @media (forced-colors: active) {
    .ruled {
      border-block: 1px solid GrayText;
    }
    .rule::after {
      forced-color-adjust: none;
      background-color: GrayText;
    }
  }
</style>
