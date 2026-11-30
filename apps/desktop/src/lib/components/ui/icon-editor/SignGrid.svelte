<script lang="ts">
  // The icon editor's grid of signs or emoji: groups one after the other, each under its head, nine
  // tiles a row. Only the rows in view are drawn, and two before and after: the whole set of emoji
  // is some 190 rows. A tile under the pointer or the focus is tried in the preview; a click picks
  // it. One tile takes the Tab key; the arrows, Home and End move between them.
  import { tick } from 'svelte';
  import { emojiUrl } from '$lib/emoji';
  import { cn } from '$lib/utils';
  import { GLYPH_ICONS } from '../glyphs';
  import Pressable from '../Pressable.svelte';
  import { tipProps } from '../tip';
  import {
    COLUMNS,
    headTop,
    rowOfTile,
    rowsInView,
    rowsOf,
    sectionAt,
    tileKey,
    tilesOf,
    type Row,
    type Section,
    type Tile,
  } from './model';

  let {
    sections,
    selected,
    height,
    label,
    scroll = $bindable(0),
    active = $bindable(null),
    onhover,
    onpick,
  }: {
    sections: readonly Section[];
    /** The key of the tile that is chosen (`tileKey`). */
    selected: string | null;
    /** The height of the view, px. */
    height: number;
    label: string;
    /** Where the view is, px: kept by the caller for the next time. */
    scroll?: number;
    /** The section at the top of the view. */
    active?: string | null;
    onhover: (tile: Tile | null) => void;
    onpick: (tile: Tile) => void;
  } = $props();

  let view = $state<HTMLElement | null>(null);
  let model = $derived(rowsOf(sections));
  let tiles = $derived(tilesOf(sections));
  let shown = $derived(rowsInView(model.rows, scroll, height));
  /** The tile that takes the Tab key: the chosen one, else the one the arrows moved to. */
  let focusAt = $state<number | null>(null);
  let chosenAt = $derived(selected === null ? -1 : tiles.findIndex((t) => tileKey(t) === selected));
  let tabAt = $derived.by(() => {
    const wanted = focusAt ?? (chosenAt >= 0 ? chosenAt : 0);
    const inView = shown.some(
      (row) => row.kind === 'tiles' && wanted >= row.first && wanted < row.first + row.tiles.length,
    );
    if (inView) return wanted;
    const first = shown.find((row): row is Extract<Row, { kind: 'tiles' }> => row.kind === 'tiles');
    return first?.first ?? 0;
  });

  // The section at the top follows the view, and a new set of sections (a search) starts at its top.
  $effect(() => {
    active = sectionAt(model.rows, scroll);
  });

  /** The view starts where it was left. */
  function placed(node: HTMLElement): void {
    node.scrollTop = scroll;
  }

  /** Scrolls to a section's head. */
  export function jump(section: string): void {
    const top = headTop(model.rows, section);
    if (top === null || !view) return;
    view.scrollTop = top;
    scroll = view.scrollTop;
  }

  /** Back to the top (a new search). */
  export function top(): void {
    if (view) view.scrollTop = 0;
    scroll = 0;
    focusAt = null;
  }

  async function move(to: number): Promise<void> {
    const at = Math.max(0, Math.min(tiles.length - 1, to));
    focusAt = at;
    const row = rowOfTile(model.rows, at);
    if (row && view) {
      if (row.top < view.scrollTop) view.scrollTop = Math.max(0, row.top - (row.first === at ? 28 : 0));
      else if (row.top + row.height > view.scrollTop + height) view.scrollTop = row.top + row.height - height;
      scroll = view.scrollTop;
    }
    await tick();
    view?.querySelector<HTMLElement>(`[data-tile-at="${at}"]`)?.focus();
  }

  function onkeydown(event: KeyboardEvent): void {
    const at = focusAt ?? tabAt;
    const step: Record<string, number> = {
      ArrowRight: 1,
      ArrowLeft: -1,
      ArrowDown: COLUMNS,
      ArrowUp: -COLUMNS,
    };
    if (event.key in step) {
      event.preventDefault();
      void move(at + (step[event.key] ?? 0));
    } else if (event.key === 'Home') {
      event.preventDefault();
      void move(0);
    } else if (event.key === 'End') {
      event.preventDefault();
      void move(tiles.length - 1);
    }
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions (the arrows of the tiles in it) -->
<div
  bind:this={view}
  class="relative -mx-1 overflow-x-hidden overflow-y-auto px-1"
  style:height="{height}px"
  role="group"
  aria-label={label}
  onscroll={() => view && (scroll = view.scrollTop)}
  onpointerleave={() => onhover(null)}
  {onkeydown}
  {@attach placed}
  data-sign-grid
>
  <div class="relative" style:height="{model.height}px">
    {#each shown as row (row.kind === 'head' ? `h:${row.section.id}` : `t:${row.first}`)}
      {#if row.kind === 'head'}
        <div
          class="absolute inset-x-0 flex items-baseline gap-1.5 px-0.5 pt-2 text-label text-faint"
          style:top="{row.top}px"
          style:height="{row.height}px"
          data-sign-head={row.section.id}
        >
          <span class="truncate">{row.section.label}</span>
          {#if row.section.note}<span class="shrink-0 text-caption">{row.section.note}</span>{/if}
        </div>
      {:else}
        <div class="absolute inset-x-0 flex gap-0.5" style:top="{row.top}px">
          {#each row.tiles as tile, i (tileKey(tile))}
            {@const at = row.first + i}
            {@const on = tileKey(tile) === selected}
            {@const Icon = tile.kind === 'glyph' ? GLYPH_ICONS[tile.id] : null}
            <Pressable
              class={cn(
                'grid size-[38px] shrink-0 place-items-center rounded-md transition-colors',
                on
                  ? 'bg-selected text-fg inset-ring-[1.5px] inset-ring-fg forced-colors:inset-ring-[Highlight]'
                  : 'text-nav over:bg-hover over:text-fg focus-visible:bg-hover',
              )}
              tabindex={at === tabAt ? 0 : -1}
              aria-label={tile.label}
              aria-pressed={on}
              {...tipProps({ text: tile.label })}
              onpointerenter={() => onhover(tile)}
              onfocus={() => {
                focusAt = at;
                onhover(tile);
              }}
              onblur={() => onhover(null)}
              onclick={() => onpick(tile)}
              data-tile-at={at}
              data-tile={tile.id}
              data-tile-kind={tile.kind}
            >
              {#if Icon}
                <Icon size={18} />
              {:else}
                <img
                  src={emojiUrl(tile.id, 64)}
                  alt=""
                  width="26"
                  height="26"
                  decoding="async"
                  draggable="false"
                />
              {/if}
            </Pressable>
          {/each}
        </div>
      {/if}
    {/each}
  </div>
</div>
