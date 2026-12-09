<script lang="ts">
  // The project the side bar lists, as the switcher to another one, in its own row under the side
  // bar's band: its square, its name, under it the branch of its folder's checkout where the folder
  // is one repository, else the folder it stands in (its whole path in the tooltip; the line stays
  // blank until its repositories are first read, so it never shows the folder first and the branch
  // a moment later), how many chats of the other projects need the user, and the sign that it opens
  // a list. A press, Enter or Space opens the list of projects under it (SwitchList). The right
  // click, Shift+F10 and the menu key open the project's menu. The checkout is the Changes panel's:
  // watched while it shows, read as that panel reads it.
  //
  // The name is renamed in place: a double click on it, F2 or Rename of the project's menu make the
  // name itself take the caret, all of it selected (InlineInput), and the switcher is no button while it
  // does. Enter or leaving it saves, Esc keeps the old one; what is wrong with the new one, or why it
  // was not saved, stands in the place of the line under it, and the field stays. After Enter or Esc
  // the switcher has the keys again. Another project coming in its place ends the edit unsaved.
  import { tick, untrack } from 'svelte';
  import {
    ContextMenu,
    CountBadge,
    CutText,
    InlineInput,
    inlinePlace,
    Popover,
    Pressable,
    ProjectMark,
    Tip,
  } from '$lib/components/ui';
  import { Branch, ChevronsUpDown } from '$lib/components/ui/icons';
  import { git } from '$lib/git';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { ProjectId, ProjectItem } from '$lib/ipc/client';
  import { plainTitle } from '$lib/layout/title';
  import { oneRepository, whereItLies } from '$lib/projects/folder';
  import { MAX_PROJECT_NAME, projectNameProblem } from '$lib/projects/name';
  import { POP_WIDTH } from '$lib/sizes';
  import { app, projectMeta, projects } from '$lib/stores';
  import { cn } from '$lib/utils';
  import ProjectItems from './ProjectItems.svelte';
  import { side } from './sideState.svelte';
  import SwitchList from './SwitchList.svelte';

  let {
    project,
    id,
    others,
    onpick,
    class: className,
  }: {
    project: ProjectItem;
    /** The id of its name, which names the list of its chats. */
    id: string;
    /** How many chats of the other projects need the user. */
    others: number;
    /** A project was picked in its list, the one it shows too. */
    onpick: (id: ProjectId) => void;
    class?: string;
  } = $props();
  const t = i18n.t;

  let open = $state(false);
  let look = $derived(projectMeta.look(project));
  let name = $derived(plainTitle(project.name));

  $effect(() => {
    if (!project.missing) return git.attach(project.id);
  });
  let view = $derived(project.missing ? null : git.view(project.id, 'panel'));
  let repo = $derived(project.missing ? null : git.shown(project.id, 'panel'));
  $effect(() => repo?.look('panel'));
  let known = $derived(project.missing ? null : git.project(project.id));
  /** Its repositories were read, or could not be: what stands under the name is known. */
  let listed = $derived(known === null || known.folder !== null || known.error !== null);
  /** A folder that holds several repositories, or none at its root, has no one branch. */
  let single = $derived(known !== null && oneRepository(known.repos));
  /** As the repository says once it is read, else its HEAD file as the list has it. */
  let branch = $derived(single ? (repo?.head?.label ?? view?.head ?? view?.brief?.head.label ?? null) : null);
  let folder = $derived(whereItLies(project.path, app.info?.home));

  type Handler<E extends Event> = ((event: E) => void) | undefined;

  const plain = (e: KeyboardEvent) => !(e.ctrlKey || e.altKey || e.metaKey || e.shiftKey);

  function onclick(event: MouseEvent, opens: Handler<MouseEvent>): void {
    // The second press of a double click leaves the list as the first one made it: the double
    // click renames.
    if (event.detail > 1) return;
    opens?.(event);
  }

  /** A double click on the name renames it. */
  function ondblclick(event: MouseEvent): void {
    if (event.target instanceof Element && event.target.closest('[data-project-name]')) rename();
  }

  function onkeydown(event: KeyboardEvent, opens: Handler<KeyboardEvent>): void {
    if (event.key === 'F2' && plain(event)) {
      event.preventDefault();
      rename();
    } else opens?.(event);
  }

  // ---- Renaming ----

  let box = $state<HTMLElement | null>(null);
  /** The project whose name is renamed; null: none is. */
  let renaming = $state<ProjectId | null>(null);
  let draft = $state('');
  let problem = $state<string | null>(null);
  let saving = $state(false);

  /** The count's words: chats of the other projects that need the user. */
  let othersLabel = $derived(
    others === 1 ? t('shell.side.othersOne') : t('shell.side.others', { count: others }),
  );
  /** Its name says what it shows, its two lines and its count: voice control finds it by them. */
  let spoken = $derived(
    [name, problem ?? branch ?? (listed ? folder : null), others > 0 ? othersLabel : null]
      .filter((part) => !!part)
      .join(', '),
  );

  function rename(): void {
    if (renaming !== null) return;
    open = false;
    draft = project.name;
    problem = null;
    renaming = project.id;
  }

  // Asked for from the project's menu: the switcher takes it once it shows the project.
  $effect(() => {
    if (side.renamingProject === project.id)
      untrack(() => {
        side.renamingProject = null;
        rename();
      });
  });

  // Another project in its place: the edit of the one that went ends, nothing saved.
  $effect(() => {
    const shown = project.id;
    untrack(() => {
      if (renaming !== null && renaming !== shown) close(false);
    });
  });

  /** The field closes; after Enter or Esc the switcher has the keys again. */
  function close(giveBack: boolean): void {
    renaming = null;
    problem = null;
    if (giveBack)
      void tick().then(() => box?.querySelector<HTMLElement>('[data-side-row="project"]')?.focus());
  }

  async function save(giveBack: boolean): Promise<void> {
    if (renaming === null || saving) return;
    const of = renaming;
    const next = draft.trim();
    if (next === project.name) {
      close(giveBack);
      return;
    }
    problem = projectNameProblem(next, t);
    if (problem !== null) return;
    saving = true;
    const refused = await projects.rename(of, next, true);
    saving = false;
    if (renaming !== of) return;
    problem = refused === null ? null : t('settings.state.notSaved', { reason: refused });
    if (problem === null) close(giveBack);
  }

  function fieldKeys(event: KeyboardEvent): void {
    // The field's keys: the column around it does not move on them.
    event.stopPropagation();
    if (event.key === 'Enter') {
      event.preventDefault();
      void save(true);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      close(true);
    }
  }
</script>

<!-- The square and the two lines beside it, the name over the branch (or the folder), as the switcher
     draws them and while it is renamed: 40 px, the square where the icons of the rows under it
     stand. The count and the sign that it opens a list stand at its end; the name and the branch are
     cut where they must, each whole in its tooltip. -->
<!-- 6 from the row's side as from its top and foot: as far in as the row's corner (the pane's 14 less
     the 8 the row stands in) reaches, so the mark keeps its own radius. -->
{#snippet mark()}
  <ProjectMark glyph={look.glyph} letters={look.letters} color={look.color} emoji={look.emoji} size={28} />
{/snippet}
{#snippet under()}
  {#if problem !== null}
    <span id="{id}-problem" class="grid min-w-0" role="alert">
      <CutText text={problem} tip class="text-caption text-error" />
    </span>
  {:else if branch}
    <span class="flex min-w-0 items-center gap-[5px] text-caption text-muted" data-project-branch>
      <Branch size={12} class="shrink-0" />
      <CutText text={branch} tip />
    </span>
  {:else if listed}
    <CutText text={folder} at="start" class="text-caption text-muted" data-project-folder />
  {:else}
    <!-- Not read yet: a line as high, so the name does not move. -->
    <span class="block h-[1lh] text-caption" aria-hidden="true" data-project-unread></span>
  {/if}
{/snippet}
{#snippet end()}
  <!-- Trailing items stand 8 apart, closer than the mark's 10 to the lines. -->
  <span class="flex shrink-0 items-center gap-trail">
    <CountBadge value={others} label={othersLabel} data-switch-others />
    <span class="flex shrink-0 text-muted" data-switch-sign>
      <ChevronsUpDown size={16} />
    </span>
  </span>
{/snippet}

<div bind:this={box} class={cn('flex min-w-0 shrink-0', className)}>
  <ContextMenu.Root>
    <ContextMenu.Trigger disabled={renaming !== null}>
      {#snippet child({ props: menu })}
        <div {...menu} class="flex min-w-0 flex-1">
          <Popover.Root bind:open>
            <!-- The side bar's arrows go past it, from row to row: Enter and Space open its list. -->
            <Popover.Trigger disabled={renaming !== null} arrows={false}>
              {#snippet child({ props })}
                {#if renaming !== null}
                  <!-- The switcher's own room and lines: nothing moves. The name's line is the
                       field's place. -->
                  <div
                    class="flex h-10 w-full min-w-0 items-center gap-icon rounded-nested pe-row-end ps-1.5"
                    data-project-head={project.id}
                    data-project-renaming
                    data-measure="side-switch"
                  >
                    {@render mark()}
                    <span class="grid min-w-0 flex-1">
                      <span
                        {id}
                        class="switch-name flex min-w-0 text-base font-semibold"
                        {@attach inlinePlace}
                      >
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
                      </span>
                      {@render under()}
                    </span>
                    {@render end()}
                  </div>
                {:else}
                  <!-- The whole path of the folder. -->
                  <Tip text={project.path} side="right">
                    {#snippet children({ props: tipped })}
                      <Pressable
                        {...tipped}
                        {...props}
                        aria-label={spoken}
                        class="flex h-10 w-full min-w-0 items-center gap-icon rounded-nested pe-row-end ps-1.5 text-left over:bg-hover row-press row-latched"
                        onclick={(event) => onclick(event, props.onclick as Handler<MouseEvent>)}
                        onkeydown={(event) => onkeydown(event, props.onkeydown as Handler<KeyboardEvent>)}
                        {ondblclick}
                        data-side-row="project"
                        data-project-head={project.id}
                        data-measure="side-switch"
                      >
                        {@render mark()}
                        <span class="grid min-w-0 flex-1">
                          <span
                            {id}
                            class={cn(
                              'switch-name grid min-w-0 text-base font-semibold',
                              project.missing && 'text-muted',
                            )}
                            data-project-name
                          >
                            <CutText text={name} tip />
                          </span>
                          {@render under()}
                        </span>
                        {@render end()}
                      </Pressable>
                    {/snippet}
                  </Tip>
                {/if}
              {/snippet}
            </Popover.Trigger>
            <Popover.Content width={POP_WIDTH.md} label={t('shell.side.projects')} data-project-switch>
              <SwitchList shown={project.id} {onpick} close={() => (open = false)} />
            </Popover.Content>
          </Popover.Root>
        </div>
      {/snippet}
    </ContextMenu.Trigger>
    <ContextMenu.Content label={t('shell.side.projectMenu', { name })}>
      <ProjectItems {project} />
    </ContextMenu.Content>
  </ContextMenu.Root>
</div>

<style>
  .switch-name {
    letter-spacing: var(--ls-title);
    line-height: var(--lh-title);
  }
</style>
