<script lang="ts">
  // The chats of one project, in the side bar or in the list over the window. Rows have a few heights
  // and only those in view are drawn, with the tab stop, so a list of any length costs the same. The side bar moves the focus through it. "Archived N" shows
  // the project's archived chats under it, or hides them again.
  import { tick } from 'svelte';
  import { ContextMenu, NavRow } from '@monolith/design-system';
  import { Archive } from '@monolith/design-system/icons';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import { layout, ui } from '$lib/stores';
  import ChatItems from '../chat/ChatItems.svelte';
  import ChatRow from './ChatRow.svelte';
  import { chatRow, focusable, rowHeight, rowsInView, rowTops, type SideLabel, type SideRow } from './side';
  import { side } from './sideState.svelte';

  let {
    rows,
    label,
    fit,
    onopen,
  }: {
    rows: readonly SideRow[];
    /** The id of what names the list. */
    label: string;
    /** As high as its rows, up to this many px (the list over the window); without it, its room's. */
    fit?: number;
    /** A chat was opened from it. */
    onopen?: () => void;
  } = $props();
  const t = i18n.t;

  const LABELS: Readonly<Record<SideLabel, MessageKey>> = {
    pinned: 'shell.side.pinned',
    chats: 'shell.side.chats',
  };

  let box: HTMLElement | undefined = $state();
  let top = $state(0);
  /** Until it is laid out: as high as a window may be. */
  let height = $state(1200);
  /** The row the keyboard was on last. */
  let last = $state<string | null>(null);

  let places = $derived(rowTops(rows));
  let stop = $derived.by(() => {
    const open = layout.chatOnScreen === null ? null : chatRow(layout.chatOnScreen);
    const at = [last, open].find((id) => id !== null && rows.some((row) => row.id === id && focusable(row)));
    return at ?? rows.find(focusable)?.id ?? null;
  });
  let drawn = $derived.by(() => {
    const [from, to] = rowsInView(places.tops, top, height);
    const at = rows.findIndex((row) => row.id === stop);
    const inView = Array.from({ length: to - from }, (_, i) => from + i);
    return at < 0 || (at >= from && at < to) ? inView : [...inView, at].sort((a, b) => a - b);
  });

  /** Scrolls a row into view; false when the list does not have it. */
  function reveal(id: string): boolean {
    const at = rows.findIndex((row) => row.id === id);
    const row = rows[at];
    if (!row || !box) return false;
    const y = places.tops[at] ?? 0;
    const h = rowHeight(row);
    if (y < box.scrollTop) box.scrollTop = y;
    else if (y + h > box.scrollTop + box.clientHeight) box.scrollTop = y + h - box.clientHeight;
    top = box.scrollTop;
    return true;
  }

  // ---- The menu of the right click ----

  let menuOpen = $state(false);
  /** The tile it was opened on. */
  let menuFor = $state.raw<Extract<SideRow, { kind: 'chat' }> | null>(null);

  function oncontextmenu(event: MouseEvent): void {
    const el = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-chat-tile]') : null;
    const row = rows.find((r) => r.kind === 'chat' && r.chat.session.id === el?.dataset.chatTile);
    if (row?.kind === 'chat') {
      menuFor = row;
      return;
    }
    // Between the tiles there is no menu.
    event.preventDefault();
    event.stopPropagation();
  }

  /** Puts the focus on a row, wherever it is in the list. */
  export async function focus(id: string): Promise<void> {
    if (!reveal(id)) return;
    last = id;
    await tick();
    box?.querySelector<HTMLElement>(`[data-side-row="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
  }

  /** The rows that take the focus, in their order. */
  export function stops(): string[] {
    return rows.filter(focusable).map((row) => row.id);
  }

  /** The list's tab stop. */
  export function stopId(): string | null {
    return stop;
  }

  function onfocusin(event: FocusEvent): void {
    const el = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-side-row]') : null;
    last = el?.dataset.sideRow ?? last;
  }

  // The chat that comes on screen is in view in the list, too.
  $effect(() => {
    const id = layout.chatOnScreen;
    if (id !== null) void tick().then(() => reveal(chatRow(id)));
  });
</script>

<!-- The right click on a chat's tile: one menu for the whole list, of the tile it was on. -->
<ContextMenu.Root bind:open={menuOpen}>
  <ContextMenu.Trigger>
    {#snippet child({ props })}
      <div
        {...props}
        bind:this={box}
        bind:clientHeight={height}
        role="group"
        aria-labelledby={label}
        class={fit === undefined ? 'min-h-0 flex-1 overflow-y-auto' : 'shrink-0 overflow-y-auto'}
        style:height={fit === undefined ? undefined : `${Math.min(places.total, fit)}px`}
        onscroll={(e) => (top = e.currentTarget.scrollTop)}
        {onfocusin}
        oncontextmenucapture={oncontextmenu}
        data-side-list
      >
        <div class="relative" style:height="{places.total}px">
          {#each drawn as at (rows[at]?.id)}
            {@const row = rows[at]}
            {#if row}
              <div class="absolute inset-x-0" style:top="{places.tops[at] ?? 0}px">
                {#if row.kind === 'chat'}
                  <ChatRow {row} stop={row.id === stop} held={menuOpen && menuFor?.id === row.id} {onopen} />
                {:else if row.kind === 'missing'}
                  <NavRow
                    corner="nested"
                    label={t('shell.side.missing')}
                    tone="error"
                    indent={10}
                    tabindex={row.id === stop ? 0 : -1}
                    onclick={() => {
                      const id = row.id.slice('missing:'.length);
                      ui.openSettings('projects', { project: id });
                    }}
                    data-side-row={row.id}
                  />
                {:else if row.kind === 'archived'}
                  <NavRow
                    corner="nested"
                    icon={Archive}
                    label={t('shell.side.archived')}
                    tone="muted"
                    tabindex={row.id === stop ? 0 : -1}
                    aria-expanded={row.open}
                    onclick={() => side.toggleArchived(row.project)}
                    data-side-row={row.id}
                  >
                    {#snippet trailing()}
                      <span class="shrink-0 text-caption text-muted tabular-nums">{row.count}</span>
                    {/snippet}
                  </NavRow>
                {:else if row.kind === 'label'}
                  <!-- Its words 6 px over its first row, where the side bar's icons stand. -->
                  <div
                    class="flex h-row-label items-end px-row-x pb-1 text-caption text-muted"
                    data-side-label={row.label}
                  >
                    {t(LABELS[row.label])}
                  </div>
                {:else}
                  <div class="flex h-row items-center px-row-x text-faint" data-side-empty={row.kind}>
                    {t('shell.side.noChats')}
                  </div>
                {/if}
              </div>
            {/if}
          {/each}
        </div>
      </div>
    {/snippet}
  </ContextMenu.Trigger>
  <ContextMenu.Content label={t('shell.chat.menu')}>
    {#if menuFor}
      <ChatItems
        chat={menuFor.chat}
        pinned={menuFor.pinned}
        fork={menuFor.mark !== 'failed'}
        close={() => (menuOpen = false)}
      />
    {/if}
  </ContextMenu.Content>
</ContextMenu.Root>
