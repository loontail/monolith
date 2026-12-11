<script lang="ts">
  // One row of the graph: the names at the commit, its lanes, its message (a merge's and a stash's
  // muted), who wrote it and when. Without `commit` it is the uncommitted changes,
  // with the files in conflict counted, now and by no one yet. Its columns are as wide as the table's
  // head says (`--col-<id>`); one the table leaves out is 0 px. A row Find does not
  // keep (`off`: its conditions, the branches in Solo or not hidden) loses its colour: its words are
  // the disabled ones, its pills grey outlines, its node and lines grey (GraphCell); a kept one looks
  // as ever, the words Find found in its message marked. A chosen row is what one is on in a list that
  // runs from side to side of its pane (`band-chosen`: under glass the chosen plate over the pane's
  // frost, a line along its top and foot), and nothing more: no colour of its own; the count of the
  // other names and a grey pill take a firmer edge there. One under the pointer has the veil of the
  // pane's other lists (`row-hover`). The mouse selects it as its button goes down, as a list's row
  // is selected (`press-pick.ts`); Ctrl and Shift, a touch and a pill on the click.
  import type { HTMLAttributes } from 'svelte/elements';
  import { CutParts, CutText, pressPick, Tip } from '@monolith/design-system';
  import { TriangleAlert } from '@monolith/design-system/icons';
  import { fullTime, shortAge } from '$lib/age';
  import { piecesOf } from '$lib/git/find';
  import { visibleText } from '@monolith/design-system/visibleText';
  import type { LocalRef, Tip as RefTip } from '$lib/git/api';
  import { avatars } from '$lib/git/avatars.svelte';
  import type { CellRow } from '$lib/git/graph/layout';
  import { laneColor, type GraphNode } from '$lib/git/graph/paths';
  import type { GraphCommit } from '$lib/git/graph/store.svelte';
  import type { Tone } from '$lib/git/graph/tones';
  import { minute } from '$lib/git/minute.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import { cn } from '@monolith/design-system/utils';
  import GraphCell from './GraphCell.svelte';
  import GraphRefs from './GraphRefs.svelte';
  import { graphLive } from './liveContext';
  import LiveFailure from './LiveFailure.svelte';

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
    /** Find does not keep it: it loses its colour. */
    off?: boolean;
    /** How its lines are drawn while Find keeps some rows (`tonesOf`); without, each in its colour. */
    tones?: readonly Tone[];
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
    /** The local branches: a branch's pill says how it stands with its upstream. */
    locals?: readonly LocalRef[];
    /** The names' column's width, px: the count of the others gives way where it does not fit. */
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
    off = false,
    tones,
    shift = 0,
    graphWidth,
    dirty = false,
    conflicts = 0,
    onclick,
    onpill,
    onopen,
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
  // What runs on its node, failed there or went well (`repo.live`, by the graph's context).
  const ofGraph = graphLive();
  let live = $derived.by(() => {
    const repo = ofGraph?.().repo;
    if (!repo) return null;
    const newest = commit?.stash ? repo.refs?.stashes[0]?.oid === commit.stash.oid : false;
    return repo.live.node(commit?.id ?? null, newest);
  });
  /** This row's place among those that show an operation. */
  const place = {};
  let liveOp = $derived(live === null ? null : live.state === 'running' ? live.run.op : live.op);
  $effect(() => {
    const repo = ofGraph?.().repo;
    if (repo && liveOp) return repo.live.show(liveOp, place);
  });
  /** Of several nodes a failure is on (commits picked together), the first holds its rim and popup. */
  let holds = $derived(
    live !== null && liveOp !== null && (ofGraph?.().repo.live.holds(liveOp, place) ?? false),
  );
  /** The node a failure's popup hangs from. */
  let nodeAt = $state<HTMLElement | null>(null);

  /** Its message's words: the disabled ones off what Find keeps, else a merge's and a stash's muted. */
  let words = $derived(off ? 'text-disabled' : commit && (commit.stash || merge) ? 'text-muted' : undefined);
  /** Who wrote it, a merge too, as the tooltip of their name says them. */
  let who = $derived(
    commit?.author.name
      ? [commit.author.name, commit.author.email && `<${commit.author.email}>`]
          .filter(Boolean)
          .map((part) => visibleText(part))
          .join(' ')
      : '',
  );
</script>

<div
  {...rest}
  {id}
  role="option"
  tabindex="-1"
  aria-selected={selected}
  class={cn(
    // A click selects it, a double click on a pill checks out: neither selects its words. Pressed, it
    // is pressed as every row of a list is; not while a pill in it is.
    'row flex h-8 min-w-0 items-center text-row select-none row-press',
    selected ? 'band-chosen' : 'row-hover',
  )}
  {...pressPick(onclick)}
  data-git-row={commit?.id ?? 'work'}
  data-git-off={off ? '' : undefined}
  data-git-stash-row={commit?.stash ? '' : undefined}
  data-measure="git-row"
>
  <GraphRefs
    {tips}
    {remotes}
    {locals}
    room={refsWidth}
    onrow={onclick}
    {onpill}
    {onopen}
    color={laneColor(cells.hue)}
    {off}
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
      {off}
      {tones}
      live={live?.state === 'failed' && !holds ? null : live?.state}
      bind:liveAt={nodeAt}
    />
  </span>
  {#if live?.state === 'failed' && holds && ofGraph}
    {@const { repo: shown, projectId } = ofGraph()}
    <LiveFailure {projectId} repo={shown} op={live.op} failure={live.failure} anchor={nodeAt} />
  {/if}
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
        class={cn('flex-1 px-2', words)}
        data-git-subject
      />
    {:else}
      <CutText text={visibleText(commit.subject)} tip class={cn('flex-1 px-2', words)} data-git-subject />
    {/if}
    <!-- Who and when: each left out (0 px) where the table is too narrow. -->
    <span class="shrink-0 overflow-hidden" style:width="var(--col-author)" data-git-author-cell>
      {#if who}
        <Tip text={who}>
          {#snippet children({ props })}
            <CutText
              {...props}
              text={visibleText(commit.author.name)}
              class={cn('px-2', off ? 'text-disabled' : 'text-muted')}
            />
          {/snippet}
        </Tip>
      {/if}
    </span>
    <span class="shrink-0 overflow-hidden" style:width="var(--col-when)" data-git-when-cell>
      <Tip text={fullTime(commit.at)}>
        {#snippet children({ props })}
          <CutText
            {...props}
            text={shortAge(commit.at, minute.now)}
            class={cn(
              'px-2 text-right tabular-nums',
              off ? 'text-disabled' : selected ? 'text-muted' : 'text-faint',
            )}
          />
        {/snippet}
      </Tip>
    </span>
  {:else}
    <span class="flex min-w-0 flex-1 items-center gap-2.5 px-2">
      <CutText text={t('git.graph.uncommitted')} class={cn('font-semibold', words)} />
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
    <span class="shrink-0" style:width="var(--col-author)" data-git-author-cell></span>
    <span class="shrink-0 overflow-hidden" style:width="var(--col-when)" data-git-when-cell>
      <CutText
        text={t('git.age.now')}
        class={cn('px-2 text-right', off ? 'text-disabled' : selected ? 'text-muted' : 'text-faint')}
      />
    </span>
  {/if}
</div>

<style>
  /* Its ground is what it stands on: clear at rest, a veil under the pointer, the chosen plate chosen
     (`row-hover`, `band-chosen`); what of it stands over the lanes on a ground of its own (a name shown
     whole, GraphRefs) lays the same over the pane's tone: `--row-veil`, which fades as the row's. */
  .row {
    --row-veil: transparent;
    position: relative;
    /* What it fades, its own veil too, is the press's rule's (theme.css: it is a `row-press`). */
  }
  /* Its grounds (the chosen band, the veil under the pointer, a press) end at the island's inner
     edge: under glass the island's 1 px rim lies over the row's first and last pixel, which they
     would tint, a pixel past that edge. Only its sides are cut: its names shown whole reach above
     and below it (GraphRefs). */
  :global(:root[data-glass]) .row {
    clip-path: inset(-100vh 1px);
  }
  /* While its names stand open over the rows after it (GraphRefs), it stands over them (theme.css
     `z-over`): under glass its cut sides (the clip-path above) make it a stacking context of its
     own, which would keep them under those rows. */
  .row:has(:global([data-git-refs-all])) {
    z-index: 1;
  }
  .row:hover {
    --row-veil: var(--hover);
  }
  .row[aria-selected='true'] {
    --row-veil: var(--selected);
  }
  :global(:root[data-glass]) .row:hover {
    --row-veil: var(--hover-row);
  }
  :global(:root[data-glass]) .row[aria-selected='true'] {
    --row-veil: var(--chosen-fill);
  }
  /* Several chosen one under another are one band: no lines where they meet (`data-join`). */
  :global(:root[data-glass]) .row[data-join='top'] {
    box-shadow: inset 0 -1px 0 var(--band-rule);
  }
  :global(:root[data-glass]) .row[data-join='bottom'] {
    box-shadow:
      var(--lit-over),
      inset 0 1px 0 var(--band-rule),
      var(--lit-under);
  }
  :global(:root[data-glass]) .row[data-join='top bottom'] {
    box-shadow: none;
  }
  /* The row whose top stands on the column heads' foot (the first, or the first scrolled to): that
     line is its top edge, so the chosen band draws neither its rule nor its light along its top
     there again, chosen, under the pointer or pressed; its foot keeps its rule. */
  .row[data-under-head] {
    --band-edge: var(--lit-under), inset 0 -1px 0 var(--band-rule);
  }
  :global(:root[data-glass]) .row[data-under-head][data-join='bottom'] {
    box-shadow: var(--lit-under);
  }
  /* The count of the other names, and a grey pill, keep their edge on the chosen plate. */
  .row[aria-selected='true']
    :global([data-git-refs-cell] > span:first-child :is([data-ref-more], [data-ref][data-tone='off'])) {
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
    /* Grounds are the system's there: a chosen row keeps a bar at its left edge in its colour. */
    .row[aria-selected='true']::before {
      content: '';
      position: absolute;
      inset-block: 0;
      left: 0;
      width: 3px;
      forced-color-adjust: none;
      background-color: Highlight;
      pointer-events: none;
    }
  }
  /* The lanes and their edges end a pixel short of their column's edge: the table's rule stands there. */
  [data-git-graph-cell] > :global([data-git-lanes-cell]) {
    right: 1px;
  }
</style>
