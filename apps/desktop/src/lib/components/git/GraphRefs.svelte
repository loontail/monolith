<script lang="ts">
  // The names at a commit, in the graph's first column: the first of them as a pill (a branch here
  // and on its remotes is one, ending in how it stands with its upstream), a chip that counts the
  // others, and after a worktree's pill the chats that work in it. Under the pointer a pill whose
  // name is cut, or one of several names, shows them whole over the lanes, each name a pill of its
  // own with its kind's mark, without moving a thing. On a pill a click goes to its name among the
  // refs, a double click checks a branch out or goes to its worktree (`onopen`), a right click opens
  // its menu (the graph reads `data-git-ref`).
  import { RefPill, type RefPillProps } from '$lib/components/ui';
  import { visibleText } from '$lib/cards/visibleText';
  import type { LocalRef, Tip, WorktreeRef } from '$lib/git/api';
  import { chatsIn, pillOfTip, refLabels, syncOf, worktreeOfTip, type RefLabel } from '$lib/git/refs';
  import { i18n } from '$lib/i18n/index.svelte';
  import { app } from '$lib/stores';
  import WorktreeChats from './WorktreeChats.svelte';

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
    /** A pill was clicked: its row is selected first (with the click: Ctrl and Shift select several). */
    onrow: (event: MouseEvent) => void;
    /** A pill was clicked; without it a pill is no control. */
    onpill?: (tip: Tip) => void;
    /** A pill was double-clicked. */
    onopen?: (tip: Tip) => void;
  }

  let { tips, remotes, locals = [], worktrees = [], onrow, onpill, onopen }: Props = $props();
  const t = i18n.t;

  let labels = $derived(refLabels(tips, remotes));
  let first = $derived(labels[0]);
  let entries = $derived(
    tips.map((tip) => {
      const worktree = worktreeOfTip(tip, worktrees);
      const label = tip.kind === 'remote' ? undefined : labels.find((l) => l.tips.includes(tip));
      return {
        tip,
        ...pillOfTip(tip),
        sync: label ? tailOf(label) : undefined,
        chats: worktree ? chatsIn(worktree, app.sessions) : [],
      };
    }),
  );
  /** The chats of the worktrees whose names stand here, once each. */
  let chats = $derived([...new Map(entries.flatMap((e) => e.chats).map((c) => [c.session.id, c])).values()]);

  const pillKind = (label: RefLabel) =>
    label.kind === 'branch'
      ? label.current
        ? 'head'
        : label.worktree
          ? 'worktree'
          : label.local
            ? 'local'
            : 'remote'
      : label.kind;

  /** A pill's name: a branch's own, a remote's branch with its remote's, HEAD where it is detached. */
  const nameOf = (label: RefLabel) =>
    label.kind === 'head' ? 'HEAD' : label.local ? label.name : (label.tips[0]?.name ?? label.name);

  /** The end of a branch's pill: how it stands with its upstream, said in words too. */
  function tailOf(label: RefLabel): RefPillProps['sync'] {
    const sync = syncOf(label, locals);
    if (!sync) return undefined;
    const { ahead, behind } = sync;
    const upstream = visibleText(sync.upstream);
    const words =
      ahead > 0 && behind > 0
        ? t('git.refs.both', { ahead, behind, upstream })
        : ahead > 0
          ? t('git.refs.ahead', { n: ahead, upstream })
          : behind > 0
            ? t('git.refs.behind', { n: behind, upstream })
            : t('git.refs.even', { upstream });
    return { ahead, behind, label: words };
  }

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
    if (!many && !cut) return;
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
      <span bind:this={lead} class="flex min-w-0 items-center gap-1" onpointerenter={show}>
        <RefPill
          class="max-w-full shrink"
          kind={pillKind(first)}
          name={visibleText(nameOf(first))}
          detached={first.kind === 'head'}
          sync={tailOf(first)}
          onclick={onpill ? (e: MouseEvent) => click(e, first.tips[0]) : undefined}
          ondblclick={() => {
            const tip = first.tips[0];
            if (tip) onopen?.(tip);
          }}
          data-git-ref={first.tips[0]?.full}
        />
        {#if labels.length > 1}
          <span
            class="more shrink-0 border border-line-strong text-caption text-muted tabular-nums"
            data-ref-more
          >
            +{labels.length - 1}
          </span>
        {/if}
      </span>
      {#if chats.length > 0}<WorktreeChats {chats} />{/if}
    {/if}
  </span>
  {#if whole}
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
      {#each entries as entry (entry.tip.full)}
        <span class="flex min-w-0 items-center gap-1">
          <RefPill
            class="max-w-none shrink"
            kind={entry.kind}
            name={visibleText(entry.name)}
            detached={entry.tip.full === 'HEAD'}
            sync={entry.sync}
            onclick={onpill ? (e: MouseEvent) => click(e, entry.tip) : undefined}
            ondblclick={() => onopen?.(entry.tip)}
            data-git-ref={entry.tip.full}
          />
          {#if entry.chats.length > 0}<WorktreeChats chats={entry.chats} />{/if}
        </span>
      {/each}
    </span>
  {/if}
</span>

<style>
  .more {
    display: inline-flex;
    height: 20px;
    align-items: center;
    padding: 0 5px;
    border-radius: var(--radius-xs);
    line-height: 1;
  }
</style>
