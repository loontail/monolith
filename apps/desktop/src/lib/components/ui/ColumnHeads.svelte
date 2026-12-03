<script lang="ts">
  // The head of a table whose columns are resized (`ColumnWidths`): the names, and between two
  // columns an edge that is dragged, or moved with the arrows; a double click forgets the drag. The
  // edge shows its line only under the pointer, while dragged and with the keys on it: no short line
  // stands between the names at rest. The edge after the column that fills sizes the one after it. A
  // column the table left out has no head. Without a head row: ColumnEdges.
  import { i18n } from '$lib/i18n/index.svelte';
  import { cn } from '$lib/utils';
  import CutText from './CutText.svelte';
  import ResizeHandle from './ResizeHandle.svelte';
  import type { ColumnHeadsProps } from './types';

  let { columns, heads, cell, class: className, ...rest }: ColumnHeadsProps = $props();
  const t = i18n.t;

  const specOf = (id: string) => columns.specs.find((s) => s.id === id);
  /** The column the line after head `i` sizes, and whether it stands after the line. */
  function sized(i: number): { id: string; label: string; reverse: boolean } | null {
    const here = heads[i];
    const next = heads[i + 1];
    if (!here || !next) return null;
    if (!specOf(here.id)?.fill) return { id: here.id, label: here.label, reverse: false };
    return specOf(next.id)?.fill ? null : { id: next.id, label: next.label, reverse: true };
  }
</script>

<div
  {...rest}
  class={cn('flex h-8 shrink-0 items-center border-b border-line text-label text-faint', className)}
  data-column-heads
>
  {#each heads as head, i (head.id)}
    {@const fill = specOf(head.id)?.fill ?? false}
    {@const line = sized(i)}
    {#if fill || columns.width(head.id) > 0}<span
        class={cn('relative flex h-full min-w-0 items-center', fill ? 'flex-1' : 'shrink-0', head.class)}
        style:width={fill ? undefined : `${columns.width(head.id)}px`}
        data-column={head.id}
      >
        <CutText text={head.label} tip />
        {@render cell?.(head.id)}
        {#if line && columns.width(line.id) > 0}
          <ResizeHandle
            axis="x"
            class="absolute inset-y-0 -right-[3px]"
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
      </span>{/if}
  {/each}
</div>
