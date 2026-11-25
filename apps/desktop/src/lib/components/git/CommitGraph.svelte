<script lang="ts">
  // The repository's history as a graph (W4-04; ide-program.md W4-04, the user's request
  // of 2026-11-24): one row per commit with its lane, refs, subject, author, age and id.
  // Our own drawing: the first line in the text colour, other lines in muted hues, the
  // checked-out commit ringed, the uncommitted changes as a hollow dashed node on top.
  // Only the rows on screen exist in the DOM (virtualised), so 10k commits scroll like 100.
  // While a filter is on, only matches are listed and the lines are left out (they would
  // connect commits that are not shown). Reads only; a click selects.
  import Cloud from '@lucide/svelte/icons/cloud';
  import GitBranch from '@lucide/svelte/icons/git-branch';
  import Tag from '@lucide/svelte/icons/tag';
  import type { GitRef } from '$lib/git/compat';
  import {
    intoPath,
    LANE_WIDTH,
    laneX,
    MAX_LANES,
    outPath,
    ROW_HEIGHT,
    throughPath,
    WORKING_ID,
    type GraphItem,
  } from '$lib/git/graph';
  import { fullDate, initials, nameHue, shortAge } from '$lib/git/model';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import { cn } from '$lib/utils';

  let {
    items,
    lanes,
    lines = true,
    refs,
    head,
    selected,
    onselect,
    working,
    reveal = null,
  }: {
    items: GraphItem[];
    /** The widest row's lanes. */
    lanes: number;
    /** Draw the lines (off while filtered). */
    lines?: boolean;
    refs: Map<string, GitRef[]>;
    head: string | null;
    selected: string | null;
    onselect: (id: string) => void;
    /** The uncommitted changes' row label. */
    working: string;
    /** An item index to scroll into view (a branch picked on the left). */
    reveal?: { index: number } | null;
  } = $props();
  const t = i18n.t;

  const H = ROW_HEIGHT;
  let box: HTMLElement | undefined = $state();
  let scrollTop = $state(0);
  let height = $state(600);
  let width = $state(800);
  let graphWidth = $derived(Math.min(Math.max(lanes, 1), MAX_LANES) * LANE_WIDTH + 8);
  let from = $derived(Math.max(0, Math.floor(scrollTop / H) - 8));
  let to = $derived(Math.min(items.length, Math.ceil((scrollTop + height) / H) + 8));
  let shown = $derived(items.slice(from, to));
  let now = $state(Date.now());
  $effect(() => {
    const timer = setInterval(() => (now = Date.now()), 60_000);
    return () => clearInterval(timer);
  });
  // Narrow views drop the id, then the author (the subject and age always stay).
  let showAuthor = $derived(width >= 540);
  let showId = $derived(width >= 700);

  function scrollToIndex(index: number): void {
    if (!box) return;
    const top = index * H;
    if (top < box.scrollTop) box.scrollTop = top;
    else if (top + H > box.scrollTop + box.clientHeight) box.scrollTop = top + H - box.clientHeight;
  }

  $effect(() => {
    const r = reveal;
    if (!r || !box) return;
    box.scrollTop = Math.max(0, r.index * H - box.clientHeight / 3);
  });

  function onkeydown(event: KeyboardEvent): void {
    const at = items.findIndex((i) => i.id === selected);
    let next: number;
    if (event.key === 'ArrowDown') next = Math.min(items.length - 1, at + 1);
    else if (event.key === 'ArrowUp') next = Math.max(0, at - 1);
    else if (event.key === 'PageDown') next = Math.min(items.length - 1, at + Math.floor(height / H));
    else if (event.key === 'PageUp') next = Math.max(0, at - Math.floor(height / H));
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = items.length - 1;
    else return;
    event.preventDefault();
    const item = items[next];
    if (!item) return;
    onselect(item.id);
    scrollToIndex(next);
  }

  function age(seconds: number): string {
    const a = shortAge(seconds, now);
    return t(a.key as MessageKey, { count: a.n ?? 0, date: a.date ?? '' });
  }

  const lane = (color: number) => `var(--lane-${color})`;
</script>

<div
  bind:this={box}
  bind:clientHeight={height}
  bind:clientWidth={width}
  class="git-graph min-h-0 flex-1 overflow-y-auto outline-none"
  role="listbox"
  tabindex="0"
  aria-label={t('git.graph.label')}
  aria-activedescendant={selected ? `git-row-${selected}` : undefined}
  onscroll={(e) => (scrollTop = e.currentTarget.scrollTop)}
  {onkeydown}
  data-git-graph={items.length}
>
  <div class="relative" style:height="{items.length * H}px">
    <div class="absolute inset-x-0" style:top="{from * H}px">
      {#each shown as item (item.id)}
        {@const row = item.row}
        {@const c = item.commit}
        {@const on = item.id === selected}
        {@const isHead = c !== null && c.id === head}
        <div
          id="git-row-{item.id === WORKING_ID ? 'working' : item.id}"
          role="option"
          aria-selected={on}
          tabindex="-1"
          class={cn(
            'flex cursor-default items-center gap-2 pr-3 text-[12px]',
            on ? 'bg-selected' : 'hover:bg-hover',
          )}
          style:height="{H}px"
          onclick={() => onselect(item.id)}
          onkeydown={() => {}}
          data-git-row={c ? c.id.slice(0, 10) : 'working'}
        >
          <svg
            width={graphWidth}
            height={H}
            class="shrink-0 overflow-hidden"
            viewBox="0 0 {graphWidth} {H}"
            aria-hidden="true"
          >
            {#if lines}
              {#each row.through as e (e.lane)}
                <path d={throughPath(e.lane, H)} style:stroke={lane(e.color)} class="edge" />
              {/each}
              {#each row.into as e (e.lane)}
                <path d={intoPath(e.lane, row.lane, H)} style:stroke={lane(e.color)} class="edge" />
              {/each}
              {#each row.out as e (e.lane)}
                <path d={outPath(row.lane, e.lane, H)} style:stroke={lane(e.color)} class="edge" />
              {/each}
            {/if}
            {#if !c}
              <circle cx={laneX(row.lane)} cy={H / 2} r="4" class="working" style:stroke={lane(row.color)} />
            {:else if isHead}
              <circle cx={laneX(row.lane)} cy={H / 2} r="5.5" class="ring" style:stroke={lane(row.color)} />
              <circle cx={laneX(row.lane)} cy={H / 2} r="3" style:fill={lane(row.color)} />
            {:else if c.parents.length > 1}
              <circle cx={laneX(row.lane)} cy={H / 2} r="2.75" style:fill={lane(row.color)} />
            {:else}
              <circle cx={laneX(row.lane)} cy={H / 2} r="3.5" style:fill={lane(row.color)} />
            {/if}
          </svg>
          {#if c}
            {@const list = refs.get(c.id) ?? []}
            <span class="flex min-w-0 flex-1 items-center gap-1.5">
              {#each list.slice(0, 3) as r (r.name)}
                <span
                  class={cn(
                    'flex h-4 max-w-[160px] shrink-0 items-center gap-0.5 rounded-[4px] border px-1 text-[10.5px] leading-none',
                    r.head
                      ? 'border-foreground/40 bg-selected font-semibold text-foreground'
                      : 'border-border-strong text-muted-foreground',
                  )}
                  title={r.name}
                  data-git-ref={r.short}
                >
                  {#if r.kind === 'tag'}<Tag class="size-2.5 shrink-0" />{:else if r.kind === 'remote'}<Cloud
                      class="size-2.5 shrink-0"
                    />{:else}<GitBranch class="size-2.5 shrink-0" />{/if}
                  <span class="truncate">{r.short}</span>
                </span>
              {/each}
              {#if list.length > 3}
                <span
                  class="shrink-0 text-[10.5px] text-faint"
                  title={list
                    .slice(3)
                    .map((r) => r.short)
                    .join(', ')}
                >
                  +{list.length - 3}
                </span>
              {/if}
              <span
                class={cn('min-w-0 truncate', c.parents.length > 1 ? 'text-muted-foreground' : 'text-body')}
                title={c.subject}
              >
                {c.subject}
              </span>
            </span>
            {#if showAuthor}
              <span
                class="flex w-32 shrink-0 items-center gap-1.5 truncate text-[11.5px] text-muted-foreground"
              >
                <span
                  class="grid size-4 shrink-0 place-items-center rounded-full text-[8.5px] font-semibold text-white"
                  style:background="hsl({nameHue(c.author)} 32% 42%)"
                  aria-hidden="true"
                >
                  {initials(c.author)}
                </span>
                <span class="truncate">{c.author}</span>
              </span>
            {/if}
            <span
              class="w-[72px] shrink-0 truncate text-right text-[11.5px] text-faint"
              title={fullDate(c.time)}
            >
              {age(c.time)}
            </span>
            {#if showId}
              <span class="w-14 shrink-0 font-mono text-[11px] text-faint">{c.id.slice(0, 7)}</span>
            {/if}
          {:else}
            <span class="min-w-0 flex-1 truncate font-medium text-foreground">{working}</span>
          {/if}
        </div>
      {/each}
    </div>
  </div>
</div>

<style>
  .git-graph {
    --lane-0: var(--foreground);
    --lane-1: #3b78c4;
    --lane-2: #c2560c;
    --lane-3: #2f8a4c;
    --lane-4: #8b4fd6;
    --lane-5: #0f7f8f;
    --lane-6: #b8457a;
    --lane-7: #9a7412;
  }
  :global(.dark) .git-graph {
    --lane-0: #e8e8e8;
    --lane-1: #6ea2e6;
    --lane-2: #ea8b5c;
    --lane-3: #66c487;
    --lane-4: #b38cf0;
    --lane-5: #52bfcd;
    --lane-6: #e47fae;
    --lane-7: #d6b052;
  }
  .edge {
    fill: none;
    stroke-width: 1.6;
    stroke-linecap: round;
  }
  .ring {
    fill: none;
    stroke-width: 1.5;
  }
  .working {
    fill: var(--background);
    stroke-width: 1.5;
    stroke-dasharray: 2 2;
  }
</style>
