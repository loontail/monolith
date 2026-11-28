<script lang="ts">
  // The project the side bar lists, as the switcher to another one: its square, its name, the branch
  // of its folder's checkout and how many files changed there (its folder until the checkout is read;
  // the folder in the tooltip), how many chats of the other projects need the user, and the sign that
  // it opens a list. A click, Enter or Space opens the list of projects under it (SwitchList); while
  // the Inbox stands in place of the project's chats it brings them back instead. The right click,
  // Shift+F10 and the menu key open the project's menu; F2 renames it. Folded, it heads the project's
  // list over the window. The checkout is the Changes panel's: watched while it shows, read as that
  // panel reads it.
  import {
    ContextMenu,
    CountBadge,
    fullText,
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
  import { projectMeta } from '$lib/stores';
  import { cn } from '$lib/utils';
  import ProjectItems from './ProjectItems.svelte';
  import SwitchList from './SwitchList.svelte';

  let {
    project,
    id,
    others,
    onpick,
    back,
    class: className,
  }: {
    project: ProjectItem;
    /** The id of its name, which names the list of its chats. */
    id: string;
    /** How many chats of the other projects need the user. */
    others: number;
    /** A project was picked in its list, the one it shows too. */
    onpick: (id: ProjectId) => void;
    /** The Inbox stands in place of the project's chats: a click brings them back. */
    back?: () => void;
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
  let branch = $derived(repo?.head?.label ?? view?.brief?.head.label ?? null);
  let changed = $derived(repo?.detail ? repo.files.length : 0);

  type Handler<E extends Event> = ((event: E) => void) | undefined;

  const plain = (e: KeyboardEvent) => !(e.ctrlKey || e.altKey || e.metaKey || e.shiftKey);

  function onclick(event: MouseEvent, opens: Handler<MouseEvent>): void {
    if (back) back();
    else opens?.(event);
  }

  function onkeydown(event: KeyboardEvent, opens: Handler<KeyboardEvent>): void {
    if (event.key === 'F2' && plain(event)) {
      event.preventDefault();
      projectMeta.editing = { id: project.id, name: true };
    } else if (back && (event.key === 'Enter' || event.key === ' ') && plain(event)) {
      event.preventDefault();
      back();
    } else opens?.(event);
  }
</script>

<div class={cn('flex shrink-0', className)}>
  <ContextMenu.Root>
    <ContextMenu.Trigger>
      {#snippet child({ props: menu })}
        <div {...menu} class="flex min-w-0 flex-1">
          <Popover.Root bind:open>
            <Popover.Trigger>
              {#snippet child({ props })}
                <!-- The folder, where the branch stands in its place. -->
                <Tip text={branch ? project.path : ''} side="right">
                  {#snippet children({ props: tipped })}
                    <Pressable
                      {...tipped}
                      {...props}
                      aria-label={name}
                      class="flex h-[52px] w-full min-w-0 items-center gap-2.5 rounded-md pr-2 pl-2.5 text-left over:bg-hover aria-expanded:bg-selected"
                      onclick={(event) => onclick(event, props.onclick as Handler<MouseEvent>)}
                      onkeydown={(event) => onkeydown(event, props.onkeydown as Handler<KeyboardEvent>)}
                      data-side-row="project"
                      data-project-head={project.id}
                      data-measure="side-switch"
                    >
                      <ProjectMark glyph={look.glyph} letters={look.letters} color={look.color} size={28} />
                      <span class="grid min-w-0 flex-1">
                        <span
                          {id}
                          class={cn(
                            'switch-name truncate text-base font-semibold',
                            project.missing && 'text-faint',
                          )}
                          use:fullText
                        >
                          {name}
                        </span>
                        {#if branch}
                          <span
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
                        {:else}
                          <span class="truncate text-caption text-faint">{project.path}</span>
                        {/if}
                      </span>
                      <CountBadge
                        value={others}
                        label={others === 1
                          ? t('shell.side.othersOne')
                          : t('shell.side.others', { count: others })}
                        data-switch-others
                      />
                      <ChevronsUpDown size={16} class="shrink-0 text-muted" />
                    </Pressable>
                  {/snippet}
                </Tip>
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
    line-height: 1.3;
  }
</style>
