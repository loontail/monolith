<script lang="ts">
  // The names at a commit, in the graph's first column: the first of them as a pill (a local branch
  // and its remote's at this commit are one, with a computer and a cloud after the name) and a chip
  // that counts the others; branches and tags only, no chats. The pill keeps room for a few letters
  // of its name: in a narrow column the chip gives way. Under the pointer a pill whose name is cut,
  // or one of several names, shows them whole over the lanes, each pill as in the row (a pair is
  // one), without moving a thing: several in a panel, one alone where it stands. On a
  // pill a click goes to its name among the refs, a double click checks a branch out or goes to its
  // worktree (`onopen`), a right click opens its menu (the graph reads `data-git-ref`). Each pill is
  // filled with the colour of its commit's line (RefPill's `lane`), a grey outline where Find does not
  // keep the row (`off`); a thin line of that colour runs from the names to the Graph column, where
  // GraphCell takes it on to the node (`RefLink`).
  // What runs on a name, failed on it or went well a moment ago shows on its pill (`repo.live`, by the
  // graph's context), and that pill stands first; a failure's popup hangs from it.
  import { RefPill, type RefPillLive } from '@monolith/design-system';
  import type { LocalRef, Tip } from '$lib/git/api';
  import type { Live } from '$lib/git/live.svelte';
  import { chipFits, refLabels, type RefLabel } from '$lib/git/refs';
  import { refPill, runText } from '$lib/git/words';
  import { i18n } from '$lib/i18n/index.svelte';
  import { graphLive } from './liveContext';
  import LiveFailure from './LiveFailure.svelte';
  import RefLink from './RefLink.svelte';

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
    /** The column's width, px: the chip gives way where it does not fit beside the pill. */
    room?: number;
    /** A pill was clicked: its row is selected first (with the click: Ctrl and Shift select several). */
    onrow: (event: MouseEvent) => void;
    /** A pill was clicked; without it a pill is no control. */
    onpill?: (tip: Tip) => void;
    /** A pill was double-clicked. */
    onopen?: (tip: Tip) => void;
    /**
     * The colour of the commit's line: the pills are filled with it, and a line of it runs on from the
     * pill to the node (GraphCell).
     */
    color?: string;
    /** Find does not keep the row: its pills are grey outlines, its line grey. */
    off?: boolean;
  }

  let {
    tips,
    remotes,
    locals = [],
    room = Infinity,
    onrow,
    onpill,
    onopen,
    color,
    off = false,
  }: Props = $props();
  const t = i18n.t;

  /** How the pills are coloured: by the commit's line, or grey. */
  let lane = $derived(off ? ('off' as const) : color ? { line: color } : undefined);
  const ofGraph = graphLive();
  /** What runs on a name, failed on it or went well: by its names, its branch and its remote. */
  function liveOf(label: RefLabel): Live | null {
    const repo = ofGraph?.().repo;
    if (!repo) return null;
    const fulls = label.tips.map((tip) => tip.full);
    return repo.live.pill(fulls, label.kind === 'branch' && label.local ? label.name : null, label.remotes);
  }
  /** The names, the one something runs on first. */
  let labels = $derived.by(() => {
    const all = refLabels(tips, remotes, locals).map((label) => ({ label, live: liveOf(label) }));
    return [...all.filter((l) => l.live), ...all.filter((l) => !l.live)];
  });
  let first = $derived(labels[0]?.label);
  let firstLive = $derived(labels[0]?.live ?? null);
  let entries = $derived(
    labels.map(({ label, live }) => {
      const tip = label.tips[0];
      return { tip, key: tip?.full ?? label.name, pill: refPill(label, locals, remotes), live };
    }),
  );

  /** How a pill shows it. */
  function shows(live: Live | null): RefPillLive | undefined {
    const repo = ofGraph?.().repo;
    if (!live || !repo) return undefined;
    if (live.state === 'running')
      return { state: 'running', how: live.how, percent: live.percent, label: runText(live.run.op, repo) };
    if (live.state === 'done') return { state: 'done', news: live.news };
    return { state: 'failed' };
  }
  /** What runs can be stopped from its pill. */
  function stopOf(live: Live | null): (() => void) | undefined {
    const repo = ofGraph?.().repo;
    if (!repo || live?.state !== 'running') return undefined;
    const { run } = live;
    return run.cancellable && run.id !== null && !run.cancelled ? () => repo.cancel(run) : undefined;
  }
  /** Its tooltip: what runs and its phase, over what it says at rest. */
  function tipOf(live: Live | null, rest: string | undefined): string | undefined {
    const repo = ofGraph?.().repo;
    if (!repo || live?.state !== 'running') return rest;
    const phase = live.run.phase ?? live.run.line;
    return [runText(live.run.op, repo), phase, rest].filter(Boolean).join('\n');
  }

  /** This row's place among those that show an operation. */
  const place = {};
  let opOf = $derived(
    firstLive === null ? null : firstLive.state === 'running' ? firstLive.run.op : firstLive.op,
  );
  $effect(() => {
    const repo = ofGraph?.().repo;
    if (repo && opOf) return repo.live.show(opOf, place);
  });
  /** The row's pill, which a failure's popup hangs from. */
  let pillAt = $state<HTMLElement | null>(null);
  $effect(() => {
    void first;
    pillAt = lead?.querySelector<HTMLElement>('[data-ref]') ?? null;
  });
  /** The chip has room beside the pill (the cell's padding is 6 and 8 px). */
  let chip = $derived(chipFits(room - 14, labels.length - 1));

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
    // A failure put away comes back.
    const repo = ofGraph?.().repo;
    if (repo && firstLive?.state === 'failed') repo.live.folded = null;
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
      {@const pill = refPill(first, locals, remotes)}
      <!-- svelte-ignore a11y_no_static_element_interactions (as above) -->
      <span bind:this={lead} class="flex min-w-0 items-center gap-1" onpointerenter={show} data-git-names>
        <RefPill
          class="max-w-full shrink"
          {...pill}
          tip={tipOf(firstLive, pill.tip)}
          {lane}
          live={shows(firstLive)}
          oncancel={stopOf(firstLive)}
          onclick={onpill ? (e: MouseEvent) => click(e, first.tips[0]) : undefined}
          ondblclick={() => {
            const tip = first.tips[0];
            if (tip) onopen?.(tip);
          }}
          data-git-ref={first.tips[0]?.full}
        />
        {#if labels.length > 1 && chip}
          <span
            class="more shrink-0 border border-line-strong text-caption text-muted tabular-nums select-none"
            data-ref-more
          >
            +{labels.length - 1}
          </span>
        {/if}
      </span>
    {/if}
  </span>
  {#if firstLive?.state === 'failed' && ofGraph && ofGraph().repo.live.holds(firstLive.op, place)}
    {@const { repo, projectId } = ofGraph()}
    <LiveFailure {projectId} {repo} op={firstLive.op} failure={firstLive.failure} anchor={pillAt} />
  {/if}
  {#if first && color}
    <!-- From the pill (the cell's 8 px padding) to the Graph column. -->
    <RefLink {color} {off} right={0} width={8} />
  {/if}
  {#if whole && !many}
    <!-- One name: its pill whole where it stands, in no panel; a grey outline on the row's ground,
         so no lane shows through it. -->
    {@const kind = entries[0]?.pill.kind ?? 'local'}
    <span
      class={['alone absolute z-sticky flex', off && 'grounded']}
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
        tip={tipOf(entry.live, entry.pill.tip)}
        {lane}
        live={shows(entry.live)}
        oncancel={stopOf(entry.live)}
        onclick={onpill ? (e: MouseEvent) => click(e, entry.tip) : undefined}
        ondblclick={() => {
          if (entry.tip) onopen?.(entry.tip);
        }}
        data-git-ref={entry.tip?.full}
      />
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
    line-height: var(--lh-none);
  }
</style>
