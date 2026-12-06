<script lang="ts">
  // The names at a commit, in the graph's first column: the first of them as a pill (a local branch
  // and its remote's at this commit are one, with a computer and a cloud after the name), a chip that
  // counts the others, and after a worktree's pill the chats that work in it. The pill keeps room for a few
  // letters of its name: in a narrow column the chats give way first (to one avatar, then none),
  // the chip last. Under the pointer a pill whose name is cut, one of several names, or one whose
  // chats are not all beside it shows them whole over the lanes, each pill as in the row (a pair is
  // one) with its chats, without moving a thing: several in a panel, one alone where it stands. On a
  // pill a click goes to its name among the refs, a double click checks a branch out or goes to its
  // worktree (`onopen`), a right click opens its menu (the graph reads `data-git-ref`). Each pill is
  // in the colour of its commit's line (RefPill's `lane`), a grey outline where Find does not keep
  // the row (`off`); a thin line of that colour runs from the names to the Graph column, where
  // GraphCell takes it on to the node (`RefLink`).
  import { RefPill } from '$lib/components/ui';
  import type { LocalRef, Tip, WorktreeRef } from '$lib/git/api';
  import { chatsIn, refLabels, rowNames, worktreeOfTip } from '$lib/git/refs';
  import { refPill } from '$lib/git/words';
  import { i18n } from '$lib/i18n/index.svelte';
  import { app } from '$lib/stores';
  import RefLink from './RefLink.svelte';
  import WorktreeChats from './WorktreeChats.svelte';

  /** The pills with no ground of their own: one shown whole over the lanes stands on the row's. */
  const OUTLINED: ReadonlySet<string> = new Set(['remote', 'tag']);
  /** The list's padding and border, px: its first pill stands where the row's does. */
  const PAD = 5;
  /** A pill of the list and the gap under it, px. */
  const LINE = 24;
  /** Kept free at the right of the rows, px. */
  const MARGIN = 8;

  interface Props {
    tips: readonly Tip[];
    /** The remotes' names: a remote branch's name is told from its remote's by them. */
    remotes: readonly string[];
    /** The local branches: how each stands with its upstream. */
    locals?: readonly LocalRef[];
    /** The repository's worktrees: a worktree's pill has its chats beside it. */
    worktrees?: readonly WorktreeRef[];
    /** The column's width, px: what does not fit beside the pill gives way. */
    room?: number;
    /** A pill was clicked: its row is selected first (with the click: Ctrl and Shift select several). */
    onrow: (event: MouseEvent) => void;
    /** A pill was clicked; without it a pill is no control. */
    onpill?: (tip: Tip) => void;
    /** A pill was double-clicked. */
    onopen?: (tip: Tip) => void;
    /**
     * The colour of the commit's line and its soft ground: the pills take them, and a line of it runs
     * on from the pill to the node (GraphCell).
     */
    color?: string;
    soft?: string;
    /** Find does not keep the row: its pills are grey outlines, its line grey. */
    off?: boolean;
  }

  let {
    tips,
    remotes,
    locals = [],
    worktrees = [],
    room = Infinity,
    onrow,
    onpill,
    onopen,
    color,
    soft,
    off = false,
  }: Props = $props();
  const t = i18n.t;

  /** How the pills are coloured: by the commit's line, or grey. */
  let lane = $derived(off ? ('off' as const) : color && soft ? { line: color, soft } : undefined);
  let labels = $derived(refLabels(tips, remotes, locals));
  let first = $derived(labels[0]);
  let entries = $derived(
    labels.map((label) => {
      const tip = label.tips[0];
      const worktree = tip ? worktreeOfTip(tip, worktrees) : null;
      return {
        tip,
        key: tip?.full ?? label.name,
        pill: refPill(label, locals, remotes),
        chats: worktree ? chatsIn(worktree, app.sessions) : [],
      };
    }),
  );
  /** The chats of the worktrees whose names stand here, once each. */
  let chats = $derived([...new Map(entries.flatMap((e) => e.chats).map((c) => [c.session.id, c])).values()]);
  /** What the cell has room for beside the pill (its padding is 6 and 8 px). */
  let fit = $derived(rowNames(room - 14, labels.length - 1, chats.length));

  let cell = $state<HTMLElement>();
  let lead = $state<HTMLElement>();
  /** The whole names on screen, where the row's pill is, px from the cell. */
  let whole = $state.raw<{ x: number; y: number; up: number; room: number; height: number | null } | null>(
    null,
  );
  let many = $derived(entries.length > 1);

  function show() {
    const pill = lead?.querySelector<HTMLElement>('[data-ref]');
    const name = pill?.querySelector<HTMLElement>('.truncate');
    if (!cell || !pill || !name) return;
    const cut = name.scrollWidth > name.clientWidth;
    if (!many && !cut && fit.avatars >= chats.length) return;
    const at = cell.getBoundingClientRect();
    const p = pill.getBoundingClientRect();
    const rows = cell.closest('[data-git-rows]')?.getBoundingClientRect();
    // As high as the rows at most: a longer list scrolls in itself.
    const most = rows ? Math.max(LINE + 2 * PAD, rows.height - 2 * PAD) : Infinity;
    const height = Math.min(most, entries.length * LINE + 2 * PAD);
    const below = rows ? rows.bottom - (p.top - PAD) : height;
    const above = rows ? p.top - PAD - rows.top : 0;
    whole = {
      x: p.left - at.left,
      y: p.top - at.top,
      // Near the foot of the rows the list goes up as far as it needs, never over their top.
      up: Math.max(0, Math.min(above, height - below)),
      room: Math.max(p.width, (rows ? rows.right : p.right) - p.left - MARGIN),
      height: Number.isFinite(most) ? most : null,
    };
  }

  const hide = () => (whole = null);

  function click(e: MouseEvent, tip: Tip | undefined) {
    e.stopPropagation();
    onrow(e);
    if (tip) onpill?.(tip);
  }
</script>

<!-- svelte-ignore a11y_no_static_element_interactions (the pointer's view of the names; keys have the refs) -->
<span
  bind:this={cell}
  class="relative flex h-full shrink-0"
  style:width="var(--col-refs)"
  onpointerleave={hide}
  data-git-refs-cell
>
  <span class="flex h-full min-w-0 flex-1 items-center justify-end gap-1 overflow-hidden pr-2 pl-1.5">
    {#if first}
      <!-- svelte-ignore a11y_no_static_element_interactions (as above) -->
      <span bind:this={lead} class="flex min-w-0 items-center gap-1" onpointerenter={show} data-git-names>
        <RefPill
          class="max-w-full shrink"
          {...refPill(first, locals, remotes)}
          {lane}
          onclick={onpill ? (e: MouseEvent) => click(e, first.tips[0]) : undefined}
          ondblclick={() => {
            const tip = first.tips[0];
            if (tip) onopen?.(tip);
          }}
          data-git-ref={first.tips[0]?.full}
        />
        {#if labels.length > 1 && fit.chip}
          <span
            class="more shrink-0 border border-line-strong text-caption text-muted tabular-nums select-none"
            data-ref-more
          >
            +{labels.length - 1}
          </span>
        {/if}
      </span>
      {#if fit.avatars > 0}<WorktreeChats {chats} most={fit.avatars} counted={fit.counted} />{/if}
    {/if}
  </span>
  {#if first && color}
    <!-- From the pill (the cell's 8 px padding) to the Graph column. -->
    <RefLink {color} {off} right={0} width={8} />
  {/if}
  {#if whole && !many}
    <!-- One name: its pill whole where it stands, in no panel; an outlined one on the row's ground,
         so no lane shows through it. -->
    {@const kind = entries[0]?.pill.kind ?? 'local'}
    <span
      class={['alone absolute z-sticky flex', (off || OUTLINED.has(kind)) && 'grounded']}
      style:left="{whole.x}px"
      style:top="{whole.y}px"
      style:max-width="{whole.room}px"
      role="group"
      aria-label={t('git.refs.names')}
      onpointerleave={hide}
      data-git-refs-all
      data-kind={kind}
    >
      {@render names()}
    </span>
  {:else if whole}
    <span
      class="absolute z-sticky flex flex-col gap-1 overflow-y-auto rounded-md border border-line surface-card shadow-pop"
      style:left="{whole.x - PAD}px"
      style:top="{whole.y - PAD - whole.up}px"
      style:max-width="{whole.room + 2 * PAD}px"
      style:padding="{PAD - 1}px"
      style:max-height={whole.height === null ? undefined : `${whole.height}px`}
      role="group"
      aria-label={t('git.refs.names')}
      onpointerleave={hide}
      data-git-refs-all
    >
      {@render names()}
    </span>
  {/if}
</span>

{#snippet names()}
  {#each entries as entry (entry.key)}
    <span class="flex min-w-0 items-center gap-1">
      <RefPill
        class="max-w-none shrink"
        {...entry.pill}
        {lane}
        onclick={onpill ? (e: MouseEvent) => click(e, entry.tip) : undefined}
        ondblclick={() => {
          if (entry.tip) onopen?.(entry.tip);
        }}
        data-git-ref={entry.tip?.full}
      />
      {#if entry.chats.length > 0}<WorktreeChats chats={entry.chats} />{/if}
    </span>
  {/each}
{/snippet}

<style>
  /* As round as the pill it stands under (RefPill). */
  .alone {
    border-radius: var(--radius-xs);
  }
  .alone[data-kind='tag'] {
    border-radius: 10px;
  }
  /* The row's own ground: what it lays over the surface (its veil under the pointer, the chosen plate),
     under glass over the pane's tone, its frost's veil over the frame's. */
  .grounded {
    background-color: var(--surface);
    background-image: linear-gradient(var(--row-veil, transparent), var(--row-veil, transparent));
  }
  :global(:root[data-glass]) .grounded {
    background-color: var(--frame);
    background-image:
      linear-gradient(var(--row-veil, transparent), var(--row-veil, transparent)),
      linear-gradient(var(--pane-veil), var(--pane-veil));
  }
  .more {
    display: inline-flex;
    height: 20px;
    align-items: center;
    padding: 0 5px;
    border-radius: var(--radius-xs);
    line-height: 1;
  }
</style>
