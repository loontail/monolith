<script lang="ts">
  // The side bar, of the window's full height. Unfolded, one column: a band with the button that
  // folds it and the brand; the switcher of the project whose chats it lists (how many chats of the
  // other projects need the user stands on it); New chat, Search and Inbox; the project's chats, or
  // the Inbox's of every project while Inbox is on, with the notices at their foot; Settings at the
  // foot. Folded, a rail: the same button in the same place, the project's square, New chat, Search,
  // Inbox, Settings at the foot; the square opens its project's list over the window, Inbox the
  // Inbox's. Picking a project changes the list, never the tabs; a chat of another project coming in
  // view brings its list. The arrows go down the column (folded, the rail; Right opens the list over
  // the window, Left comes back from it).
  import { tick, untrack } from 'svelte';
  import {
    BrandMark,
    CountBadge,
    ErrorState,
    IconButton,
    LoadingState,
    NavRow,
    Popover,
  } from '$lib/components/ui';
  import { Inbox, Plus, Search, SideBar as SideBarIcon, Sliders, SquarePen } from '$lib/components/ui/icons';
  import { chatMark } from '$lib/attention/marks';
  import { chatsByProject } from '$lib/chats';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { ProjectId } from '$lib/ipc/client';
  import { app, keymap, layout, projectMeta, sessions, ui, waitingChats, win } from '$lib/stores';
  import { cn } from '$lib/utils';
  import { addProject, newChat, toggleSideBar } from './actions';
  import InboxHead from './InboxHead.svelte';
  import Notices from './Notices.svelte';
  import ProjectSwitch from './ProjectSwitch.svelte';
  import RailTile from './RailTile.svelte';
  import { inboxCount, inboxRows, projectMarks, shownProject, sideRows, waitingByProject } from './side';
  import SideList from './SideList.svelte';
  import { side } from './sideState.svelte';
  import { noCore, readAgain, ready } from './start';

  const t = i18n.t;

  let nav: HTMLElement | undefined = $state();
  let list: SideList | undefined = $state();
  let peekList: SideList | undefined = $state();
  /** Folded: the square (or Inbox) the list over the window hangs from. */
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
  let waitingBy = $derived(waitingByProject(waiting));
  /** How many chats need the user outside a project. */
  const othersOf = (id: ProjectId) => waiting.length - (waitingBy.get(id) ?? 0);
  let marks = $derived(projectMarks(app.sessions, mark));
  let counts = $derived(chatsByProject(app.sessions));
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
  /** The column lists the Inbox. */
  let columnInbox = $derived(layout.sideBar && side.inbox);
  let inboxTab = $derived(ready() && layout.active.kind === 'inbox');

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

  /** Folded, the project's square: its list floats over the window, or goes. */
  function float(id: ProjectId, at: HTMLElement): void {
    anchor = at;
    side.float(side.peek === id ? null : id);
  }

  /** Inbox: the column lists it, or the project's chats again; folded, it floats. */
  function inbox(at: HTMLElement | null): void {
    if (layout.sideBar) {
      side.inbox = !side.inbox;
      return;
    }
    anchor = at;
    side.float(side.peekInbox ? null : 'inbox');
  }

  /** A project picked in the switcher over the window: its list floats in place of the other one. */
  function pickFloating(id: ProjectId): void {
    side.show(id);
    side.float(id);
  }

  /** Folded, the Inbox over the window unfolds into the side bar, listed there. */
  function unfold(): void {
    side.float(null);
    side.inbox = true;
    toggleSideBar();
  }

  // ---- Keys ----

  /** The button that reads the lists again after they could not be read. */
  const AGAIN = 'again';

  /** The rows the arrows go along, as they are drawn, from the band's button to Settings. */
  function stops(): string[] {
    const out = ['toggle'];
    if (!layout.sideBar) {
      if (shown) out.push('project', 'new');
      return [...out, 'search', 'inbox', 'settings'];
    }
    if (app.loaded && !noCore()) {
      if (app.lists === null) out.push(AGAIN);
      else if (app.projects.length === 0) out.push('add');
      else if (shown) out.push('project');
    }
    if (shown) out.push('new');
    return [...out, 'search', 'inbox', ...(list?.stops() ?? []), 'settings'];
  }

  function focusStop(id: string | undefined): void {
    if (id === undefined) return;
    if (id === AGAIN) nav?.querySelector<HTMLElement>('[data-side-failed] button')?.focus();
    else if (list?.stops().includes(id)) void list.focus(id);
    else nav?.querySelector<HTMLElement>(`[data-side-row="${id}"]`)?.focus();
  }

  function moving(event: KeyboardEvent): boolean {
    return !(event.ctrlKey || event.altKey || event.metaKey || event.shiftKey);
  }

  /** Folded, Right on the square or on Inbox opens its list over the window with the keys in it. */
  async function floatInto(el: HTMLElement): Promise<void> {
    const isInbox = el.dataset.sideRow === 'inbox';
    if (!isInbox && !shown) return;
    anchor = el;
    side.float(isInbox ? 'inbox' : (shown?.id ?? null));
    await tick();
    await tick();
    const all = floatStops();
    focusFloat(side.peekInbox ? all[0] : 'new');
  }

  function onkeydown(event: KeyboardEvent): void {
    if (!moving(event) || !(event.target instanceof Element)) return;
    const el = event.target.closest<HTMLElement>('[data-side-row], [data-side-failed]');
    const id = el?.dataset.sideRow ?? (el ? AGAIN : undefined);
    const all = stops();
    const at = id === undefined ? -1 : all.indexOf(id);
    if (!el || at < 0) return;
    if (event.key === 'ArrowDown') focusStop(all[at + 1]);
    else if (event.key === 'ArrowUp') focusStop(all[at - 1]);
    else if (event.key === 'Home') focusStop(all[0]);
    else if (event.key === 'End') focusStop(all.at(-1));
    else if (event.key === 'ArrowRight' && !layout.sideBar && (id === 'project' || id === 'inbox'))
      void floatInto(el);
    else return;
    event.preventDefault();
  }

  /** The rows of the list over the window: its switcher, New chat and the project's; or the Inbox's. */
  function floatStops(): string[] {
    const rows = peekList?.stops() ?? [];
    return side.peekInbox ? rows : ['project', 'new', ...rows];
  }

  function focusFloat(id: string | undefined): void {
    if (id === undefined) return;
    if (id === 'project' || id === 'new')
      document.querySelector<HTMLElement>(`[data-side-peek] [data-side-row="${id}"]`)?.focus();
    else void peekList?.focus(id);
  }

  /** As in the column: Up, Down, Home, End; Left goes back to what it hangs from. */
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

<!--
  One element folded and unfolded: the band's button keeps its place and the focus. The button
  comes first in the band, so a window whose system buttons stand at the left only gives the band
  more room there.
-->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions (the keys of its rows) -->
<nav
  bind:this={nav}
  aria-label={t(layout.sideBar ? 'shell.side.label' : 'shell.side.rail')}
  class={cn(
    'relative z-bar flex h-full shrink-0 flex-col border-r border-line surface-side',
    layout.sideBar ? 'w-[260px]' : 'w-[52px] items-center gap-1.5 pb-2.5',
  )}
  {onkeydown}
  data-side-bar={layout.sideBar || undefined}
  data-side-rail={!layout.sideBar || undefined}
  data-measure={layout.sideBar ? 'side-bar' : 'side-rail'}
>
  <div
    class={cn('flex h-11 w-full shrink-0 items-center gap-[9px] pl-[11px]', !layout.sideBar && '-mb-1')}
    data-tauri-drag-region="deep"
    data-measure={layout.sideBar ? 'title-left' : undefined}
  >
    <IconButton
      label={t('shell.window.side')}
      keys={keymap.caps('leftSide')}
      icon={SideBarIcon}
      active={layout.sideBar}
      tip={layout.sideBar ? 'bottom' : 'right'}
      onclick={toggleSideBar}
      data-measure="title-toggle"
      data-side-toggle
      data-side-row="toggle"
    />
    {#if layout.sideBar}
      <span
        class={cn('flex items-center gap-[9px] transition-opacity', !win.focused && 'opacity-50')}
        data-brand
      >
        <BrandMark />
        <span class="brand font-semibold">{t('app.brand')}</span>
      </span>
    {/if}
  </div>

  {#if layout.sideBar}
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
      <div class="shrink-0 px-2 pb-1.5">
        <NavRow
          icon={Plus}
          label={t('shell.side.addProject')}
          onclick={() => void addProject()}
          data-side-row="add"
        />
      </div>
    {:else if shown}
      <ProjectSwitch
        project={shown}
        id="side-project"
        others={othersOf(shown.id)}
        onpick={(id) => side.show(id)}
        back={side.inbox ? () => (side.inbox = false) : undefined}
        class="mx-2 mt-0.5 mb-1.5"
      />
    {/if}

    <div class="flex shrink-0 flex-col gap-0.5 px-2">
      {#if shown}
        <NavRow
          icon={SquarePen}
          label={t('shell.tab.new')}
          keys={keymap.caps('newChat').join(' ') || undefined}
          selected={ready() && layout.active.kind === 'new' && layout.active.projectId === shown.id}
          onclick={() => newChat(shown.id)}
          data-side-row="new"
          data-measure="side-row"
        />
      {/if}
      <NavRow
        icon={Search}
        label={t('shell.key.search')}
        keys={keymap.caps('search').join(' ') || undefined}
        onclick={() => ui.openSearch()}
        data-side-row="search"
      />
      <NavRow
        icon={Inbox}
        label={t('shell.side.inbox')}
        aria-label={inboxName}
        count={waiting.length}
        selected={columnInbox || inboxTab}
        onclick={() => inbox(null)}
        data-side-row="inbox"
      />
    </div>

    {#if side.inbox}
      <InboxHead
        id="side-inbox"
        chats={inboxListed ? inboxSum.chats : null}
        projects={inboxSum.projects}
        quiet
      />
    {/if}
    <!-- The list, apart from the rows over it (by the words of its first group, else a gap), and the
         notices at its foot: they take at most 60 % of it and scroll, the list keeps the rest. -->
    <div
      class={cn(
        'flex min-h-0 flex-1 flex-col gap-0.5 px-2',
        !side.inbox && rows[0]?.kind !== 'label' && 'mt-1.5',
      )}
      data-measure="side-middle"
    >
      {#if side.inbox}
        {#if inboxListed}<SideList bind:this={list} rows={inboxed} label="side-inbox" />{/if}
      {:else if listed && shown}
        <SideList bind:this={list} {rows} label="side-project" />
      {/if}
      <Notices place="side" />
    </div>
    <div class="shrink-0 px-2 pt-1 pb-2">
      <NavRow
        icon={Sliders}
        label={t('shell.side.settings')}
        onclick={() => ui.openSettings()}
        data-side-row="settings"
      />
    </div>
  {:else}
    {#if shown}
      <RailTile
        project={shown}
        mark={marks.get(shown.id) ?? null}
        selected={!side.peekInbox}
        chats={counts.get(shown.id)?.length ?? 0}
        waiting={waitingBy.get(shown.id) ?? 0}
        onpick={(at) => float(shown.id, at)}
      />
      <IconButton
        label={t('shell.tab.new')}
        keys={keymap.caps('newChat')}
        icon={SquarePen}
        tip="right"
        onclick={() => newChat(shown.id)}
        data-side-row="new"
      />
    {/if}
    <IconButton
      label={t('shell.key.search')}
      keys={keymap.caps('search')}
      icon={Search}
      tip="right"
      onclick={() => ui.openSearch()}
      data-side-row="search"
    />
    <span class="relative grid">
      <IconButton
        bind:ref={inboxButton}
        label={inboxName}
        icon={Inbox}
        active={side.peekInbox || inboxTab}
        tip="right"
        onclick={() => inbox(inboxButton)}
        data-side-row="inbox"
      />
      <CountBadge
        value={waiting.length}
        label={String(waiting.length)}
        class="pointer-events-none absolute -top-1.5 -right-2"
      />
    </span>
    <div class="flex-1" data-tauri-drag-region></div>
    <IconButton
      label={t('shell.side.settings')}
      icon={Sliders}
      tip="right"
      onclick={() => ui.openSettings()}
      data-side-row="settings"
    />
  {/if}
</nav>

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
        <!-- The rail's toggle beside it unfolds the side bar on this project. -->
        <ProjectSwitch
          project={peeked}
          id="side-peek-project"
          others={othersOf(peeked.id)}
          onpick={pickFloating}
          class="mb-1"
        />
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
