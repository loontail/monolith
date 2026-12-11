<script lang="ts">
  // The edges between the columns of a table (`ColumnWidths`), over its whole height: laid over the
  // list in its positioned parent, they leave every click but their own 3 px to the rows. An edge is
  // dragged, or moved with the arrows; a double click forgets the drag. Its line, on the column's
  // right edge pixel where a table draws its rule, shows only under the pointer, while dragged and
  // with the keys on it. An edge before the column that fills sizes the column before it, one after
  // it the column after it, so that the dragged edge follows the pointer; a column the table left out
  // has none. Under a head row that has the same edges for the keys (`keys={false}`),
  // these are the pointer's only. Under forced colours, where a table's rules drawn as its ground
  // are not, each column but the last draws its rule here. The columns are named as ColumnHeads
  // takes them; a head's class is not drawn here.
  import { i18n } from '$lib/i18n/index.svelte';
  import { cn } from './base/utils';
  import ResizeHandle from './ResizeHandle.svelte';
  import type { ColumnEdgesProps } from './types';

  let { columns, heads, keys = true, class: className, ...rest }: ColumnEdgesProps = $props();
  const t = i18n.t;

  const specOf = (id: string) => columns.specs.find((s) => s.id === id);
  /** The columns the table shows. */
  let shown = $derived(heads.filter((h) => specOf(h.id)?.fill || columns.width(h.id) > 0));
  let ids = $derived(shown.map((h) => h.id));
  /** The column the edge after column `i` sizes (`ColumnWidths.edge`), with its name. */
  function sized(i: number): { id: string; label: string; reverse: boolean } | null {
    const edge = columns.edge(ids, i);
    const head = edge && shown.find((h) => h.id === edge.id);
    return edge && head ? { ...edge, label: head.label } : null;
  }
</script>

<div {...rest} class={cn('pointer-events-none absolute inset-0 flex', className)} data-column-edges>
  {#each shown as head, i (head.id)}
    {@const fill = specOf(head.id)?.fill ?? false}
    {@const edge = sized(i)}
    <span
      class={cn('relative h-full min-w-0', fill ? 'flex-1' : 'shrink-0', i < shown.length - 1 && 'ruled')}
      style:width={fill ? undefined : `${columns.width(head.id)}px`}
      data-column={head.id}
    >
      {#if edge}
        <ResizeHandle
          axis="x"
          class="pointer-events-auto absolute inset-y-0 -right-px w-[3px]"
          value={columns.width(edge.id)}
          min={specOf(edge.id)?.min ?? 0}
          max={columns.most(edge.id)}
          default={columns.initial(edge.id)}
          reverse={edge.reverse}
          label={t('ui.columns.width', { column: edge.label })}
          onchange={(width) => columns.set(edge.id, width)}
          onreset={() => columns.reset(edge.id)}
          {...keys ? {} : { tabindex: -1 }}
          data-column-resize={edge.id}
        />
      {/if}
    </span>
  {/each}
</div>

<style>
  /* Under the pointer and while dragged, the edge's line takes the edge's colour. */
  [data-column-edges] :global([data-column-resize]:is(:hover, [data-dragging]) > span) {
    background-color: var(--edge);
  }
  @media (forced-colors: active) {
    .ruled {
      border-inline-end: 1px solid GrayText;
    }
  }
</style>
