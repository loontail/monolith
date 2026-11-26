<script lang="ts">
  // The side bar (shell.md 2.5): New chat, Search and Inbox, the projects with their chats, and
  // Settings. The arrows move along all its rows; the list of projects is one tab stop.
  import { ErrorState, IconButton, LoadingState, NavRow } from '$lib/components/ui';
  import { Inbox, Plus, Search, Sliders } from '$lib/components/ui/icons';
  import { chatMark } from '$lib/attention/marks';
  import { i18n } from '$lib/i18n/index.svelte';
  import { app, keymap, layout, projects, sessions, ui, waitingChats } from '$lib/stores';
  import { addProject } from './actions';
  import Notices from './Notices.svelte';
  import { projectRow, sideGroups, sideRows } from './side';
  import SideList from './SideList.svelte';
  import { noCore, readAgain, ready } from './start';

  const t = i18n.t;

  let root: HTMLElement | undefined = $state();
  let list: SideList | undefined = $state();
  let waiting = $derived(waitingChats().length);
  let rows = $derived(
    sideRows(
      sideGroups({
        projects: app.projects,
        chats: app.sessions,
        openId: layout.chatId,
        expanded: ui.expanded,
        allShown: ui.allShown,
        mark: (chat) => chatMark(chat, sessions.get(chat.session.id), ui.unseen.has(chat.session.id)),
      }),
    ),
  );
  let inboxName = $derived(
    waiting === 0
      ? t('shell.side.inbox')
      : waiting === 1
        ? t('shell.side.inboxOne')
        : t('shell.side.inboxCount', { count: waiting }),
  );

  // ---- Keys ----

  const ABOVE = ['new', 'search', 'inbox'];
  const BELOW = ['settings'];
  /** The button that reads the lists again after they could not be read. */
  const AGAIN = 'again';

  /**
   * What stands in the list's place, as it is drawn: nothing while it loads or while the core never
   * answered (the centre says so), Try again, Add project or the rows.
   */
  function middle(): string[] {
    if (!app.loaded || noCore()) return [];
    if (app.lists === null) return [AGAIN];
    if (app.projects.length === 0) return ['add'];
    return rows.filter((row) => row.kind !== 'empty').map((row) => row.id);
  }

  function focus(id: string | undefined): void {
    if (id === undefined) return;
    if (rows.some((row) => row.id === id)) void list?.focus(id);
    else if (id === AGAIN) root?.querySelector<HTMLElement>('[data-side-failed] button')?.focus();
    else root?.querySelector<HTMLElement>(`[data-side-row="${CSS.escape(id)}"]`)?.focus();
  }

  function onkeydown(event: KeyboardEvent): void {
    const el =
      event.target instanceof Element
        ? event.target.closest<HTMLElement>('[data-side-row], [data-side-failed]')
        : null;
    const id = el?.dataset.sideRow ?? (el ? AGAIN : undefined);
    if (!id || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
    const all = [...ABOVE, ...middle(), ...BELOW];
    const at = all.indexOf(id);
    const row = rows.find((other) => other.id === id);
    const project = row?.group.project.id ?? '';
    if (event.key === 'ArrowDown') focus(all[at + 1]);
    else if (event.key === 'ArrowUp') focus(all[at - 1]);
    else if (event.key === 'Home') focus(all[0]);
    else if (event.key === 'End') focus(all.at(-1));
    else if (event.key === 'ArrowRight' && row?.kind === 'project') {
      if (!row.group.expanded) ui.toggleExpanded(project);
    } else if (event.key === 'ArrowLeft' && row) {
      if (row.kind !== 'project') focus(projectRow(project));
      else if (row.group.expanded) ui.toggleExpanded(project);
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
  data-side-bar
  {onkeydown}
>
  <NavRow
    icon={Plus}
    label={t('shell.tab.new')}
    selected={ready() && layout.active.kind === 'new'}
    onclick={() => ui.newChat()}
    class="shrink-0"
    data-side-row="new"
    data-measure="side-row"
  />
  <NavRow
    icon={Search}
    label={t('shell.key.search')}
    keys={keymap.caps('search').join(' ') || undefined}
    onclick={() => ui.openSearch()}
    class="shrink-0"
    data-side-row="search"
    data-measure="side-row"
  />
  <NavRow
    icon={Inbox}
    label={t('shell.side.inbox')}
    aria-label={inboxName}
    count={waiting}
    selected={ready() && layout.active.kind === 'inbox'}
    onclick={() => ui.openInbox()}
    class="shrink-0"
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

  <!-- The list, and the notices at its foot: they take at most 60 % of it and scroll, the list keeps
       the rest. -->
  <div class="flex min-h-0 flex-1 flex-col gap-px" data-measure="side-middle">
    {#if !app.loaded}
      <div class="flex h-[30px] shrink-0 items-center px-2.5"><LoadingState scale="row" /></div>
    {:else if noCore()}
      <!-- The core never answered: the centre says so, with the one Try again. -->
    {:else if app.lists === null}
      <!-- What the core did not say is not "none". -->
      <div class="shrink-0 px-2.5 py-1" data-side-failed>
        <ErrorState
          scale="row"
          class="flex-wrap"
          text={t('shell.side.failed')}
          actions={[{ label: t('ui.tryAgain'), busy: app.loading, onclick: () => void readAgain() }]}
        />
      </div>
    {:else if app.projects.length === 0}
      <NavRow
        icon={Plus}
        label={t('shell.side.addProject')}
        onclick={() => void addProject()}
        class="shrink-0"
        data-side-row="add"
      />
    {:else}
      <SideList bind:this={list} {rows} />
    {/if}
    <Notices place="side" />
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
