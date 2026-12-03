<script lang="ts">
  // The edges between the columns of a table that has no head row (`ColumnWidths`), over its whole
  // height: laid over the list in its positioned parent, they leave every click but their own 3 px to
  // the rows. An edge is dragged, or moved with the arrows; a double click forgets the drag. Its line
  // shows only under the pointer, while dragged and with the keys on it. The edge after the column
  // that fills sizes the one after it. The columns are named as ColumnHeads takes them; a head's
  // class is not drawn here.
  import { i18n } from '$lib/i18n/index.svelte';
  import { cn } from '$lib/utils';
  import ResizeHandle from './ResizeHandle.svelte';
  import type { ColumnEdgesProps } from './types';

  let { columns, heads, class: className, ...rest }: ColumnEdgesProps = $props();
  const t = i18n.t;

  const specOf = (id: string) => columns.specs.find((s) => s.id === id);
  /** The column the edge after column `i` sizes, and whether it stands after the edge. */
  function sized(i: number): { id: string; label: string; reverse: boolean } | null {
    const here = heads[i];
    const next = heads[i + 1];
    if (!here || !next) return null;
    if (!specOf(here.id)?.fill) return { id: here.id, label: here.label, reverse: false };
    return specOf(next.id)?.fill ? null : { id: next.id, label: next.label, reverse: true };
  }
</script>

<div {...rest} class={cn('pointer-events-none absolute inset-0 flex', className)} data-column-edges>
  {#each heads as head, i (head.id)}
    {@const fill = specOf(head.id)?.fill ?? false}
    {@const edge = sized(i)}
    {#if fill || columns.width(head.id) > 0}<span
        class={cn('relative h-full min-w-0', fill ? 'flex-1' : 'shrink-0')}
        style:width={fill ? undefined : `${columns.width(head.id)}px`}
        data-column={head.id}
      >
        {#if edge && columns.width(edge.id) > 0}
          <ResizeHandle
            axis="x"
            class="pointer-events-auto absolute inset-y-0 -right-[2px] w-[3px]"
            value={columns.width(edge.id)}
            min={specOf(edge.id)?.min ?? 0}
            max={columns.most(edge.id)}
            default={columns.initial(edge.id)}
            reverse={edge.reverse}
            label={t('ui.columns.width', { column: edge.label })}
            onchange={(width) => columns.set(edge.id, width)}
            onreset={() => columns.reset(edge.id)}
            data-column-resize={edge.id}
          />
        {/if}
      </span>{/if}
  {/each}
</div>
