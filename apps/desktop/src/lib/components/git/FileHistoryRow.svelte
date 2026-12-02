<script lang="ts">
  // One commit of a file's history: its lanes with its author's mark (a merge's ring), its subject and
  // when. The names of branches and tags are the Git tab's, where the row opens the commit. Its
  // columns are as wide as the table's head says (`--col-<id>`); a node its lanes' column cuts out
  // stands pinned at the column's edge.
  import type { HTMLAttributes } from 'svelte/elements';
  import { fullText, Tip } from '$lib/components/ui';
  import { fullTime, shortAge } from '$lib/age';
  import { visibleText } from '$lib/cards/visibleText';
  import type { HistoryRow } from '$lib/git/api';
  import { avatars } from '$lib/git/avatars.svelte';
  import type { CellRow } from '$lib/git/graph/layout';
  import type { GraphNode } from '$lib/git/graph/paths';
  import { minute } from '$lib/git/minute.svelte';
  import { cn } from '$lib/utils';
  import GraphCell from './GraphCell.svelte';

  interface Props extends Omit<HTMLAttributes<HTMLDivElement>, 'id' | 'onclick'> {
    id: string;
    /** The repository: its connected host gives the authors' pictures. */
    repo: string;
    row: HistoryRow;
    cells: CellRow;
    /** How far down the list it stands, px. */
    top?: number;
    lanes: number;
    /** The row the arrows went to: Enter opens it. */
    active: boolean;
    /** How far the lanes are scrolled in their column, and its width, px. */
    shift?: number;
    graphWidth?: number;
    onclick: () => void;
  }

  let {
    id,
    repo,
    row,
    cells,
    top = 0,
    lanes,
    active,
    shift = 0,
    graphWidth,
    onclick,
    ...rest
  }: Props = $props();

  /** A merge stands for no one author: a ring, as in the graph. */
  let author = $derived(row.parents.length <= 1 ? row.author : null);
  // A row that is drawn asks for its author's picture.
  $effect(() => {
    if (author?.email) avatars.want(repo, author.email, row.id);
  });
  let node = $derived<GraphNode>(
    author
      ? { kind: 'commit', name: author.name, email: author.email, face: avatars.of(repo, author.email) }
      : { kind: 'merge' },
  );
</script>

<div
  {...rest}
  {id}
  role="option"
  tabindex="-1"
  aria-selected={active}
  class={cn('row flex h-8 min-w-0 items-center text-row', active && 'active')}
  {onclick}
  data-git-history-row={row.id}
>
  <span class="relative h-full shrink-0" style:width="var(--col-graph)">
    <GraphCell
      pieces={cells.pieces}
      {top}
      lane={cells.lane}
      hue={cells.hue}
      {lanes}
      {node}
      work={false}
      {shift}
      room={graphWidth}
    />
  </span>
  <span class="min-w-0 flex-1 truncate px-2" use:fullText data-git-subject>
    {visibleText(row.subject)}
  </span>
  <!-- Left out (0 px) where the table is too narrow. -->
  <span class="shrink-0 overflow-hidden" style:width="var(--col-when)">
    <Tip text={fullTime(row.at)}>
      {#snippet children({ props })}
        <span {...props} class="block truncate px-2 whitespace-nowrap text-faint tabular-nums">
          {shortAge(row.at, minute.now)}
        </span>
      {/snippet}
    </Tip>
  </span>
</div>

<style>
  /* The row the arrows went to, and one under the pointer: a veil, which the lanes' edges take too. */
  .row:is(.active, :hover) {
    --row-veil: var(--hover);
    background-color: var(--row-veil);
  }
</style>
