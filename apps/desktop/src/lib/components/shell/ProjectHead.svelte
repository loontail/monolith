<script lang="ts">
  // The head of a project's list: its square (a click changes its icon), its name, the branch of its
  // folder's checkout and how many files changed there (its folder until the checkout is read, and
  // in the tooltip), and its menu; over the window the button beside it unfolds the side bar instead.
  // The checkout is the Changes panel's: watched while one head shows it, read as that panel reads it.
  import type { Snippet } from 'svelte';
  import { fullText, IconButton, Menu, Pressable, ProjectMark, Tip } from '$lib/components/ui';
  import { Branch, Ellipsis } from '$lib/components/ui/icons';
  import { git } from '$lib/git';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { ProjectItem } from '$lib/ipc/client';
  import { plainTitle } from '$lib/layout/title';
  import { projectMeta } from '$lib/stores';
  import { cn } from '$lib/utils';
  import ProjectItems from './ProjectItems.svelte';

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
</script>

<div
  class="mb-1 flex h-12 shrink-0 items-center gap-2.5 pr-1.5 pl-2.5"
  data-project-head={project.id}
  data-measure="side-head"
>
  <Pressable
    aria-label={t('project.look.changeOf', { name })}
    class="grid shrink-0 place-items-center rounded-md"
    onclick={() => (projectMeta.editing = { id: project.id, name: false })}
    data-project-icon
  >
    <ProjectMark glyph={look.glyph} letters={look.letters} color={look.color} size={32} />
  </Pressable>
  <div class="grid min-w-0 flex-1">
    <h2 {id} class={cn('truncate text-base font-semibold', project.missing && 'text-faint')} use:fullText>
      {name}
    </h2>
    {#if branch}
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
