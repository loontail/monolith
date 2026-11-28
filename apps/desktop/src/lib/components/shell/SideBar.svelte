<script lang="ts">
  // The side bar: a rail of the window's full height (the button that folds and unfolds the side bar
  // at its top, in the same place either way; Search, Inbox, the pinned projects, the recent ones,
  // All projects, Add project; Settings at its foot) and, unfolded, the list of one project's chats
  // beside it under the brand. Folded, a project's tile opens its list over the window. Picking a
  // tile changes the list, never the tabs; a chat of another project coming in view brings its list.
  // The arrows move along the rail and along the list, Right and Left between them.
  import { tick, untrack } from 'svelte';
  import {
    BrandMark,
    CountBadge,
    ErrorState,
    IconButton,
    LoadingState,
    NavRow,
    Popover,
    Pressable,
  } from '$lib/components/ui';
  import { Inbox, Plus, Search, SideBar as SideBarIcon, Sliders, SquarePen } from '$lib/components/ui/icons';
  import { chatMark } from '$lib/attention/marks';
  import { chatsByProject } from '$lib/chats';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { ProjectId } from '$lib/ipc/client';
  import { app, keymap, layout, projectMeta, projects, sessions, ui, waitingChats, win } from '$lib/stores';
  import { cn } from '$lib/utils';
  import { addProject, newChat, toggleSideBar } from './actions';
  import AllProjects from './AllProjects.svelte';
  import Notices from './Notices.svelte';
  import ProjectHead from './ProjectHead.svelte';
  import RailTile from './RailTile.svelte';
  import { projectMarks, projectRow, railProjects, shownProject, sideRows } from './side';
  import SideList from './SideList.svelte';
  import { side } from './sideState.svelte';
  import { noCore, readAgain, ready } from './start';

  const t = i18n.t;

  let rail: HTMLElement | undefined = $state();
  let panel: HTMLElement | undefined = $state();
  let list: SideList | undefined = $state();
  let peekList: SideList | undefined = $state();
  /** Folded: the tile the list over the window hangs from. */
  let anchor = $state<HTMLElement | null>(null);

  const mark = (chat: (typeof app.sessions)[number]) =>
    chatMark(chat, sessions.get(chat.session.id), ui.unseen.has(chat.session.id));

  let waiting = $derived(waitingChats());
  let inboxName = $derived(
    waiting.length === 0
      ? t('shell.side.inbox')
      : waiting.length === 1
        ? t('shell.side.inboxOne')
        : t('shell.side.inboxCount', { count: waiting.length }),
  );
  let listed = $derived(app.loaded && !noCore() && app.lists !== null && app.projects.length > 0);
  let pinnedIds = $derived(projectMeta.pinned(app.projects).map((p) => p.id));
  let shown = $derived(listed ? shownProject(app.projects, side.picked, layout.projectId, pinnedIds) : null);
  let railed = $derived(
    listed
      ? railProjects({
          projects: app.projects,
          pinned: pinnedIds,
          chats: app.sessions,
          shown: shown?.id ?? null,
        })
      : { pinned: [], recent: [], hidden: 0 },
  );
  let marks = $derived(projectMarks(app.sessions, mark));
  let counts = $derived(chatsByProject(app.sessions));
  let waitingBy = $derived.by(() => {
    const out: Partial<Record<ProjectId, number>> = {};
    for (const chat of waiting) out[chat.session.projectId] = (out[chat.session.projectId] ?? 0) + 1;
    return out;
  });
  let rows = $derived(
    shown
      ? sideRows({ project: shown, chats: app.sessions, pinned: projectMeta.pinnedChats(shown.id), mark })
      : [],
  );
  let peeked = $derived(side.peek === null ? undefined : app.project(side.peek));
  let peekRows = $derived(
    peeked
      ? sideRows({ project: peeked, chats: app.sessions, pinned: projectMeta.pinnedChats(peeked.id), mark })
      : [],
  );
  /** The tile the rail's tab stop is on: the list's project, else the first one. */
  let tileStop = $derived(shown?.id ?? railed.pinned[0]?.id ?? railed.recent[0]?.id ?? null);

  // What is kept of the projects, once they are read.
  $effect(() => {
    if (app.projectsRead && !projectMeta.loaded) untrack(() => void projectMeta.load());
  });

  // A chat or a tab coming in view brings its project's list: what was picked gives way.
  let inView = $derived(`${layout.projectId ?? ''}|${layout.chatId ?? ''}|${layout.active.id}`);
  $effect(() => {
    void inView;
    untrack(() => (side.picked = null));
  });

  // Unfolded, nothing floats; a project that went closes its list.
  $effect(() => {
    if (side.peek !== null && (layout.sideBar || !peeked)) untrack(() => (side.peek = null));
  });

  // ---- Dragging a pinned tile among the pinned ones ----

  /** A tile's place on the rail with the gap after it, px. */
  const SLOT_PX = 40;
  /** How far the pointer goes before a press becomes a drag, px. */
  const DRAG_PX = 4;
  let drag = $state<{ id: ProjectId; from: number; y: number; dy: number } | null>(null);
  /** The click that ends a drag picks nothing. */
  let dragged = false;

  function grab(event: PointerEvent, id: ProjectId, from: number): void {
    if (event.button !== 0 || railed.pinned.length < 2) return;
    drag = { id, from, y: event.clientY, dy: 0 };
  }

  function dragTo(event: PointerEvent): void {
    if (!drag) return;
    const dy = event.clientY - drag.y;
    if (drag.dy !== 0 || Math.abs(dy) > DRAG_PX) {
      const top = -drag.from * SLOT_PX;
      const bottom = (railed.pinned.length - 1 - drag.from) * SLOT_PX;
      drag.dy = Math.max(top, Math.min(bottom, dy)) || 0.01;
    }
  }

  function drop(): void {
    if (!drag) return;
    const { id, from, dy } = drag;
    drag = null;
    if (dy === 0) return;
    dragged = true;
    setTimeout(() => (dragged = false));
    const to = from + Math.round(dy / SLOT_PX);
    if (to !== from) void projectMeta.movePin(app.projects, id, to);
  }

  function pick(id: ProjectId, at: HTMLElement): void {
    if (dragged) return;
    if (layout.sideBar) {
      side.picked = id;
      return;
    }
    anchor = at;
    side.peek = side.peek === id ? null : id;
  }

  /** Folded, the list over the window unfolds into the side bar. */
  function unfold(): void {
    const id = side.peek;
    side.peek = null;
    if (id !== null) side.picked = id;
    toggleSideBar();
  }

  // ---- Keys ----

  const RAIL_ITEMS = '[data-rail-item]';
  /** The button that reads the lists again after they could not be read. */
  const AGAIN = 'again';

  const railItems = (): HTMLElement[] => [...(rail?.querySelectorAll<HTMLElement>(RAIL_ITEMS) ?? [])];

  /** The panel's rows, as they are drawn: New chat, then the list's, else Try again or Add project. */
  function panelStops(): string[] {
    if (!app.loaded || noCore()) return [];
    if (app.lists === null) return [AGAIN];
    if (app.projects.length === 0) return ['add'];
    return ['new', ...(list?.stops() ?? [])];
  }

  function focusPanel(id: string | undefined): void {
    if (id === undefined) return;
    if (id === AGAIN) panel?.querySelector<HTMLElement>('[data-side-failed] button')?.focus();
    else if (id === 'new' || id === 'add')
      panel?.querySelector<HTMLElement>(`[data-side-row="${id}"]`)?.focus();
    else void list?.focus(id);
  }

  /** Into the list: where its tab stop is, else its first row. */
  function intoPanel(): void {
    const all = panelStops();
    focusPanel(list?.stopId() ?? all[0]);
  }

  /** Back to the rail: the list's project, else the first of it. */
  function intoRail(): void {
    const tile = shown ? rail?.querySelector<HTMLElement>(`[data-side-row="${projectRow(shown.id)}"]`) : null;
    (tile ?? railItems()[0])?.focus();
  }

  function moving(event: KeyboardEvent): boolean {
    return !(event.ctrlKey || event.altKey || event.metaKey || event.shiftKey);
  }

  function onRailKey(event: KeyboardEvent): void {
    if (!moving(event) || !(event.target instanceof HTMLElement)) return;
    const all = railItems();
    const at = all.indexOf(event.target.closest<HTMLElement>(RAIL_ITEMS) ?? event.target);
    if (at < 0) return;
    if (event.key === 'ArrowDown') all[Math.min(all.length - 1, at + 1)]?.focus();
    else if (event.key === 'ArrowUp') all[Math.max(0, at - 1)]?.focus();
    else if (event.key === 'Home') all[0]?.focus();
    else if (event.key === 'End') all.at(-1)?.focus();
    else if (event.key === 'ArrowRight' && layout.sideBar) intoPanel();
    else return;
    event.preventDefault();
  }

  function onPanelKey(event: KeyboardEvent): void {
    if (!moving(event)) return;
    const el =
      event.target instanceof Element
        ? event.target.closest<HTMLElement>('[data-side-row], [data-side-failed]')
        : null;
    const id = el?.dataset.sideRow ?? (el ? AGAIN : undefined);
    if (!id) return;
    const all = panelStops();
    const at = all.indexOf(id);
    if (event.key === 'ArrowDown') focusPanel(all[at + 1]);
    else if (event.key === 'ArrowUp') focusPanel(all[at - 1]);
    else if (event.key === 'Home') focusPanel(all[0]);
    else if (event.key === 'End') focusPanel(all.at(-1));
    else if (event.key === 'ArrowLeft') intoRail();
    else return;
    event.preventDefault();
  }

  function onPeekKey(event: KeyboardEvent & { currentTarget: HTMLElement }): void {
    if (!moving(event) || !(event.target instanceof Element)) return;
    const id = event.target.closest<HTMLElement>('[data-side-row]')?.dataset.sideRow;
    if (!id) return;
    const all = ['new', ...(peekList?.stops() ?? [])];
    const at = all.indexOf(id);
    const to =
      event.key === 'ArrowDown' ? all[at + 1] : event.key === 'ArrowUp' ? all[Math.max(0, at - 1)] : null;
    if (to === null) return;
    event.preventDefault();
    if (to === 'new') event.currentTarget.querySelector<HTMLElement>('[data-side-row="new"]')?.focus();
    else if (to !== undefined) void peekList?.focus(to);
  }

  async function peekNew(id: ProjectId): Promise<void> {
    side.peek = null;
    await tick();
    newChat(id);
  }
</script>

<svelte:window onpointermove={dragTo} onpointerup={drop} onpointercancel={() => (drag = null)} />

<!-- svelte-ignore a11y_no_noninteractive_element_interactions (the keys of its buttons) -->
<nav
  bind:this={rail}
  aria-label={t('shell.side.rail')}
  class="relative z-bar flex h-full w-[52px] shrink-0 flex-col items-center gap-1.5 border-r border-line surface-side pb-2.5"
  onkeydown={onRailKey}
  data-side-rail
  data-measure="side-rail"
>
  <div class="-mb-1 grid h-11 w-full shrink-0 place-items-center" data-tauri-drag-region="deep">
    <IconButton
      label={t('shell.window.side')}
      keys={keymap.caps('leftSide')}
      icon={SideBarIcon}
      active={layout.sideBar}
      tip="right"
      onclick={toggleSideBar}
      data-measure="title-toggle"
      data-side-toggle
      data-rail-item
    />
  </div>
  <IconButton
    label={t('shell.key.search')}
    keys={keymap.caps('search')}
    icon={Search}
    tip="right"
    onclick={() => ui.openSearch()}
    data-side-row="search"
    data-rail-item
  />
  <span class="relative grid">
    <IconButton
      label={inboxName}
      icon={Inbox}
      active={ready() && layout.active.kind === 'inbox'}
      tip="right"
      onclick={() => ui.openInbox()}
      data-side-row="inbox"
      data-rail-item
    />
    <CountBadge
      value={waiting.length}
      label={String(waiting.length)}
      class="pointer-events-none absolute -top-1.5 -right-2"
    />
  </span>

  {#if railed.pinned.length + railed.recent.length > 0}
    <span class="my-[3px] h-px w-6 shrink-0 bg-line" aria-hidden="true"></span>
  {/if}
  <div
    class="flex min-h-0 flex-col items-center gap-1.5 overflow-y-auto"
    role="group"
    aria-label={t('shell.side.projects')}
  >
    {#each railed.pinned as project, at (project.id)}
      <RailTile
        {project}
        mark={marks.get(project.id) ?? null}
        selected={layout.sideBar ? shown?.id === project.id : side.peek === project.id}
        stop={tileStop === project.id}
        chats={counts.get(project.id)?.length ?? 0}
        waiting={waitingBy[project.id] ?? 0}
        onpick={(anchor) => pick(project.id, anchor)}
        ongrab={(event) => grab(event, project.id, at)}
        lift={drag?.id === project.id ? drag.dy : 0}
      />
    {/each}
    {#if railed.pinned.length > 0 && railed.recent.length > 0}
      <span class="my-[3px] h-px w-6 shrink-0 bg-line" aria-hidden="true" data-rail-split></span>
    {/if}
    {#each railed.recent as project (project.id)}
      <RailTile
        {project}
        mark={marks.get(project.id) ?? null}
        selected={layout.sideBar ? shown?.id === project.id : side.peek === project.id}
        stop={tileStop === project.id}
        chats={counts.get(project.id)?.length ?? 0}
        waiting={waitingBy[project.id] ?? 0}
        onpick={(at) => pick(project.id, at)}
      />
    {/each}
  </div>
  {#if listed}
    <AllProjects
      onpick={(id) => {
        if (layout.sideBar) side.picked = id;
        else {
          // A project the rail does not show hangs its list from All projects.
          anchor =
            rail?.querySelector<HTMLElement>(`[data-side-row="${projectRow(id)}"]`) ??
            rail?.querySelector<HTMLElement>('[data-side-row="all-projects"]') ??
            null;
          side.peek = id;
        }
      }}
    />
  {/if}
  <Pressable
    aria-label={t('shell.side.addProject')}
    busy={projects.busy}
    class="grid size-8 shrink-0 place-items-center rounded-md border border-dashed border-line-strong text-faint over:bg-hover over:text-fg"
    onclick={() => void addProject().then((added) => added && (side.picked = added.id))}
    data-side-row="add-project"
    data-rail-item
  >
    <Plus size={16} />
  </Pressable>

  <div class="flex-1" data-tauri-drag-region></div>
  <IconButton
    label={t('shell.side.settings')}
    icon={Sliders}
    tip="right"
    onclick={() => ui.openSettings()}
    data-side-row="settings"
    data-rail-item
  />
</nav>

{#if layout.sideBar}
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions (the keys of its rows) -->
  <aside
    bind:this={panel}
    aria-label={t('shell.side.label')}
    class="flex h-full w-[248px] shrink-0 flex-col border-r border-line surface-side"
    onkeydown={onPanelKey}
    data-side-bar
    data-measure="side-bar"
  >
    <div
      class={cn(
        'flex h-11 shrink-0 items-center gap-[9px] px-2.5 transition-opacity',
        !win.focused && 'opacity-50',
      )}
      data-tauri-drag-region="deep"
      data-brand
      data-measure="title-left"
    >
      <BrandMark />
      <span class="brand font-semibold">{t('app.brand')}</span>
    </div>

    {#if !app.loaded}
      <div class="flex h-[30px] shrink-0 items-center px-4.5"><LoadingState scale="row" /></div>
    {:else if noCore()}
      <!-- The core never answered: the centre says so, with the one Try again. -->
    {:else if app.lists === null}
      <!-- What the core did not say is not "none". -->
      <div class="shrink-0 px-4.5 py-1" data-side-failed>
        <ErrorState
          scale="row"
          class="flex-wrap"
          text={t('shell.side.failed')}
          actions={[{ label: t('ui.tryAgain'), busy: app.loading, onclick: () => void readAgain() }]}
        />
      </div>
    {:else if app.projects.length === 0}
      <div class="shrink-0 px-2">
        <NavRow
          icon={Plus}
          label={t('shell.side.addProject')}
          onclick={() => void addProject()}
          data-side-row="add"
        />
      </div>
    {:else if shown}
      <ProjectHead project={shown} id="side-project" />
    {/if}

    <!-- The list, and the notices at its foot: they take at most 60 % of it and scroll, the list keeps
         the rest. -->
    <div class="flex min-h-0 flex-1 flex-col gap-0.5 px-2 pb-2" data-measure="side-middle">
      {#if listed && shown}
        <NavRow
          icon={SquarePen}
          label={t('shell.tab.new')}
          keys={keymap.caps('newChat').join(' ') || undefined}
          selected={ready() && layout.active.kind === 'new' && layout.active.projectId === shown.id}
          tabindex={0}
          onclick={() => newChat(shown.id)}
          class="shrink-0"
          data-side-row="new"
          data-measure="side-row"
        />
        <SideList bind:this={list} {rows} label="side-project" />
      {/if}
      <Notices place="side" />
    </div>
  </aside>
{/if}

<Popover.Root
  bind:open={() => side.peek !== null && peeked !== undefined, (open) => !open && (side.peek = null)}
>
  {#if peeked}
    <Popover.Content
      {anchor}
      side="right"
      align="start"
      offset={10}
      width={268}
      label={t('shell.side.projectList', { name: peeked.name })}
    >
      <!-- svelte-ignore a11y_no_static_element_interactions (the keys of its rows) -->
      <div class="flex flex-col" onkeydown={onPeekKey} data-side-peek={peeked.id}>
        <ProjectHead project={peeked} id="side-peek-project">
          {#snippet end()}
            <IconButton icon={SideBarIcon} label={t('shell.side.unfold')} onclick={unfold} data-side-unfold />
          {/snippet}
        </ProjectHead>
        <div class="flex flex-col gap-0.5 px-1 pb-1">
          <NavRow
            icon={SquarePen}
            label={t('shell.tab.new')}
            keys={keymap.caps('newChat').join(' ') || undefined}
            onclick={() => void peekNew(peeked.id)}
            class="shrink-0"
            data-side-row="new"
          />
          <SideList
            bind:this={peekList}
            rows={peekRows}
            label="side-peek-project"
            fit={420}
            onopen={() => (side.peek = null)}
          />
        </div>
      </div>
    </Popover.Content>
  {/if}
</Popover.Root>

<style>
  .brand {
    letter-spacing: -0.01em;
  }
</style>
