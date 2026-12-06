<script lang="ts">
  // The side bar, one column of the window's full height on the frame, beside the sheet with no line
  // between them and no ground of its own: a band on the frame with the button that folds it (where
  // the app's own mark was, the brand is gone); under it its own pane (`data-side-pane`, theme.css),
  // from the islands' top edge to 8 px over the window's foot and 8 px in from the frame's edges, as
  // the islands stand, under glass a thinner frost than theirs, under forced colours outlined. In it
  // the switcher of the project whose chats it lists (how many chats of the other projects need the
  // user stands on it); New chat, Search and Inbox (which opens the Inbox's page in the centre); the
  // project's chats, with the notices at their foot; Settings at the foot. Its rows keep the frame's
  // states: the chosen one is a piece of the sheet (the frame's selected tone: the window is
  // `surface-window`), under glass the frame's chosen plate. Folded, it is gone: its button stands at
  // the head of the title bar, and New chat, Search, Inbox and Settings are the keys'. Picking a
  // project brings its tabs as they were left, with the chat it showed last (else its New chat); a
  // chat of another project coming in view brings its list. The arrows go down the column.
  import { untrack } from 'svelte';
  import { ErrorState, IconButton, LoadingState, NavRow } from '$lib/components/ui';
  import { Inbox, Plus, Search, SideBar as SideBarIcon, Sliders, SquarePen } from '$lib/components/ui/icons';
  import { chatMark } from '$lib/attention/marks';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { ProjectId } from '$lib/ipc/client';
  import { app, keymap, layout, projectMeta, sessions, ui, waitingChats, win } from '$lib/stores';
  import { addProject, newChat, toggleSideBar } from './actions';
  import Notices from './Notices.svelte';
  import ProjectSwitch from './ProjectSwitch.svelte';
  import { listedProject } from './projectInView.svelte';
  import { sideRows, waitingByProject } from './side';
  import SideList from './SideList.svelte';
  import { TRAFFIC_LIGHTS_ROOM } from './trafficLights';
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
  let shown = $derived(listed ? listedProject() : null);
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

  /** A project picked in the switcher: its list, and its New chat with its tabs. */
  function pick(id: ProjectId): void {
    side.show(id);
    ui.openProject(id);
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
    class="side relative z-bar flex h-full w-[256px] shrink-0 flex-col"
    {onkeydown}
    data-side-bar
    data-on-frame
    data-measure="side-bar"
  >
    <div
      class={[
        'flex h-11 w-full shrink-0 items-center',
        win.buttonsAtLeft ? TRAFFIC_LIGHTS_ROOM : 'pl-[11px]',
      ]}
      data-tauri-drag-region="deep"
      data-measure="title-left"
    >
      <IconButton
        label={t('shell.window.side')}
        keys={keymap.caps('leftSide')}
        icon={SideBarIcon}
        active
        tip="bottom"
        onclick={toggleSideBar}
        data-measure="title-toggle"
        data-side-toggle
        data-side-row="toggle"
      />
    </div>

    <!-- The pane: its rows 8 px in from its edges, the switcher 8 px under its top, Settings 8 px over
         its foot; each row, the switcher too, its 14 less those 8 (`rounded-nested`), one curve with
         its corners. -->
    <div class="mx-2 mb-2 flex min-h-0 flex-1 flex-col rounded-lg pt-2 corner-lg nested-2" data-side-pane>
      {#if !app.loaded}
        <div class="flex h-10 shrink-0 items-center px-4.5"><LoadingState scale="row" /></div>
      {:else if noCore()}
        <!-- The core never answered: the centre says so, with the one Try again. -->
      {:else if app.lists === null}
        <!-- What the core did not say is not "none". -->
        <div class="shrink-0 px-4.5 py-1" data-side-failed>
          <ErrorState
            scale="row"
            wrap
            text={t('shell.side.failed')}
            actions={[{ label: t('ui.tryAgain'), busy: app.loading, onclick: () => void readAgain() }]}
          />
        </div>
      {:else if app.projects.length === 0}
        <!-- No project: Add project leads the rows under it, where New chat stands with one. -->
      {:else if shown}
        <!-- Its own row at the pane's head, 8 px under the islands' top edge. -->
        <ProjectSwitch
          project={shown}
          id="side-project"
          others={othersOf(shown.id)}
          onpick={pick}
          class="mx-2"
        />
      {/if}

      <!-- 8 px under the switcher (with no project, 8 px under the pane's top: Add project leads them
         where New chat stands). -->
      <div class="mt-2 flex shrink-0 flex-col gap-0.5 px-2 first:mt-0">
        {#if app.loaded && !noCore() && app.lists !== null && app.projects.length === 0}
          <NavRow
            corner="nested"
            icon={Plus}
            label={t('shell.side.addProject')}
            onclick={() => void addProject()}
            data-side-row="add"
          />
        {:else if shown}
          <NavRow
            corner="nested"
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
          corner="nested"
          icon={Search}
          label={t('shell.key.search')}
          keys={keymap.caps('search').join(' ') || undefined}
          onclick={() => ui.openSearch()}
          data-side-row="search"
        />
        <NavRow
          corner="nested"
          icon={Inbox}
          label={t('shell.side.inbox')}
          aria-label={inboxName}
          count={waiting.length}
          selected={inboxTab}
          onclick={() => ui.openInbox()}
          data-side-row="inbox"
        />
      </div>

      <!-- The list, 14 px apart from the rows over it (its first group's name belongs to the rows under
         it), and the notices at its foot: they take at most 60 % of it and scroll, the list keeps
         the rest, cut 8 px over the first card as over Settings without one. -->
      <div
        class="mt-3.5 flex min-h-0 flex-1 flex-col gap-0.5 px-2 has-[[data-notices=side]>*]:gap-2"
        data-measure="side-middle"
      >
        {#if listed && shown}
          <SideList bind:this={list} {rows} label="side-project" />
        {/if}
        <Notices place="side" />
      </div>
      <div class="shrink-0 px-2 pt-1.5 pb-2">
        <NavRow
          corner="nested"
          icon={Sliders}
          label={t('shell.side.settings')}
          onclick={() => ui.openSettings()}
          data-side-row="settings"
        />
      </div>
    </div>
  </nav>
{/if}

<style>
  /* A row under the pointer: the frame's own (`--hover-frame`), a faint veil, never the chosen plate's
     tone. */
  .side {
    --hover: var(--hover-frame);
  }
</style>
