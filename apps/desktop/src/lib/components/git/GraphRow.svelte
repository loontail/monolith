<script lang="ts">
  // One row of the graph (docs/design/redesign/git.md 2.5): the name at the commit, its lanes, its message,
  // who and when. Without `commit` it is the uncommitted changes.
  import { fullText, RefPill, Tip } from '$lib/components/ui';
  import { fullTime, shortAge } from '$lib/age';
  import { visibleText } from '$lib/cards/visibleText';
  import type { Tip as RefTip } from '$lib/git/api';
  import type { CellRow } from '$lib/git/graph/layout';
  import { columnWidth } from '$lib/git/graph/paths';
  import type { GraphCommit } from '$lib/git/graph/store.svelte';
  import { minute } from '$lib/git/minute.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import { cn } from '$lib/utils';
  import AuthorMark from '../git-profiles/AuthorMark.svelte';
  import GraphCell from './GraphCell.svelte';

  /** Names a pill's tooltip lists at most. */
  const LISTED = 12;

  interface Props {
    id: string;
    commit: GraphCommit | null;
    cells: CellRow;
    lanes: number;
    /** The names at the commit, the one that is shown first. */
    tips?: readonly RefTip[];
    selected: boolean;
    /** It is one of what was searched for. */
    hit?: boolean;
    /** There are changes (the row of the uncommitted ones). */
    dirty?: boolean;
    onclick: () => void;
    onpill?: (tip: RefTip) => void;
  }

  let {
    id,
    commit,
    cells,
    lanes,
    tips = [],
    selected,
    hit = false,
    dirty = false,
    onclick,
    onpill,
  }: Props = $props();
  const t = i18n.t;

  let first = $derived(tips[0]);
  /** The tooltip of a pill of several: their names one a line, the first of them when there are many. */
  let names = $derived.by(() => {
    const listed = tips.slice(0, LISTED).map((tip) => visibleText(tip.name));
    if (tips.length > LISTED) listed.push(t('git.ref.more', { count: tips.length - LISTED }));
    return listed.join('\n');
  });
</script>

<!-- svelte-ignore a11y_click_events_have_key_events (its list has the keys) -->
<div
  {id}
  role="option"
  tabindex="-1"
  aria-selected={selected}
  class={cn(
    'flex h-[30px] min-w-0 items-center gap-2.5 pr-3.5 pl-1.5 text-row',
    selected ? 'bg-selected' : 'over:bg-hover',
    !selected && hit && 'bg-hover',
  )}
  {onclick}
  data-git-row={commit?.id ?? 'work'}
  data-measure="git-row"
>
  <!-- Narrower, the cell of the names gives way to the message; at the narrowest the name stands after
       the lanes, before the message. -->
  <span
    class={cn(
      'flex w-[126px] shrink-0 justify-end overflow-hidden @max-[560px]/graph:w-[90px] @max-[480px]/graph:order-1 @max-[480px]/graph:w-auto @max-[480px]/graph:max-w-[90px]',
      !first && '@max-[480px]/graph:hidden',
    )}
  >
    {#if first}
      <Tip text={tips.length > 1 ? names : ''} lines>
        {#snippet children({ props })}
          <RefPill
            {...props}
            class="max-w-[min(124px,100%)]"
            kind={first.kind}
            name={first.full === 'HEAD' ? 'HEAD' : visibleText(first.name)}
            onclick={(e: MouseEvent) => {
              e.stopPropagation();
              onclick();
              onpill?.(first);
            }}
          />
        {/snippet}
      </Tip>
    {/if}
  </span>
  <span class="relative h-full shrink-0" style:width="{columnWidth(lanes)}px">
    <GraphCell pieces={cells.pieces} lane={cells.lane} {lanes} work={commit === null} />
  </span>
  {#if commit}
    <span class="min-w-0 flex-1 truncate @max-[480px]/graph:order-2" use:fullText data-git-subject>
      {visibleText(commit.subject)}
    </span>
    <span class="grid w-5 shrink-0 place-items-center @max-[700px]/content:hidden @max-[560px]/graph:hidden">
      <AuthorMark name={commit.author.name} email={commit.author.email} />
    </span>
    <Tip text={fullTime(commit.at)}>
      {#snippet children({ props })}
        <span
          {...props}
          class="w-[52px] shrink-0 whitespace-nowrap text-faint tabular-nums @max-[700px]/content:hidden @max-[480px]/graph:order-2"
        >
          {shortAge(commit.at, minute.now)}
        </span>
      {/snippet}
    </Tip>
  {:else}
    <span class="min-w-0 flex-1 truncate font-semibold @max-[480px]/graph:order-2">
      {t(dirty ? 'git.graph.uncommitted' : 'git.files.none')}
    </span>
    <span class="w-5 shrink-0 @max-[700px]/content:hidden @max-[560px]/graph:hidden"></span>
    <span class="w-[52px] shrink-0 text-faint @max-[700px]/content:hidden @max-[480px]/graph:order-2">
      {t('git.age.now')}
    </span>
  {/if}
</div>
