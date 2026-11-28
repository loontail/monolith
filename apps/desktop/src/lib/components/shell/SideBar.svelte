<script lang="ts">
  // The side bar: a rail of the window's full height (the button that folds and unfolds the side bar
  // at its top, in the same place either way; Search, Inbox, the pinned projects, the recent ones,
  // All projects, Add project; Settings at its foot) and, unfolded, the list of one project's chats
  // beside it under the brand, or the Inbox's chats of every project. Folded, a project's tile opens
  // its list over the window, and Inbox the Inbox's. Picking a tile changes the list, never the
  // tabs; a chat of another project coming in view brings its list. The arrows move along the rail
  // and along the list, Right and Left between them; Alt with Up or Down moves a pinned project.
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
  import InboxHead from './InboxHead.svelte';
  import {
    inboxCount,
    inboxRows,
    projectMarks,
    projectRow,
    railProjects,
    shownProject,
    sideRows,
  } from './side';
  import SideList from './SideList.svelte';
  import { side } from './sideState.svelte';
  import { noCore, readAgain, ready } from './start';

  const t = i18n.t;

  let rail: HTMLElement | undefined = $state();
  let panel: HTMLElement | undefined = $state();
  let list: SideList | undefined = $state();
  let peekList: SideList | undefined = $state();
  /** Folded: the tile (or Inbox) the list over the window hangs from. */
  let anchor = $state<HTMLElement | null>(null);
  let inboxButton = $state<HTMLButtonElement | null>(null);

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
  const listOf = (project: (typeof app.projects)[number]) =>
    sideRows({
      project,
      chats: app.sessions,
      pinned: projectMeta.pinnedChats(project.id),
      mark,
      archived: side.archived.has(project.id),
    });
  let rows = $derived(shown ? listOf(shown) : []);
  let peeked = $derived(side.peek === null ? undefined : app.project(side.peek));
  let peekRows = $derived(peeked ? listOf(peeked) : []);
  /** The Inbox can list: the lists were read (with or without projects). */
  let inboxListed = $derived(app.loaded && !noCore() && app.lists !== null);
  let inboxed = $derived(
    inboxListed && (side.inbox || side.peekInbox) ? inboxRows({ chats: app.sessions, waiting, mark }) : [],
  );
  let inboxSum = $derived(inboxCount(inboxed));
  /** The panel shows the Inbox. */
  let panelInbox = $derived(layout.sideBar && side.inbox);
  /** Which tile is the list's: unfolded the one the list shows (none beside the Inbox), folded the one whose list floats, else the one in view. */
  const isSelected = (id: ProjectId) =>
    layout.sideBar ? !side.inbox && shown?.id === id : !side.peekInbox && (side.peek ?? shown?.id) === id;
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
    const floats =
      (side.peek !== null && !peeked) || ((side.peek !== null || side.peekInbox) && layout.sideBar);
    if (floats) untrack(() => side.float(null));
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
      side.show(id);
      return;
    }
    anchor = at;
    side.float(side.peek === id ? null : id);
  }

  /** Inbox on the rail: the panel shows it, or the project's list again; folded, it floats. */
  function inbox(at: HTMLElement): void {
    if (layout.sideBar) {
      side.inbox = !side.inbox;
      return;
    }
    anchor = at;
    side.float(side.peekInbox ? null : 'inbox');
  }

  /** Folded, the list over the window unfolds into the side bar. */
  function unfold(): void {
    const id = side.peek;
    const wasInbox = side.peekInbox;
    side.float(null);
    if (id !== null) side.show(id);
    else if (wasInbox) side.inbox = true;
    toggleSideBar();
  }

  // ---- Keys ----

  const RAIL_ITEMS = '[data-rail-item]';
  /** The button that reads the lists again after they could not be read. */
  const AGAIN = 'again';

  const railItems = (): HTMLElement[] => [...(rail?.querySelectorAll<HTMLElement>(RAIL_ITEMS) ?? [])];

  /** The panel's rows, as they are drawn: New chat, then the list's (the Inbox's alone), else Try again or Add project. */
  function panelStops(): string[] {
    if (!app.loaded || noCore()) return [];
    if (app.lists === null) return [AGAIN];
    if (side.inbox) return list?.stops() ?? [];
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

  /** Alt+Up or Alt+Down on a pinned tile: it moves among the pinned ones, and keeps the keys. */
  async function moveKey(event: KeyboardEvent, el: HTMLElement): Promise<void> {
    const id = el.closest<HTMLElement>('[data-rail-project]')?.dataset.railProject;
    const from = railed.pinned.findIndex((p) => p.id === id);
    if (id === undefined || from < 0) return;
    event.preventDefault();
    const to = from + (event.key === 'ArrowUp' ? -1 : 1);
    if (to < 0 || to >= railed.pinned.length) return;
    await projectMeta.movePin(app.projects, id, to);
    await tick();
    rail?.querySelector<HTMLElement>(`[data-side-row="${projectRow(id)}"]`)?.focus();
  }

  /** Folded, Right on a tile or on Inbox opens its list over the window with the keys in it. */
  async function floatInto(el: HTMLElement): Promise<void> {
    const id = el.closest<HTMLElement>('[data-rail-project]')?.dataset.railProject;
    const isInbox = el.dataset.sideRow === 'inbox';
    if (id === undefined && !isInbox) return;
    anchor = el;
    side.float(isInbox ? 'inbox' : (id as ProjectId));
    await tick();
    await tick();
    focusFloat(floatStops()[0]);
  }

  function onRailKey(event: KeyboardEvent): void {
    if (!(event.target instanceof HTMLElement)) return;
    const plainAlt = event.altKey && !(event.ctrlKey || event.metaKey || event.shiftKey);
    if (plainAlt && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
      void moveKey(event, event.target);
      return;
    }
    if (!moving(event)) return;
    const all = railItems();
    const at = all.indexOf(event.target.closest<HTMLElement>(RAIL_ITEMS) ?? event.target);
    if (at < 0) return;
    if (event.key === 'ArrowDown') all[Math.min(all.length - 1, at + 1)]?.focus();
    else if (event.key === 'ArrowUp') all[Math.max(0, at - 1)]?.focus();
    else if (event.key === 'Home') all[0]?.focus();
    else if (event.key === 'End') all.at(-1)?.focus();
    else if (event.key === 'ArrowRight' && layout.sideBar) intoPanel();
    else if (event.key === 'ArrowRight') void floatInto(event.target);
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

  /** The rows of the list over the window: New chat and the project's, or the Inbox's. */
  function floatStops(): string[] {
    const rows = peekList?.stops() ?? [];
    return side.peekInbox ? rows : ['new', ...rows];
  }

  function focusFloat(id: string | undefined): void {
    if (id === undefined) return;
    if (id === 'new') document.querySelector<HTMLElement>('[data-side-peek] [data-side-row="new"]')?.focus();
    else void peekList?.focus(id);
  }

  /** As in the side bar's list: Up, Down, Home, End; Left goes back to the tile it hangs from. */
  function onPeekKey(event: KeyboardEvent): void {
    if (!moving(event) || !(event.target instanceof Element)) return;
    const id = event.target.closest<HTMLElement>('[data-side-row]')?.dataset.sideRow;
    if (!id) return;
    const all = floatStops();
    const at = all.indexOf(id);
    if (event.key === 'ArrowDown') focusFloat(all[at + 1]);
    else if (event.key === 'ArrowUp') focusFloat(all[Math.max(0, at - 1)]);
    else if (event.key === 'Home') focusFloat(all[0]);
    else if (event.key === 'End') focusFloat(all.at(-1));
    else if (event.key === 'ArrowLeft') {
      const back = anchor;
      side.float(null);
      back?.focus();
    } else return;
    event.preventDefault();
  }

  async function peekNew(id: ProjectId): Promise<void> {
    side.float(null);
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
      bind:ref={inboxButton}
      label={inboxName}
      icon={Inbox}
      active={panelInbox || side.peekInbox || (ready() && layout.active.kind === 'inbox')}
      tip="right"
      onclick={() => inboxButton && inbox(inboxButton)}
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
  <!-- Its padding keeps a tile's focus ring, and a tile dragged to the end, inside what scrolls. -->
  <div
    class="-my-1 flex min-h-0 flex-col items-center gap-1.5 overflow-y-auto py-1"
    role="group"
    aria-label={t('shell.side.projects')}
  >
    {#each railed.pinned as project, at (project.id)}
      <RailTile
        {project}
        mark={marks.get(project.id) ?? null}
        selected={isSelected(project.id)}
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
        selected={isSelected(project.id)}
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
        if (layout.sideBar) side.show(id);
        else {
          // A project the rail does not show hangs its list from All projects.
          anchor =
            rail?.querySelector<HTMLElement>(`[data-side-row="${projectRow(id)}"]`) ??
            rail?.querySelector<HTMLElement>('[data-side-row="all-projects"]') ??
            null;
          side.float(id);
        }
      }}
    />
  {/if}
  <Pressable
    aria-label={t('shell.side.addProject')}
    busy={projects.busy}
    class="grid size-8 shrink-0 place-items-center rounded-md border border-dashed border-line-strong text-faint over:bg-hover over:text-fg"
    onclick={() => void addProject().then((added) => added && side.show(added.id))}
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

    {#if side.inbox}
      <InboxHead id="side-inbox" chats={inboxListed ? inboxSum.chats : null} projects={inboxSum.projects} />
    {/if}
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
    {:else if side.inbox}
      <!-- The Inbox's head stands above. -->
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
      {#if side.inbox}
        {#if inboxListed}<SideList bind:this={list} rows={inboxed} label="side-inbox" />{/if}
      {:else if listed && shown}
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
  bind:open={
    () => side.peekInbox || (side.peek !== null && peeked !== undefined), (open) => !open && side.float(null)
  }
>
  {#if side.peekInbox}
    <Popover.Content
      {anchor}
      side="right"
      align="start"
      offset={10}
      width={268}
      label={t('shell.side.inbox')}
    >
      <!-- svelte-ignore a11y_no_static_element_interactions (the keys of its rows) -->
      <div class="flex flex-col" onkeydown={onPeekKey} data-side-peek="inbox">
        <InboxHead
          id="side-peek-inbox"
          chats={inboxListed ? inboxSum.chats : null}
          projects={inboxSum.projects}
          onopen={() => side.float(null)}
        >
          {#snippet end()}
            <IconButton icon={SideBarIcon} label={t('shell.side.unfold')} onclick={unfold} data-side-unfold />
          {/snippet}
        </InboxHead>
        <div class="flex flex-col gap-0.5 px-1 pb-1">
          {#if inboxListed}
            <SideList
              bind:this={peekList}
              rows={inboxed}
              label="side-peek-inbox"
              fit={420}
              onopen={() => side.float(null)}
            />
          {/if}
        </div>
      </div>
    </Popover.Content>
  {:else if peeked}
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
            onopen={() => side.float(null)}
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
