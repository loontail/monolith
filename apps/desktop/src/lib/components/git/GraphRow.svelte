<script lang="ts">
  // One row of the graph: the names at the commit, its lanes, its message (a merge's and a stash's
  // muted) and when. Without `commit` it is the uncommitted changes, with the files in conflict counted. Its columns are as wide as the table's head says (`--col-<id>`).
  // A faint row (Solo, Hide, what Find does not keep) has its names, message and when faint, its mark
  // and lines too; the words Find found in its message are marked.
  import type { HTMLAttributes } from 'svelte/elements';
  import { CutText, fullText, Tip } from '$lib/components/ui';
  import { TriangleAlert } from '$lib/components/ui/icons';
  import { fullTime, shortAge } from '$lib/age';
  import { piecesOf } from '$lib/git/find';
  import { visibleText } from '$lib/cards/visibleText';
  import type { LocalRef, Tip as RefTip, WorktreeRef } from '$lib/git/api';
  import { avatars } from '$lib/git/avatars.svelte';
  import type { CellRow, Piece } from '$lib/git/graph/layout';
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
    /** Its commit is faint: the branches in Solo do not reach it, or only hidden ones do. */
    faint?: boolean;
    /** The pieces of its lines drawn faint. */
    faintPieces?: ReadonlySet<Piece>;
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
    faint = false,
    faintPieces,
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
    'flex h-8 min-w-0 items-center text-row select-none',
    selected ? 'bg-selected' : 'over:bg-hover',
    faint && 'faint',
  )}
  {onclick}
  data-git-row={commit?.id ?? 'work'}
  data-git-faint={faint ? '' : undefined}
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
      {faint}
      {faintPieces}
      named={tips.length > 0}
    />
  </span>
  {#if commit}
    {#if marks && marks.length > 0}
      <!-- Find's matches stand out in it: the browser cuts what has marks. -->
      <span
        class={cn('min-w-0 flex-1 truncate px-2', (commit.stash || merge) && 'text-muted')}
        use:fullText
        data-git-subject
      >
        {#each piecesOf(commit.subject, marks) as piece, i (i)}
          {#if piece.hit}<mark class="hit">{visibleText(piece.text)}</mark>{:else}{visibleText(
              piece.text,
            )}{/if}
        {/each}
      </span>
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
  /* A faint row: its names, message and when; the lanes' cell draws its own. */
  .faint > :global(:not([data-git-graph-cell])) {
    opacity: 0.4;
  }
  /* A word Find found: the find colour of the editor under it. */
  .hit {
    border-radius: 2px;
    background: var(--editor-find);
    color: inherit;
  }
  @media (forced-colors: active) {
    .hit {
      background: Mark;
      color: MarkText;
    }
  }
</style>
