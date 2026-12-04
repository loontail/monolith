<script lang="ts">
  // The list of the project switcher: a field that finds a project by its name, the pinned projects in
  // their order, then every other one, the most recently used first ("Recent" only where "Pinned"
  // stands above); each project once. A row has the project's square, its name, how many of its chats
  // need the user (in words), one place for a mark (a check on the project the side bar shows, which
  // goes to the one picked at once, else the strongest mark of its chats while none needs the user)
  // and, while nothing is typed, the digit that picks it: 1 to 9 for the first nine rows (Ctrl with
  // a digit stays the tabs'). The right click opens the project's menu, which pins it; Alt with Up or
  // Down moves the pinned project the keys are on among the pinned ones. At the foot the three ways
  // to add one: Open a folder… (the system's folder picker, then the new project's card), New
  // folder… and Clone a repository… (their dialogs). Picking a project shows its chats, never changes
  // the tabs.
  import { chatMark } from '$lib/attention/marks';
  import { matchRanges } from '$lib/chat/composer';
  import { ContextMenu, PickControl, PickList, ProjectMark, StateMark } from '$lib/components/ui';
  import { Check, FolderOpen, FolderPlus, GitFork } from '$lib/components/ui/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { ProjectId, ProjectItem } from '$lib/ipc/client';
  import { plainTitle } from '$lib/layout/title';
  import { app, projectMeta, projects, sessions, ui, waitingChats } from '$lib/stores';
  import { addProject } from './actions';
  import ProjectItems from './ProjectItems.svelte';
  import { projectMarks, switchProjects, waitingByProject } from './side';

  let {
    shown,
    onpick,
    close,
  }: {
    /** The project the side bar shows: checked, and lit when the list opens. */
    shown: ProjectId;
    onpick: (id: ProjectId) => void;
    /** Closes the popover the list stands in. */
    close: () => void;
  } = $props();
  const t = i18n.t;

  const control = new PickControl();
  let query = $state('');
  let typed = $derived(query.trim());
  let pinnedIds = $derived(projectMeta.pinned(app.projects).map((p) => p.id));
  let listed = $derived(
    switchProjects({ projects: app.projects, pinned: pinnedIds, chats: app.sessions, query: typed }),
  );
  /** The rows in their order: what a digit picks. */
  let order = $derived([...listed.pinned, ...listed.recent]);
  let marks = $derived(
    projectMarks(app.sessions, (chat) =>
      chatMark(chat, sessions.get(chat.session.id), ui.unseen.has(chat.session.id)),
    ),
  );
  let waiting = $derived(waitingByProject(waitingChats()));
  /** The project picked here: its row has the check at once, while the list goes. */
  let chosen = $state<ProjectId | null>(null);
  let current = $derived(chosen ?? shown);

  function pick(id: ProjectId): void {
    chosen = id;
    close();
    onpick(id);
  }

  async function add(): Promise<void> {
    close();
    const added = await addProject();
    if (added) onpick(added.id);
  }

  /** New folder… or Clone a repository…: its dialog, starting beside the project shown. */
  function make(kind: 'folder' | 'clone'): void {
    close();
    projects.making = { kind, near: shown };
  }

  const plain = (e: KeyboardEvent) => !(e.ctrlKey || e.altKey || e.metaKey || e.shiftKey);

  /** A digit picks its row while nothing is typed; Alt with Up or Down moves a pinned project. */
  function onkeydown(e: KeyboardEvent): void {
    if (e.isComposing) return;
    if (plain(e) && typed === '' && /^[1-9]$/u.test(e.key)) {
      const project = order[Number(e.key) - 1];
      if (!project) return;
      e.preventDefault();
      pick(project.id);
      return;
    }
    const alt = e.altKey && !(e.ctrlKey || e.metaKey || e.shiftKey);
    if (alt && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault();
      void move(e.key === 'ArrowUp' ? -1 : 1);
    }
  }

  async function move(by: number): Promise<void> {
    const id = control.active;
    const from = id === null ? -1 : pinnedIds.indexOf(id);
    const to = from + by;
    if (id === null || from < 0 || to < 0 || to >= pinnedIds.length) return;
    // The keys stay on it in its new place.
    control.point(id);
    await projectMeta.movePin(app.projects, id, to);
  }

  // ---- The menu of the right click: one for the list, of the row it was on ----

  let menuOpen = $state(false);
  let menuFor = $state.raw<ProjectItem | null>(null);

  function oncontextmenu(event: MouseEvent): void {
    const el = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-pick-row]') : null;
    const project = app.projects.find((p) => p.id === el?.dataset.value);
    if (project) {
      menuFor = project;
      return;
    }
    // The rows that add a project and the words between the rows have none.
    event.preventDefault();
    event.stopPropagation();
  }
</script>

{#snippet row(project: ProjectItem, at: number)}
  {@const look = projectMeta.look(project)}
  {@const waits = waiting.get(project.id) ?? 0}
  {@const mark = marks.get(project.id) ?? null}
  <PickList.Item
    value={project.id}
    label={plainTitle(project.name)}
    match={matchRanges(project.name, typed)}
    muted={project.missing}
    onselect={() => pick(project.id)}
  >
    {#snippet leading()}
      <ProjectMark
        glyph={look.glyph}
        letters={look.letters}
        color={look.color}
        emoji={look.emoji}
        size={20}
      />
    {/snippet}
    {#snippet right()}
      {#if waits > 0}
        <span class="text-attention" data-switch-waiting>
          {waits === 1 ? t('shell.side.needsOne') : t('shell.side.needs', { count: waits })}
        </span>
      {/if}
      <!-- One place for the row's mark, one gap before the digit: the check, else its chats'. -->
      <span class="grid size-4 shrink-0 place-items-center" data-switch-mark>
        {#if project.id === current}
          <Check size={16} class="text-fg" aria-hidden="true" data-switch-current />
        {:else if waits === 0 && mark}
          <StateMark state={mark} />
        {/if}
      </span>
      <!-- The digit's place is every row's, so what stands before it lines up. -->
      {#if typed === '' && at < 9}
        <span class="w-2 text-center tabular-nums" aria-hidden="true" data-switch-key>{at + 1}</span>
      {:else if typed === ''}
        <span class="w-2" aria-hidden="true"></span>
      {/if}
    {/snippet}
  </PickList.Item>
{/snippet}

<PickList.Root label={t('shell.side.projects')} bind:value={query} {control} current={shown} {onkeydown}>
  <PickList.Field placeholder={t('shell.side.findProject')} class="mx-0.5 mb-1.5 w-auto shrink-0" />
  <ContextMenu.Root bind:open={menuOpen}>
    <ContextMenu.Trigger>
      {#snippet child({ props })}
        <div {...props} class="flex min-h-0 flex-1 flex-col" oncontextmenucapture={oncontextmenu}>
          <PickList.List max={PickList.listPx({ rows: 11, labels: 2, adds: 3 })}>
            {#if listed.pinned.length > 0}
              <PickList.Group label={t('shell.side.pinned')}>
                {#each listed.pinned as project, at (project.id)}{@render row(project, at)}{/each}
              </PickList.Group>
            {/if}
            {#if listed.recent.length > 0 && listed.pinned.length > 0}
              <PickList.Group label={t('shell.side.recent')}>
                {#each listed.recent as project, at (project.id)}
                  {@render row(project, listed.pinned.length + at)}
                {/each}
              </PickList.Group>
            {:else}
              {#each listed.recent as project, at (project.id)}{@render row(project, at)}{/each}
            {/if}
            {#if order.length === 0 && app.projects.length > 0}<PickList.Empty shown />{/if}
            {#snippet adds()}
              <!-- One block that stays in view while the projects scroll above it. -->
              <div data-switch-adds>
                <PickList.Add
                  value="add-project"
                  icon={FolderOpen}
                  lead={20}
                  label={t('shell.side.openFolder')}
                  disabled={projects.busy}
                  onselect={() => void add()}
                />
                <PickList.Add
                  value="new-folder"
                  icon={FolderPlus}
                  lead={20}
                  label={t('shell.side.newFolder')}
                  onselect={() => make('folder')}
                />
                <PickList.Add
                  value="clone"
                  icon={GitFork}
                  lead={20}
                  label={t('shell.side.clone')}
                  onselect={() => make('clone')}
                />
              </div>
            {/snippet}
          </PickList.List>
        </div>
      {/snippet}
    </ContextMenu.Trigger>
    <ContextMenu.Content label={t('shell.side.projectMenu', { name: plainTitle(menuFor?.name ?? '') })}>
      {#if menuFor}
        <ProjectItems project={menuFor} done={close} />
      {/if}
    </ContextMenu.Content>
  </ContextMenu.Root>
</PickList.Root>
