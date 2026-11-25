<script lang="ts">
  // The side bar (shell.md 2.5): New chat, Search and Inbox, the projects with their chats, and
  // Settings. The arrows move along all its rows; the list is one tab stop.
  import { ErrorState, IconButton, LoadingState, NavRow } from '$lib/components/ui';
  import { Inbox, Plus, Search, Sliders } from '$lib/components/ui/icons';
  import { chatMark } from '$lib/attention/marks';
  import { i18n } from '$lib/i18n/index.svelte';
  import { app, keymap, layout, projects, sessions, ui, waitingChats } from '$lib/stores';
  import { addProject } from './actions';
  import ProjectGroup from './ProjectGroup.svelte';
  import { chatRow, projectRow, sideGroups, sideRows } from './side';
  import { loadApp } from './start';

  const t = i18n.t;

  let root: HTMLElement | undefined = $state();
  let waiting = $derived(waitingChats().length);
  let groups = $derived(
    sideGroups({
      projects: app.projects,
      chats: app.sessions,
      openId: layout.chatId,
      expanded: ui.expanded,
      allShown: ui.allShown,
      mark: (chat) => chatMark(chat, sessions.get(chat.session.id), ui.unseen.has(chat.session.id)),
    }),
  );
  let rows = $derived(sideRows(groups));
  /** The row of the list the keyboard was on last. */
  let last = $state<string | null>(null);
  let stop = $derived.by(() => {
    const open = layout.chatOnScreen === null ? null : chatRow(layout.chatOnScreen);
    const at = [last, open].find((row) => row !== null && rows.includes(row));
    return at ?? rows[0] ?? '';
  });
  let inboxName = $derived(
    waiting === 0
      ? t('shell.side.inbox')
      : waiting === 1
        ? t('shell.side.inboxOne')
        : t('shell.side.inboxCount', { count: waiting }),
  );

  // ---- Keys ----

  const rowOf = (target: EventTarget | null): HTMLElement | null =>
    target instanceof Element ? target.closest<HTMLElement>('[data-side-row]') : null;

  function onfocusin(event: FocusEvent): void {
    const row = rowOf(event.target)?.dataset.sideRow;
    if (row !== undefined && rows.includes(row)) last = row;
  }

  function onkeydown(event: KeyboardEvent): void {
    const row = rowOf(event.target);
    if (!row || !root || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
    const all = [...root.querySelectorAll<HTMLElement>('[data-side-row]')];
    const at = all.indexOf(row);
    const name = row.dataset.sideRow ?? '';
    const group = groups.find(
      ({ project, shown }) =>
        name === projectRow(project.id) ||
        name.endsWith(`:${project.id}`) ||
        shown.some((chat) => name === chatRow(chat.session.id)),
    );
    const onProject = group !== undefined && name === projectRow(group.project.id);
    if (event.key === 'ArrowDown') all[at + 1]?.focus();
    else if (event.key === 'ArrowUp') all[at - 1]?.focus();
    else if (event.key === 'Home') all[0]?.focus();
    else if (event.key === 'End') all.at(-1)?.focus();
    else if (event.key === 'ArrowRight' && onProject) {
      if (!group.expanded) ui.toggleExpanded(group.project.id);
    } else if (event.key === 'ArrowLeft' && group) {
      if (!onProject) all.find((el) => el.dataset.sideRow === projectRow(group.project.id))?.focus();
      else if (group.expanded) ui.toggleExpanded(group.project.id);
    } else return;
    event.preventDefault();
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions (the keys of its rows) -->
<aside
  bind:this={root}
  aria-label={t('shell.side.label')}
  class="flex w-[272px] shrink-0 flex-col gap-px border-r border-line surface-side px-2 pt-1 pb-2"
  data-measure="side-bar"
  {onfocusin}
  {onkeydown}
>
  <NavRow
    icon={Plus}
    label={t('shell.tab.new')}
    selected={layout.active.kind === 'new'}
    onclick={() => ui.newChat()}
    data-side-row="new"
    data-measure="side-row"
  />
  <NavRow
    icon={Search}
    label={t('shell.key.search')}
    keys={keymap.caps('search').join(' ') || undefined}
    onclick={() => ui.openSearch()}
    data-side-row="search"
    data-measure="side-row"
  />
  <NavRow
    icon={Inbox}
    label={t('shell.side.inbox')}
    aria-label={inboxName}
    count={waiting}
    selected={layout.active.kind === 'inbox'}
    onclick={() => ui.openInbox()}
    data-side-row="inbox"
    data-measure="side-row"
  />

  <div class="flex shrink-0 items-center pt-3.5 pr-1 pb-1 pl-2.5" data-measure="side-projects">
    <h2 id="side-projects" class="min-w-0 flex-1 truncate font-semibold">{t('shell.side.projects')}</h2>
    <IconButton
      label={t('shell.side.addProject')}
      icon={Plus}
      iconSize={15}
      busy={projects.busy}
      onclick={() => void addProject()}
    />
  </div>

  <div
    role="group"
    aria-labelledby="side-projects"
    class="flex min-h-0 flex-1 flex-col gap-px overflow-y-auto"
    data-side-list
  >
    {#if !app.loaded}
      <div class="flex h-[30px] shrink-0 items-center px-2.5"><LoadingState scale="row" /></div>
    {:else if app.failed}
      <div class="shrink-0 px-2.5 py-1">
        <ErrorState
          scale="row"
          class="flex-wrap"
          text={t('shell.side.failed')}
          actions={[{ label: t('ui.tryAgain'), busy: app.loading, onclick: () => void loadApp() }]}
        />
      </div>
    {:else if app.projects.length === 0}
      <NavRow
        icon={Plus}
        label={t('shell.side.addProject')}
        onclick={() => void addProject()}
        data-side-row="add"
      />
    {:else}
      {#each groups as group (group.project.id)}
        <ProjectGroup {group} {stop} />
      {/each}
    {/if}
  </div>

  <div class="shrink-0 border-t border-line pt-2">
    <NavRow
      icon={Sliders}
      label={t('shell.side.settings')}
      selected={ui.settings.open}
      onclick={() => ui.openSettings()}
      data-side-row="settings"
      data-measure="side-row"
    />
  </div>
</aside>
