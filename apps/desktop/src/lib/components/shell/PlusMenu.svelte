<script lang="ts">
  // The + after the last tab, 30 px in the middle of the tabs' box, as the title row's other buttons: it opens a file, a project's Git
  // or an empty browser tab. Its steps are in `ui.plus`, so Ctrl+P and Ctrl+Shift+G open it where
  // they lead. Git is the project's in view, never another's: its repository at once, or a step with
  // its repositories where it has several; the projects are listed only while none is in view. Every
  // step is as wide (that of a file's, whose field and paths need it), so a step that leads to another
  // changes what the panel holds, never its width, nor where its edge stands near the window's.
  import { Button, CutText, PickList, Popover, Pressable, ProjectMark, Tip } from '@monolith/design-system';
  import { Check, File, Git, Globe, Plus } from '@monolith/design-system/icons';
  import { git } from '$lib/git';
  import type { RepoView } from '$lib/git/api';
  import { openRepoTab } from '$lib/git/tabs';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { ProjectId } from '$lib/ipc/client';
  import type { TabTarget } from '$lib/layout/strip';
  import { app, browser, layout, projectMeta, ui } from '$lib/stores';
  import type { PlusStep } from '$lib/stores/ui.svelte';
  import { editorFocus } from '$lib/workspace/editorFocus.svelte';
  import { openFile } from '$lib/workspace/open';
  import { addProject, worktreeOf } from './actions';
  import FilePicker from './FilePicker.svelte';
  import { readAgain } from './start';

  const t = i18n.t;

  /** Px, of every step. */
  const WIDTH = 330;

  /** The project whose files are looked for: the one asked for, else the one in view. */
  let projectId = $derived.by((): ProjectId | null => {
    const asked = app.project(ui.plus.projectId ?? layout.projectId ?? '');
    return asked?.id ?? (app.projects.length === 1 ? (app.projects[0]?.id ?? null) : null);
  });
  /** The step on screen: without a project to look in, it is asked for first. */
  let step = $derived<PlusStep>(ui.plus.step === 'file' && projectId === null ? 'project' : ui.plus.step);
  let rootPath = $derived(worktreeOf(projectId));
  /** Where the step before is; the project is asked for from File, unless File has none. */
  let before = $derived<PlusStep>(step === 'project' && projectId !== null ? 'file' : 'root');

  function go(to: PlusStep, id: ProjectId | null = ui.plus.projectId): void {
    ui.openPlus(to, id);
  }

  function openGit(id: ProjectId): void {
    ui.closePlus();
    layout.openGit(id);
  }

  /** The project whose Git the menu opens: the one in view; null: the projects are listed. */
  let gitProject = $derived.by((): ProjectId | null => {
    const id = layout.projectId ?? (app.projects.length === 1 ? (app.projects[0]?.id ?? null) : null);
    return id !== null && app.project(id) ? id : null;
  });
  let repos = $derived(gitProject === null ? [] : git.repositories(gitProject));
  /** Its folder was looked through and holds no repository: the tab offers to make one. */
  let none = $derived.by(() => {
    if (gitProject === null) return false;
    const p = git.project(gitProject);
    return p.folder !== null && !p.scanning && p.error === null && repos.length === 0;
  });
  $effect(() => {
    if (ui.plus.open && gitProject !== null) void git.ensure(gitProject);
  });

  function gitRow(): void {
    if (gitProject === null) go('git');
    else if (repos.length > 1) go('git', gitProject);
    else openGit(gitProject);
  }

  /** One of the project's repositories, in a Git tab of its own. */
  function openRepo(view: RepoView): void {
    if (gitProject === null) return;
    ui.closePlus();
    git.showInTab(gitProject, view.id);
    openRepoTab(gitProject, view);
  }

  /** The branch, the tag a detached HEAD is at, or its first digits: as the repository on screen says, else its HEAD file. */
  const label = (view: RepoView): string =>
    git.repo(view.id)?.head?.label ?? view.head ?? view.brief?.head.label ?? '';

  function newPage(): void {
    ui.closePlus();
    browser.newTab();
  }

  /** A kept tab; an HTML file opens as its source, its header opens the page. */
  function open(target: TabTarget, line: number | null, background: boolean): void {
    if (!background) ui.closePlus();
    openFile(target, null, { line, background });
  }

  /** An unsaved new file, with the caret in its one empty line. */
  function newFile(name: string): void {
    ui.closePlus();
    if (projectId !== null) editorFocus.request(layout.openUntitled(projectId, name).id);
  }

  async function add(): Promise<void> {
    const added = await addProject();
    if (!added) return;
    if (step === 'git') openGit(added.id);
    else go('file', added.id);
  }

  /** A row leads to another step. */
  function leads(row: string | undefined): boolean {
    if (step === 'root')
      return row === 'file' || (row === 'git' && (gitProject === null || repos.length > 1));
    return step === 'project';
  }

  /** Right enters the step a row leads to, Left and Backspace go back. */
  function keys(event: KeyboardEvent & { currentTarget: HTMLElement }): void {
    if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
    if (event.key === 'ArrowRight') {
      const row = event.currentTarget.querySelector<HTMLElement>('[data-pick-row][aria-selected="true"]');
      if (leads(row?.dataset.value)) row?.click();
    } else if ((event.key === 'ArrowLeft' || event.key === 'Backspace') && step !== 'root') go(before);
    else return;
    event.preventDefault();
  }
</script>

<!-- The projects while they are read, when they could not be, and none yet: the list has the keys
     in every state, so Left and Backspace go back from each. -->
{#snippet projectRows(onpick: (id: ProjectId) => void)}
  <PickList.Root label={t('shell.plus.project')} onkeydown={keys}>
    <PickList.List>
      {#if !app.loaded}
        <PickList.Loading />
      {:else if app.lists === null}
        <!-- What the core did not say is not "none". -->
        <PickList.Failed text={t('shell.side.failed')} onretry={() => void readAgain()} />
      {:else if app.projects.length === 0}
        <PickList.Empty text={t('shell.plus.noProjects')} />
      {:else}
        {#each app.projects as project (project.id)}
          {@const look = projectMeta.look(project)}
          <PickList.Item value={project.id} label={project.name} onselect={() => onpick(project.id)}>
            {#snippet leading()}
              <ProjectMark
                glyph={look.glyph}
                letters={look.letters}
                color={look.color}
                emoji={look.emoji}
                size={20}
              />
            {/snippet}
          </PickList.Item>
        {/each}
      {/if}
      <!-- None yet: the way to add one, under the words. -->
      {#snippet adds()}
        {#if app.loaded && app.lists !== null && app.projects.length === 0}
          <PickList.Add
            value="add-project"
            lead={20}
            label={t('shell.side.addProject')}
            onselect={() => void add()}
          />
        {/if}
      {/snippet}
    </PickList.List>
  </PickList.Root>
{/snippet}

<Popover.Root bind:open={() => ui.plus.open, (open) => (open ? ui.openPlus() : ui.closePlus())}>
  <Popover.Trigger>
    {#snippet child({ props: trigger })}
      <Tip text={t('shell.plus.open')} off={ui.plus.open}>
        {#snippet children({ props })}
          <!-- The tooltip is the name, so it describes nothing more. Under glass a ghost, as the
               title row's other buttons: a plate under the pointer and while its menu is open. -->
          <Pressable
            {...trigger}
            {...props}
            {...{ 'aria-description': undefined }}
            aria-label={t('shell.plus.open')}
            class="grid size-control shrink-0 place-items-center rounded-md text-muted over:bg-hover over:text-fg aria-expanded:bg-selected aria-expanded:text-fg glass-ghost glass-open"
            data-measure="tab-plus"
          >
            <Plus size={16} />
          </Pressable>
        {/snippet}
      </Tip>
    {/snippet}
  </Popover.Trigger>
  <Popover.Content width={WIDTH} label={t('shell.plus.open')} data-measure="plus-menu" data-plus-step={step}>
    {#if step === 'root'}
      <PickList.Root label={t('shell.plus.open')} onkeydown={keys}>
        <PickList.List max={null}>
          <PickList.Item
            value="file"
            icon={File}
            iconSize={16}
            label={t('shell.plus.file')}
            more
            onselect={() => go('file')}
          />
          <PickList.Item
            value="git"
            icon={Git}
            iconSize={16}
            label={t('shell.key.git')}
            sub={none ? t('shell.plus.noRepository') : undefined}
            more={gitProject === null ? app.projects.length !== 1 : repos.length > 1}
            onselect={gitRow}
          />
          <PickList.Item
            value="browser"
            icon={Globe}
            iconSize={16}
            label={t('shell.key.browser')}
            onselect={newPage}
          />
        </PickList.List>
      </PickList.Root>
    {:else if step === 'git' && gitProject !== null}
      {@const shown = git.view(gitProject, 'tab')}
      <Popover.Head
        title={t('shell.plus.gitOf', { project: app.project(gitProject)?.name ?? '' })}
        onback={() => go(before)}
      />
      <PickList.Root label={t('shell.key.git')} onkeydown={keys}>
        <PickList.List>
          {#each repos as view (view.id)}
            {@const host = git.signIn(view)}
            {@const wrong = view.problem
              ? t('git.panel.unreadable')
              : host
                ? t('git.panel.signIn', { host })
                : null}
            {#snippet problem()}<span class="text-error">{wrong}</span>{/snippet}
            <PickList.Item
              value={view.id}
              label={git.nameOf(gitProject, view)}
              hint={label(view)}
              icon={Git}
              iconSize={16}
              sub={wrong === null ? undefined : problem}
              onselect={() => openRepo(view)}
            >
              {#snippet right()}
                {#if shown?.id === view.id}<Check size={14} class="text-fg" />{/if}
              {/snippet}
            </PickList.Item>
          {/each}
        </PickList.List>
      </PickList.Root>
    {:else if step === 'git'}
      <Popover.Head title={t('shell.key.git')} onback={() => go(before)} />
      {@render projectRows(openGit)}
    {:else if step === 'project'}
      <Popover.Head title={t('shell.plus.project')} onback={() => go(before)} />
      {@render projectRows((id) => go('file', id))}
    {:else if projectId !== null}
      {@const name = app.project(projectId)?.name ?? ''}
      <Popover.Head title={t('shell.plus.file')} onback={() => go(before)}>
        {#snippet right()}
          <!-- As high as Back, 8 from the panel's top and end: 6 round, its 14 less 8. -->
          <Button
            size="strip"
            variant="ghost"
            chevron
            corner="sm"
            class="max-w-pick"
            aria-label={`${t('shell.plus.project')}: ${name}`}
            onclick={() => go('project')}
          >
            <CutText text={name} />
          </Button>
        {/snippet}
      </Popover.Head>
      {#key projectId}
        <FilePicker
          {projectId}
          {rootPath}
          query={ui.plus.query}
          onpick={open}
          onnew={newFile}
          onback={() => go(before)}
        />
      {/key}
    {/if}
  </Popover.Content>
</Popover.Root>
