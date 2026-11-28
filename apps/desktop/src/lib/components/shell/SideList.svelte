<script lang="ts">
  // The projects and their chats in the side bar. Rows have one height and only those
  // in view are drawn, with the tab stop, so a list of any length costs the same. The side bar moves
  // the focus through it.
  import { tick } from 'svelte';
  import { NavRow } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import { layout, ui } from '$lib/stores';
  import ChatRow from './ChatRow.svelte';
  import ProjectRow from './ProjectRow.svelte';
  import { chatRow, ROW_PX, rowsInView, type SideRow } from './side';

  let { rows }: { rows: readonly SideRow[] } = $props();
  const t = i18n.t;

  let box: HTMLElement | undefined = $state();
  let top = $state(0);
  /** Until it is laid out: as high as a window may be. */
  let height = $state(1200);
  /** The row the keyboard was on last. */
  let last = $state<string | null>(null);

  let stop = $derived.by(() => {
    const open = layout.chatOnScreen === null ? null : chatRow(layout.chatOnScreen);
    const at = [last, open].find((id) => id !== null && rows.some((row) => row.id === id));
    return at ?? rows[0]?.id ?? null;
  });
  let drawn = $derived.by(() => {
    const [from, to] = rowsInView(rows.length, top, height);
    const at = rows.findIndex((row) => row.id === stop);
    const inView = Array.from({ length: to - from }, (_, i) => from + i);
    return at < 0 || (at >= from && at < to) ? inView : [...inView, at].sort((a, b) => a - b);
  });

  /** Scrolls a row into view; false when the list does not have it. */
  function reveal(id: string): boolean {
    const at = rows.findIndex((row) => row.id === id);
    if (at < 0 || !box) return false;
    const y = at * ROW_PX;
    if (y < box.scrollTop) box.scrollTop = y;
    else if (y + ROW_PX > box.scrollTop + box.clientHeight) box.scrollTop = y + ROW_PX - box.clientHeight;
    top = box.scrollTop;
    return true;
  }

  /** Puts the focus on a row, wherever it is in the list. */
  export async function focus(id: string): Promise<void> {
    if (!reveal(id)) return;
    last = id;
    await tick();
    box?.querySelector<HTMLElement>(`[data-side-row="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
  }

  /**
   * "Show all" and "Show fewer": the row moves below or above the chats it shows or hides. Taken by a
   * key, it stays in view with the focus on it; under the pointer the list stays where it is.
   */
  async function more(project: string, id: string, event: MouseEvent): Promise<void> {
    ui.toggleAllShown(project);
    if (event.detail !== 0) return;
    await tick();
    await focus(id);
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

<div
  bind:this={box}
  bind:clientHeight={height}
  role="group"
  aria-labelledby="side-projects"
  class="min-h-0 flex-1 overflow-y-auto"
  onscroll={(e) => (top = e.currentTarget.scrollTop)}
  {onfocusin}
  data-side-list
>
  <div class="relative" style:height="{Math.max(0, rows.length * ROW_PX - 1)}px">
    {#each drawn as at (rows[at]?.id)}
      {@const row = rows[at]}
      {#if row}
        <div class="absolute inset-x-0" style:top="{at * ROW_PX}px">
          {#if row.kind === 'project'}
            <ProjectRow group={row.group} stop={row.id === stop} />
          {:else if row.kind === 'chat'}
            <ChatRow item={row.chat} depth={row.depth} stop={row.id === stop} />
          {:else if row.kind === 'missing'}
            <NavRow
              label={t('shell.side.missing')}
              tone="error"
              indent={51}
              tabindex={row.id === stop ? 0 : -1}
              onclick={() => ui.openSettings('projects', { project: row.group.project.id })}
              data-side-row={row.id}
            />
          {:else if row.kind === 'more'}
            <NavRow
              label={t(row.group.more === 'all' ? 'ui.showAll' : 'shell.side.showFewer')}
              tone="muted"
              indent={51}
              tabindex={row.id === stop ? 0 : -1}
              onclick={(event) => void more(row.group.project.id, row.id, event)}
              data-side-row={row.id}
            />
          {:else}
            <div class="flex h-[30px] items-center pl-[51px] text-faint">{t('shell.side.noChats')}</div>
          {/if}
        </div>
      {/if}
    {/each}
  </div>
</div>
