<script lang="ts">
  // The + after the last tab (shell.md 2.4): it opens a file, a project's Git or an empty browser
  // tab. Its steps are in `ui.plus`, so Ctrl+P and Ctrl+Shift+G open it where they lead.
  import { Button, PickList, Popover, Pressable, Tip } from '$lib/components/ui';
  import { File, Folder, Git, Globe, Plus } from '$lib/components/ui/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { ProjectId } from '$lib/ipc/client';
  import type { TabTarget } from '$lib/layout/strip';
  import { app, browser, layout, ui, worktrees } from '$lib/stores';
  import type { PlusStep } from '$lib/stores/ui.svelte';
  import { openAt } from '$lib/workspace/goto';
  import { nameOf, openTarget } from '$lib/workspace/open';
  import { viewerOf } from '$lib/workspace/preview';
  import { rememberFile } from '$lib/workspace/quickOpen';
  import { addProject } from './actions';
  import FilePicker from './FilePicker.svelte';
  import { readAgain } from './start';

  const t = i18n.t;

  const WIDTH: Readonly<Record<PlusStep, number>> = { root: 200, file: 330, project: 330, git: 250 };

  /** The project whose files are looked for: the one asked for, else the one in view. */
  let projectId = $derived.by((): ProjectId | null => {
    const asked = app.project(ui.plus.projectId ?? layout.projectId ?? '');
    return asked?.id ?? (app.projects.length === 1 ? (app.projects[0]?.id ?? null) : null);
  });
  /** The step on screen: without a project to look in, it is asked for first. */
  let step = $derived<PlusStep>(ui.plus.step === 'file' && projectId === null ? 'project' : ui.plus.step);
  /** The folder of the chat's worktree, when the chat runs in one of this project's. */
  let rootPath = $derived.by(() => {
    const chat = layout.chatId ? app.chat(layout.chatId) : undefined;
    if (!chat?.session.worktreeId || chat.session.projectId !== projectId) return null;
    return worktrees.get(chat.session.worktreeId)?.path ?? null;
  });
  /** Where the step before is; the project is asked for from File, unless File has none. */
  let before = $derived<PlusStep>(step === 'project' && projectId !== null ? 'file' : 'root');

  function go(to: PlusStep, id: ProjectId | null = ui.plus.projectId): void {
    ui.openPlus(to, id);
  }

  function openGit(id: ProjectId): void {
    ui.closePlus();
    layout.openGit(id);
  }

  function git(): void {
    const [only] = app.projects;
    if (app.projects.length === 1 && only) openGit(only.id);
    else go('git');
  }

  function newPage(): void {
    ui.closePlus();
    browser.newTab();
  }

  /** Text opens as a kept tab, other kinds in their viewer, an HTML file as a page, offline. */
  function open(target: TabTarget, line: number | null, background: boolean): void {
    if (!background) ui.closePlus();
    if (projectId !== null) rememberFile(projectId, { base: target.base, path: target.path });
    const name = nameOf(target);
    if (line === null && viewerOf(name, null) === 'html') browser.openFile(target, name);
    else if (background) openTarget(target, null, { keep: true, background: true, line });
    else void openAt(target, line, true);
  }

  function newFile(name: string): void {
    ui.closePlus();
    if (projectId !== null) layout.openUntitled(projectId, name);
  }

  async function add(): Promise<void> {
    const added = await addProject();
    if (!added) return;
    if (step === 'git') openGit(added.id);
    else go('file', added.id);
  }

  /** A row leads to another step. */
  function leads(row: string | undefined): boolean {
    if (step === 'root') return row === 'file' || (row === 'git' && app.projects.length !== 1);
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
        <PickList.Add value="add-project" label={t('shell.side.addProject')} onselect={() => void add()} />
      {:else}
        {#each app.projects as project (project.id)}
          <PickList.Item
            value={project.id}
            icon={Folder}
            iconSize={17}
            label={project.name}
            onselect={() => onpick(project.id)}
          />
        {/each}
      {/if}
    </PickList.List>
  </PickList.Root>
{/snippet}

<Popover.Root bind:open={() => ui.plus.open, (open) => (open ? ui.openPlus() : ui.closePlus())}>
  <Popover.Trigger>
    {#snippet child({ props: trigger })}
      <Tip text={t('shell.plus.open')} off={ui.plus.open}>
        {#snippet children({ props })}
          <!-- The tooltip is the name, so it describes nothing more. -->
          <Pressable
            {...trigger}
            {...props}
            {...{ 'aria-description': undefined }}
            aria-label={t('shell.plus.open')}
            class="grid h-[30px] w-[37px] shrink-0 place-items-center rounded-sm text-muted over:text-fg aria-expanded:bg-selected aria-expanded:text-fg"
            data-measure="tab-plus"
          >
            <Plus size={15} />
          </Pressable>
        {/snippet}
      </Tip>
    {/snippet}
  </Popover.Trigger>
  <Popover.Content
    width={WIDTH[step]}
    offset={6}
    label={t('shell.plus.open')}
    data-measure="plus-menu"
    data-plus-step={step}
  >
    {#if step === 'root'}
      <PickList.Root label={t('shell.plus.open')} onkeydown={keys}>
        <PickList.List max={null}>
          <PickList.Item
            value="file"
            icon={File}
            iconSize={17}
            label={t('shell.plus.file')}
            more
            onselect={() => go('file')}
          />
          <PickList.Item
            value="git"
            icon={Git}
            iconSize={17}
            label={t('shell.key.git')}
            more={app.projects.length !== 1}
            onselect={git}
          />
          <PickList.Item
            value="browser"
            icon={Globe}
            iconSize={17}
            label={t('shell.key.browser')}
            onselect={newPage}
          />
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
          <Button
            size="sm"
            variant="ghost"
            chevron
            class="max-w-[200px]"
            aria-label={`${t('shell.plus.project')}: ${name}`}
            onclick={() => go('project')}
          >
            <span class="truncate">{name}</span>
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
