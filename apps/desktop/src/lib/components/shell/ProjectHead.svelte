<script lang="ts">
  // The head of a project's list: its square (a click changes its icon), its name, the branch of its
  // folder's checkout and how many files changed there (its folder until the checkout is read, and
  // in the tooltip), and its menu; over the window the button beside it unfolds the side bar instead.
  // The checkout is the Changes panel's: watched while one head shows it, read as that panel reads it.
  // The name is renamed in place: a double click on it, F2 in the head, Rename of the project's menu
  // or F2 on its tile make the name itself take the caret, at its end. Enter or leaving it saves, Esc
  // keeps the old one; what is wrong with the new one, or why it was not saved, stands in the place of
  // the line under it, and the field stays. After Enter or Esc the focus goes back to what started it.
  import { untrack, type Snippet } from 'svelte';
  import {
    fullText,
    IconButton,
    InlineInput,
    inlinePlace,
    Menu,
    Pressable,
    ProjectMark,
    Tip,
  } from '$lib/components/ui';
  import { Branch, Ellipsis } from '$lib/components/ui/icons';
  import { git } from '$lib/git';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { ProjectItem } from '$lib/ipc/client';
  import { plainTitle } from '$lib/layout/title';
  import { MAX_PROJECT_NAME, projectNameProblem } from '$lib/projects/name';
  import { projectMeta, projects } from '$lib/stores';
  import { cn } from '$lib/utils';
  import ProjectItems from './ProjectItems.svelte';
  import { side } from './sideState.svelte';

  let { project, id, end }: { project: ProjectItem; id: string; end?: Snippet } = $props();
  const t = i18n.t;

  let look = $derived(projectMeta.look(project));
  let name = $derived(plainTitle(project.name));

  $effect(() => {
    if (!project.missing) return git.attach(project.id);
  });
  let view = $derived(project.missing ? null : git.view(project.id, 'panel'));
  let repo = $derived(project.missing ? null : git.shown(project.id, 'panel'));
  $effect(() => repo?.look('panel'));
  let branch = $derived(repo?.head?.label ?? view?.brief?.head.label ?? null);
  let changed = $derived(repo?.detail ? repo.files.length : 0);

  // ---- Renaming ----

  let head = $state<HTMLElement | null>(null);
  let renaming = $state(false);
  let draft = $state('');
  let problem = $state<string | null>(null);
  let saving = $state(false);
  /** What had the focus when renaming began. */
  let back: HTMLElement | null = null;

  function rename(): void {
    if (renaming) return;
    // A menu's row goes with the menu: its button stands for it.
    const active = document.activeElement;
    back =
      active instanceof HTMLElement && active !== document.body && !active.closest('[role="menu"]')
        ? active
        : null;
    draft = project.name;
    problem = null;
    renaming = true;
  }

  // Asked for from the project's menu or its tile: the head of its list takes it once it shows.
  $effect(() => {
    if (side.renamingProject === project.id)
      untrack(() => {
        side.renamingProject = null;
        rename();
      });
  });

  /** The field closes; after Enter or Esc the focus goes back, before the field is gone. */
  function close(giveBack: boolean): void {
    renaming = false;
    const to = back?.isConnected ? back : head?.querySelector<HTMLElement>('[data-project-menu]');
    back = null;
    if (giveBack) to?.focus();
  }

  async function save(giveBack: boolean): Promise<void> {
    if (!renaming || saving) return;
    const next = draft.trim();
    if (next === project.name) {
      close(giveBack);
      return;
    }
    problem = projectNameProblem(next, t);
    if (problem !== null) return;
    saving = true;
    const refused = await projects.rename(project.id, next, true);
    saving = false;
    problem = refused === null ? null : t('settings.state.notSaved', { reason: refused });
    if (problem === null) close(giveBack);
  }

  function fieldKeys(event: KeyboardEvent): void {
    // The field's keys: the list around it does not move on them.
    event.stopPropagation();
    if (event.key === 'Enter') {
      event.preventDefault();
      void save(true);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      close(true);
    }
  }

  /** F2 in the head, outside the field. */
  function onkeydown(event: KeyboardEvent): void {
    if (event.key !== 'F2' || event.ctrlKey || event.altKey || event.shiftKey || event.metaKey) return;
    event.preventDefault();
    rename();
  }
</script>

<!-- svelte-ignore a11y_no_static_element_interactions (F2 renames, as its menu does) -->
<div
  bind:this={head}
  class="mb-1 flex h-12 shrink-0 items-center gap-2.5 pr-1.5 pl-2.5"
  {onkeydown}
  data-project-head={project.id}
  data-measure="side-head"
>
  <Pressable
    aria-label={t('project.look.changeOf', { name })}
    class="grid shrink-0 place-items-center rounded-md"
    onclick={() => (projectMeta.editing = { id: project.id })}
    data-project-icon
  >
    <ProjectMark glyph={look.glyph} letters={look.letters} color={look.color} size={32} />
  </Pressable>
  <div class="grid min-w-0 flex-1">
    {#if renaming}
      <!-- The name's own size and line: nothing below moves. The line is the field's place. -->
      <h2 {id} class="flex min-w-0 text-base font-semibold" {@attach inlinePlace}>
        <InlineInput
          bind:value={draft}
          maxlength={MAX_PROJECT_NAME + 20}
          disabled={saving}
          invalid={problem !== null}
          aria-label={t('project.renameLabel')}
          aria-describedby={problem === null ? undefined : `${id}-problem`}
          onkeydown={fieldKeys}
          oninput={() => (problem = null)}
          onblur={() => void save(false)}
          data-project-name-field
        />
      </h2>
    {:else}
      <h2
        {id}
        class={cn('truncate text-base font-semibold', project.missing && 'text-faint')}
        ondblclick={rename}
        use:fullText
      >
        {name}
      </h2>
    {/if}
    {#if problem !== null}
      <span id="{id}-problem" class="truncate text-caption text-error" role="alert" use:fullText>
        {problem}
      </span>
    {:else if branch}
      <Tip text={project.path} side="bottom">
        {#snippet children({ props })}
          <span
            {...props}
            class="flex min-w-0 items-center gap-[5px] text-caption text-faint"
            data-project-branch
          >
            <Branch size={12} class="shrink-0" />
            <span class="truncate">{branch}</span>
            {#if changed > 0}
              <span aria-hidden="true">·</span>
              <span class="shrink-0">{t('shell.side.changed', { count: changed })}</span>
            {/if}
          </span>
        {/snippet}
      </Tip>
    {:else}
      <span class="truncate text-caption text-faint" use:fullText>{project.path}</span>
    {/if}
  </div>
  {#if end}
    {@render end()}
  {:else}
    <Menu.Root kind="action">
      <Menu.Trigger>
        {#snippet child({ props })}
          <IconButton
            {...props}
            icon={Ellipsis}
            label={t('shell.side.projectMenu', { name })}
            data-project-menu
          />
        {/snippet}
      </Menu.Trigger>
      <Menu.Content align="end" width={220} label={t('shell.side.projectMenu', { name })}>
        <ProjectItems {project} />
      </Menu.Content>
    </Menu.Root>
  {/if}
</div>
