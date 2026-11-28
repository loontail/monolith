<script lang="ts">
  // The side bar, one column of the window's full height: a band with the button that folds it and
  // the brand; the switcher of the project whose chats it lists (how many chats of the other
  // projects need the user stands on it); New chat, Search and Inbox; the project's chats, or the
  // Inbox's of every project while Inbox is on, with the notices at their foot; Settings at the
  // foot. Folded, it is gone: its button stands at the head of the title bar, and New chat, Search,
  // Inbox and Settings are the keys'. Picking a project changes the list, never the tabs; a chat of
  // another project coming in view brings its list. The arrows go down the column.
  import { untrack } from 'svelte';
  import { BrandMark, ErrorState, IconButton, LoadingState, NavRow } from '$lib/components/ui';
  import { Inbox, Plus, Search, SideBar as SideBarIcon, Sliders, SquarePen } from '$lib/components/ui/icons';
  import { chatMark } from '$lib/attention/marks';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { ProjectId } from '$lib/ipc/client';
  import { app, keymap, layout, projectMeta, sessions, ui, waitingChats, win } from '$lib/stores';
  import { cn } from '$lib/utils';
  import { addProject, newChat, toggleSideBar } from './actions';
  import InboxHead from './InboxHead.svelte';
  import Notices from './Notices.svelte';
  import ProjectSwitch from './ProjectSwitch.svelte';
  import { inboxCount, inboxRows, shownProject, sideRows, waitingByProject } from './side';
  import SideList from './SideList.svelte';
  import { side } from './sideState.svelte';
  import { noCore, readAgain, ready } from './start';

  const t = i18n.t;

  let nav: HTMLElement | undefined = $state();
  let list: SideList | undefined = $state();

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
  const listOf = (project: (typeof app.projects)[number]) =>
    sideRows({
      project,
      chats: app.sessions,
      pinned: projectMeta.pinnedChats(project.id),
      mark,
      archived: side.archived.has(project.id),
    });
  let rows = $derived(shown ? listOf(shown) : []);
  /** The Inbox can list: the lists were read (with or without projects). */
  let inboxListed = $derived(app.loaded && !noCore() && app.lists !== null);
  let inboxed = $derived(inboxListed && side.inbox ? inboxRows({ chats: app.sessions, waiting, mark }) : []);
  let inboxSum = $derived(inboxCount(inboxed));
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

  /** Inbox: the column lists it, or the project's chats again. */
  function inbox(): void {
    side.inbox = !side.inbox;
  }

  // ---- Keys ----

  /** The button that reads the lists again after they could not be read. */
  const AGAIN = 'again';

  /** The rows the arrows go along, as they are drawn, from the band's button to Settings. */
  function stops(): string[] {
    const out = ['toggle'];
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
    else return;
    event.preventDefault();
  }
</script>

<!--
  The band's button comes first, so a window whose system buttons stand at the left only gives the
  band more room there. Folded, the title bar shows the same button at its head.
-->
{#if layout.sideBar}
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions (the keys of its rows) -->
  <nav
    bind:this={nav}
    aria-label={t('shell.side.label')}
    class="relative z-bar flex h-full w-[260px] shrink-0 flex-col border-r border-line surface-side"
    {onkeydown}
    data-side-bar
    data-measure="side-bar"
  >
    <div
      class="flex h-11 w-full shrink-0 items-center gap-[9px] pl-[11px]"
      data-tauri-drag-region="deep"
      data-measure="title-left"
    >
      <IconButton
        label={t('shell.window.side')}
        keys={keymap.caps('leftSide')}
        icon={SideBarIcon}
        iconSize={16}
        active
        tip="bottom"
        onclick={toggleSideBar}
        data-measure="title-toggle"
        data-side-toggle
        data-side-row="toggle"
      />
      <span
        class={cn('flex items-center gap-[9px] transition-opacity', !win.focused && 'opacity-50')}
        data-brand
      >
        <BrandMark />
        <span class="brand font-semibold">{t('app.brand')}</span>
      </span>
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
        selected={side.inbox || inboxTab}
        onclick={inbox}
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
  </nav>
{/if}

<style>
  .brand {
    letter-spacing: -0.01em;
  }
</style>
