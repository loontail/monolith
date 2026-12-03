<script lang="ts">
  // The project the side bar lists, as the switcher to another one, in the corner of the window's
  // frame where the app's own mark was: its square, its name, the branch of its folder's checkout
  // where the folder is one repository, else the folder it stands in (its whole path in the tooltip;
  // the place stays blank until its repositories are first read, so it never shows the folder first
  // and the branch a moment later), how many chats of the other projects need the user, and the sign
  // that it opens a list. A click, Enter or Space opens the list
  // of projects under it (SwitchList). The right click, Shift+F10 and the menu key open the
  // project's menu. The checkout is the Changes panel's: watched while it shows, read as that panel
  // reads it.
  //
  // The name is renamed in place: a double click on it, F2 or Rename of the project's menu make the
  // name itself take the caret, all of it selected (InlineInput), and the switcher is no button while it
  // does. Enter or leaving it saves, Esc keeps the old one; what is wrong with the new one, or why it
  // was not saved, stands where the branch was, and the field stays. After Enter or Esc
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

<!-- One line of 30 px in the side bar's band, beside its toggle: the square, the name, then the branch
     or the folder, which gives way first (where less than 56 px are left for it, the line wraps it out
     of sight), then the name, cut down to about four letters; the count and the sign that it opens a
     list stay at its end, the sign giving way before the name would go under its four letters (beside
     macOS's traffic lights, with a count). While it is renamed the name's place is the field's, and
     what is wrong with the new name stands where the branch was. -->
{#snippet mark()}
  <ProjectMark glyph={look.glyph} letters={look.letters} color={look.color} emoji={look.emoji} size={20} />
{/snippet}
{#snippet after()}
  {#if problem !== null}
    <span id="{id}-problem" class="where" role="alert">
      <CutText text={problem} tip class="min-w-0 text-label text-error" />
    </span>
  {:else if branch}
    <span class="where gap-[5px] text-label text-faint" data-project-branch>
      <Branch size={12} class="shrink-0" />
      <CutText text={branch} class="min-w-0" />
    </span>
  {:else if listed}
    <span class="where">
      <CutText text={folder} at="start" class="min-w-0 text-label text-faint" data-project-folder />
    </span>
  {:else}
    <!-- Not read yet: nothing in its place, so nothing moves the name when it comes. -->
    <span class="where" aria-hidden="true" data-project-unread></span>
  {/if}
{/snippet}
{#snippet end()}
  <CountBadge
    value={others}
    label={others === 1 ? t('shell.side.othersOne') : t('shell.side.others', { count: others })}
    data-switch-others
  />
  <span class={['sign flex shrink-0 text-muted', others > 0 && 'counted']} data-switch-sign>
    <ChevronsUpDown size={14} />
  </span>
{/snippet}

<div bind:this={box} class={cn('switch flex min-w-0', className)}>
  <ContextMenu.Root>
    <ContextMenu.Trigger disabled={renaming !== null}>
      {#snippet child({ props: menu })}
        <div {...menu} class="flex min-w-0 flex-1">
          <Popover.Root bind:open>
            <Popover.Trigger disabled={renaming !== null}>
              {#snippet child({ props })}
                {#if renaming !== null}
                  <!-- The switcher's own room: nothing moves. The name's place is the field's. -->
                  <div
                    class="flex h-[30px] w-full min-w-0 items-center gap-2 rounded-sm pr-2 pl-1.5"
                    data-project-head={project.id}
                    data-project-renaming
                    data-measure="side-switch"
                  >
                    {@render mark()}
                    <span class="line text-base">
                      <span
                        {id}
                        class="switch-name flex h-[30px] min-w-[4ch] flex-[1_1_auto] items-center text-base font-semibold"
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
                      {#if problem !== null}{@render after()}{/if}
                    </span>
                    {@render end()}
                  </div>
                {:else}
                  <!-- The whole path of the folder. -->
                  <Tip text={project.path} side="bottom">
                    {#snippet children({ props: tipped })}
                      <Pressable
                        {...tipped}
                        {...props}
                        aria-label={name}
                        class="flex h-[30px] w-full min-w-0 items-center gap-2 rounded-sm pr-2 pl-1.5 text-left over:bg-hover aria-expanded:bg-selected"
                        onclick={(event) => onclick(event, props.onclick as Handler<MouseEvent>)}
                        onkeydown={(event) => onkeydown(event, props.onkeydown as Handler<KeyboardEvent>)}
                        {ondblclick}
                        data-side-row="project"
                        data-project-head={project.id}
                        data-measure="side-switch"
                      >
                        {@render mark()}
                        <span class="line text-base">
                          <span
                            {id}
                            class={cn(
                              'switch-name flex h-[30px] min-w-0 items-center text-base font-semibold',
                              project.missing && 'text-faint',
                            )}
                            data-project-name
                          >
                            <CutText text={name} tip class="min-w-0" />
                          </span>
                          {@render after()}
                        </span>
                        {@render end()}
                      </Pressable>
                    {/snippet}
                  </Tip>
                {/if}
              {/snippet}
            </Popover.Trigger>
            <Popover.Content width={300} label={t('shell.side.projects')} data-project-switch>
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
    letter-spacing: -0.01em;
  }
  /* Its room decides what gives way (below). */
  .switch {
    container-type: inline-size;
  }
  /* The name and what follows it, on one line of the switcher's height: what has no room on it wraps
     to a second line, which is out of sight. The name keeps four letters' room at least (in its own
     size), its ellipsis within it. */
  .line {
    display: flex;
    flex: 1 1 0%;
    flex-wrap: wrap;
    align-content: flex-start;
    column-gap: 8px;
    min-width: 4ch;
    height: 30px;
    overflow: hidden;
  }
  /* Short of the room for the mark, four letters of the name, the widest count and the sign that it
     opens a list (beside macOS's traffic lights the switcher has 110 px), that sign gives way first:
     the count says something, the sign only what a click shows. */
  @container (width < 144px) {
    .sign.counted {
      display: none;
    }
  }
  .where {
    display: flex;
    flex: 1 1 0%;
    align-items: center;
    min-width: 56px;
    height: 30px;
  }
</style>
