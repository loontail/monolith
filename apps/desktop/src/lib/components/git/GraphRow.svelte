<script lang="ts">
  // One row of the graph: the names at the commit, its lanes, its message (a merge's and a stash's
  // muted) and when. Without `commit` it is the uncommitted changes, with the files in conflict
  // counted. Its columns are as wide as the table's head says (`--col-<id>`). A row Find keeps (its
  // conditions, the branches in Solo or not hidden) lies on Find's band, its left edge marked; the
  // rest look as ever. The words Find found in its message are marked. A chosen row is a step off its
  // ground with a bar of its line's colour at its left edge; outlined pills there and on the band
  // take a firmer edge. Its ground is `--row-ground` for the marks in its lanes.
  import type { HTMLAttributes } from 'svelte/elements';
  import { CutParts, CutText, Tip } from '$lib/components/ui';
  import { TriangleAlert } from '$lib/components/ui/icons';
  import { fullTime, shortAge } from '$lib/age';
  import { piecesOf } from '$lib/git/find';
  import { visibleText } from '$lib/cards/visibleText';
  import type { LocalRef, Tip as RefTip, WorktreeRef } from '$lib/git/api';
  import { avatars } from '$lib/git/avatars.svelte';
  import type { CellRow } from '$lib/git/graph/layout';
  import { laneColor, type GraphNode } from '$lib/git/graph/paths';
  import type { GraphCommit } from '$lib/git/graph/store.svelte';
  import { minute } from '$lib/git/minute.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import { cn } from '$lib/utils';
  import GraphCell from './GraphCell.svelte';
  import GraphRefs from './GraphRefs.svelte';

  interface Props extends Omit<HTMLAttributes<HTMLDivElement>, 'id' | 'onclick'> {
    id: string;
    /** The repository: its connected host gives the authors' pictures. Without it, their letters. */
    repo?: string;
    commit: GraphCommit | null;
    cells: CellRow;
    /** How far down the list it stands, px. */
    top?: number;
    lanes: number;
    /** The names at the commit, the one that is shown first. */
    tips?: readonly RefTip[];
    /** The remotes' names: a remote branch's name is told from its remote's by them. */
    remotes?: readonly string[];
    selected: boolean;
    /** Where the words Find looks for are in the subject. */
    marks?: readonly (readonly [number, number])[];
    /** Find keeps it: it lies on Find's band. */
    band?: boolean;
    /** How far the lanes are scrolled in their column, and its width, px. */
    shift?: number;
    graphWidth?: number;
    /** There are changes: the row of the uncommitted ones says so, and their line is drawn. */
    dirty?: boolean;
    /** Files in conflict: the row of the uncommitted changes counts them, with the conflict mark. */
    conflicts?: number;
    /** With the click: Ctrl and Shift select several. */
    onclick: (event: MouseEvent) => void;
    /** A pill was clicked; without it a pill is no control. */
    onpill?: (tip: RefTip) => void;
    /** A pill was double-clicked. */
    onopen?: (tip: RefTip) => void;
    /** The repository's worktrees: a worktree's pill has its chats beside it. */
    worktrees?: readonly WorktreeRef[];
    /** The local branches: a branch's pill says how it stands with its upstream. */
    locals?: readonly LocalRef[];
    /** The names' column's width, px: what does not fit beside a pill gives way. */
    refsWidth?: number;
  }

  let {
    id,
    repo,
    commit,
    cells,
    top = 0,
    lanes,
    tips = [],
    remotes = [],
    selected,
    marks,
    band = false,
    shift = 0,
    graphWidth,
    dirty = false,
    conflicts = 0,
    onclick,
    onpill,
    onopen,
    worktrees,
    locals,
    refsWidth,
    ...rest
  }: Props = $props();
  const t = i18n.t;

  let merge = $derived(commit !== null && !commit.stash && commit.parents.length > 1);
  /** The author the row stands for: not of a merge (a ring) or a stash. */
  let author = $derived(commit && !commit.stash && !merge ? commit.author : null);
  // A row that is drawn asks for its author's picture.
  $effect(() => {
    if (repo && commit && author?.email) avatars.want(repo, author.email, commit.id);
  });
  let node = $derived<GraphNode>(
    commit === null
      ? { kind: 'work' }
      : commit.stash
        ? { kind: 'stash' }
        : !author
          ? { kind: 'merge' }
          : {
              kind: 'commit',
              name: author.name,
              email: author.email,
              face: repo ? avatars.of(repo, author.email) : null,
            },
  );
</script>

<div
  {...rest}
  {id}
  role="option"
  tabindex="-1"
  aria-selected={selected}
  class={cn(
    // A click selects it, a double click on a pill checks out: neither selects its words.
    'row flex h-8 min-w-0 items-center text-row select-none',
    band && 'band',
    selected && 'picked',
  )}
  style:--row-lane={laneColor(cells.hue)}
  {onclick}
  data-git-row={commit?.id ?? 'work'}
  data-git-band={band ? '' : undefined}
  data-git-stash-row={commit?.stash ? '' : undefined}
  data-measure="git-row"
>
  <GraphRefs
    {tips}
    {remotes}
    {locals}
    {worktrees}
    room={refsWidth}
    onrow={onclick}
    {onpill}
    {onopen}
    color={laneColor(cells.hue)}
  />
  <span class="relative h-full shrink-0" style:width="var(--col-graph)" data-git-graph-cell>
    <GraphCell
      pieces={cells.pieces}
      {top}
      lane={cells.lane}
      hue={cells.hue}
      {lanes}
      {node}
      work={dirty}
      {selected}
      {shift}
      room={graphWidth}
      named={tips.length > 0}
    />
  </span>
  {#if commit}
    {#if marks && marks.length > 0}
      <!-- The words Find found stand out in it. -->
      <CutParts
        parts={piecesOf(commit.subject, marks).map((piece) => ({
          text: visibleText(piece.text),
          mark: piece.hit,
          class: piece.hit ? 'hit' : undefined,
        }))}
        tip
        class={cn('flex-1 px-2', (commit.stash || merge) && 'text-muted')}
        data-git-subject
      />
    {:else}
      <CutText
        text={visibleText(commit.subject)}
        tip
        class={cn('flex-1 px-2', (commit.stash || merge) && 'text-muted')}
        data-git-subject
      />
    {/if}
    <!-- Left out (0 px) where the table is too narrow. -->
    <span class="shrink-0 overflow-hidden" style:width="var(--col-when)">
      <Tip text={fullTime(commit.at)}>
        {#snippet children({ props })}
          <CutText {...props} text={shortAge(commit.at, minute.now)} class="px-2 text-faint tabular-nums" />
        {/snippet}
      </Tip>
    </span>
  {:else}
    <span class="flex min-w-0 flex-1 items-center gap-2.5 px-2">
      <CutText text={t('git.graph.uncommitted')} class="font-semibold" />
      {#if conflicts > 0}
        <span
          class="flex shrink-0 items-center gap-1 text-label text-error"
          data-git-row-conflicts={conflicts}
        >
          <TriangleAlert size={14} />
          {conflicts === 1 ? t('git.graph.conflicts.one') : t('git.graph.conflicts.many', { n: conflicts })}
        </span>
      {/if}
    </span>
    <span class="shrink-0 overflow-hidden" style:width="var(--col-when)">
      <CutText text={t('git.age.now')} class="px-2 text-faint" />
    </span>
  {/if}
</div>

<style>
  /* Its ground: the surface, Find's band, chosen a step off either; under the pointer a veil, on
     the band a lighter one, so that a hovered row there is not taken for the chosen one. At its
     left edge the band's soft edge, or a chosen row's bar of its line's colour. */
  .row {
    --row-ground: var(--surface);
    --row-veil: transparent;
    position: relative;
  }
  .band {
    --row-ground: var(--find-band);
    background-color: var(--row-ground);
  }
  .picked {
    --row-ground: var(--graph-selected);
    background-color: var(--row-ground);
  }
  .band.picked {
    --row-ground: var(--find-band-selected);
  }
  .row:is(.band, .picked)::before {
    content: '';
    position: absolute;
    inset-block: 0;
    left: 0;
    width: 2px;
    background-color: var(--find-band-edge);
    pointer-events: none;
  }
  .row.picked::before {
    width: 3px;
    background-color: var(--row-lane);
  }
  .row:not(.picked):hover {
    --row-veil: var(--hover);
    background-image: linear-gradient(var(--row-veil), var(--row-veil));
  }
  .row.band:not(.picked):hover {
    --row-veil: var(--find-band-hover);
  }
  /* An outlined pill and the count of the others keep their edge on a ground off the surface. */
  :is(.band, .picked)
    :global(
      [data-git-refs-cell] > span:first-child :is([data-ref='remote'], [data-ref='tag'], [data-ref-more])
    ) {
    border-color: var(--edge);
  }
  /* A word Find found: the find colour of the editor under it. */
  [data-measure='git-row'] :global(.hit) {
    border-radius: 2px;
    background: var(--editor-find);
    color: inherit;
  }
  @media (forced-colors: active) {
    [data-measure='git-row'] :global(.hit) {
      background: Mark;
      color: MarkText;
    }
    /* The band's edge and the bar are what is left of them: the system's colours. */
    .row:is(.band, .picked)::before {
      forced-color-adjust: none;
      background-color: CanvasText;
    }
    .row.picked::before {
      background-color: Highlight;
    }
  }
</style>
