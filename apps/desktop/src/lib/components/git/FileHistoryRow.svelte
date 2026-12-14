<script lang="ts">
  // One commit of a file's history: its lanes with its author's mark (a merge's ring), its subject and
  // when. The names of branches and tags are the Git tab's, where the row opens the commit, on its
  // click; pressed, it is pressed as every row of a list is (`row-press`). Its columns are as wide as
  // the table's head says (`--col-<id>`); a node its lanes' column cuts out stands pinned at the
  // column's edge.
  import type { HTMLAttributes } from 'svelte/elements';
  import { CutText, Tip } from '@monolith/design-system';
  import { fullTime, shortAge } from '$lib/age';
  import { visibleText } from '@monolith/design-system/visibleText';
  import type { HistoryRow } from '$lib/git/api';
  import { avatars } from '$lib/git/avatars.svelte';
  import type { CellRow } from '$lib/git/graph/layout';
  import type { GraphNode } from '$lib/git/graph/paths';
  import { minute } from '$lib/git/minute.svelte';
  import { cn } from '@monolith/design-system/utils';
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
  class={cn('row flex h-8 min-w-0 items-center text-row row-press', active && 'active')}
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
  <CutText text={visibleText(row.subject)} tip class="flex-1 px-2" data-git-subject />
  <!-- Left out (0 px) where the table is too narrow. -->
  <span class="shrink-0 overflow-hidden" style:width="var(--col-when)">
    <Tip text={fullTime(row.at)}>
      {#snippet children({ props })}
        <CutText
          {...props}
          text={shortAge(row.at, minute.now)}
          class="px-2 text-right text-faint tabular-nums"
        />
      {/snippet}
    </Tip>
  </span>
</div>

<style>
  /* The row the arrows went to, and one under the pointer: a veil, under glass the pane's lists' own. */
  .row:is(.active, :hover) {
    background-color: var(--hover);
  }
  :global(:root[data-glass]) .row:is(.active, :hover) {
    background-color: var(--hover-row);
  }
</style>
