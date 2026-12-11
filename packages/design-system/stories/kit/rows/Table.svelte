<script lang="ts">
  // A commit list as Git's graph draws it, for the stories of ColumnHeads and ColumnEdges: a head row
  // (`head`, ruled or plain) over the rows, whose cells are as wide as the columns, and the edges over
  // the rows (`edges`: none, the pointer's only under a head that has them for the keys, or taking
  // the keys themselves where there is no head). Ruled, the rules run on down the rows.
  import ColumnEdges from '../../../src/ColumnEdges.svelte';
  import ColumnHeads from '../../../src/ColumnHeads.svelte';
  import { ruledGround, type ColumnWidths } from '../../../src/columns.svelte';
  import { ArrowDown } from '../../../src/icons';
  import { COMMITS, HEADS } from './columns';

  let {
    columns,
    width,
    head = true,
    ruled = false,
    edges = 'none',
  }: {
    columns: ColumnWidths;
    width: number;
    head?: boolean;
    ruled?: boolean;
    edges?: 'none' | 'pointer' | 'keys';
  } = $props();

  /** The columns the table shows. */
  let shown = $derived(HEADS.filter((h) => h.id === 'message' || columns.width(h.id) > 0));
  /** The px where each shown column but the last ends: its rule. */
  let rules = $derived.by(() => {
    let at = 0;
    return shown.slice(0, -1).map((h) => (at += columns.width(h.id)) - 1);
  });

  const text = (commit: (typeof COMMITS)[number], id: string) =>
    id === 'graph' ? '●' : id in commit ? commit[id as keyof typeof commit] : '';
</script>

<div class="overflow-hidden rounded-md surface-card" style:width="{width}px">
  <div bind:clientWidth={columns.room}>
    {#if head}
      <ColumnHeads {columns} heads={HEADS} {ruled}>
        {#snippet cell(id)}
          {#if id === 'when'}<ArrowDown size={12} class="ml-1 shrink-0" />{/if}
        {/snippet}
      </ColumnHeads>
    {/if}
  </div>
  <div class="relative text-row" data-ruled-rows style:--rules={ruled ? ruledGround(rules) : 'none'}>
    {#each COMMITS as commit (commit.message)}
      <div class="flex h-7 items-center">
        {#each shown as column (column.id)}
          <span
            class={[
              'min-w-0 shrink-0 truncate px-2',
              column.id === 'when' && 'text-right text-muted',
              column.id === 'refs' && 'text-muted',
            ]}
            style:width="{columns.width(column.id)}px"
          >
            {text(commit, column.id)}
          </span>
        {/each}
      </div>
    {/each}
    {#if edges !== 'none'}<ColumnEdges {columns} heads={HEADS} keys={edges === 'keys'} />{/if}
  </div>
</div>
