<script lang="ts">
  // "All projects" on the rail: every project, the pinned ones first, then the others by when they
  // were used, each with its folder; a name typed finds one. A click shows the project's chats; the
  // pin at a row's end pins it to the top of the rail, or takes it off: drawn on a pinned row, and on
  // the row under the pointer or the keys; Add a project… at the foot.
  import { matchRanges } from '$lib/chat/composer';
  import { IconButton, PickList, Popover, ProjectMark } from '$lib/components/ui';
  import { LayoutGrid, Pin } from '$lib/components/ui/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { ProjectId, ProjectItem } from '$lib/ipc/client';
  import { plainTitle } from '$lib/layout/title';
  import { app, projectMeta, projects } from '$lib/stores';
  import { cn } from '$lib/utils';
  import { addProject } from './actions';
  import { byUse } from './side';

  let { onpick }: { onpick: (id: ProjectId) => void } = $props();
  const t = i18n.t;

  let open = $state(false);
  let query = $state('');
  $effect(() => {
    if (!open) query = '';
  });
  let typed = $derived(query.trim());
  const finds = (p: ProjectItem) => typed === '' || p.name.toLowerCase().includes(typed.toLowerCase());
  let pinned = $derived(projectMeta.pinned(app.projects).filter(finds));
  let others = $derived(
    byUse(
      app.projects.filter((p) => !projectMeta.isPinned(p.id)),
      app.sessions,
    ).filter(finds),
  );

  function pick(id: ProjectId): void {
    open = false;
    onpick(id);
  }

  async function add(): Promise<void> {
    open = false;
    const added = await addProject();
    if (added) onpick(added.id);
  }
</script>

{#snippet row(project: ProjectItem)}
  {@const look = projectMeta.look(project)}
  {@const on = projectMeta.isPinned(project.id)}
  <PickList.Item
    value={project.id}
    label={plainTitle(project.name)}
    match={matchRanges(project.name, typed)}
    sub={project.path}
    onselect={() => pick(project.id)}
  >
    {#snippet leading()}
      <ProjectMark glyph={look.glyph} letters={look.letters} color={look.color} size={20} />
    {/snippet}
    {#snippet right()}
      <span
        class={cn(
          'flex',
          !on && 'opacity-0 [[aria-selected=true]_&]:opacity-100 [[data-pick-row]:hover_&]:opacity-100',
        )}
      >
        <IconButton
          size="xs"
          icon={Pin}
          active={on}
          label={t(on ? 'shell.side.unpinProject' : 'shell.side.pinProject')}
          tabindex={-1}
          onclick={(event) => {
            event.stopPropagation();
            void projectMeta.pin(app.projects, project.id, !on);
          }}
          data-project-pin={project.id}
        />
      </span>
    {/snippet}
  </PickList.Item>
{/snippet}

<Popover.Root bind:open>
  <Popover.Trigger>
    {#snippet child({ props })}
      <IconButton
        {...props}
        icon={LayoutGrid}
        label={t('shell.side.allProjects')}
        tip="right"
        data-rail-item
        data-side-row="all-projects"
      />
    {/snippet}
  </Popover.Trigger>
  <Popover.Content width={320} side="right" align="start" label={t('shell.side.allProjects')}>
    <PickList.Root label={t('shell.side.allProjects')} bind:value={query}>
      <PickList.Field placeholder={t('shell.side.findProject')} class="mx-0.5 mb-1.5 w-auto shrink-0" />
      <PickList.List max={420}>
        {#if pinned.length > 0}
          <PickList.Group label={t('shell.side.pinned')}>
            {#each pinned as project (project.id)}{@render row(project)}{/each}
          </PickList.Group>
        {/if}
        {#if others.length > 0}
          <PickList.Group label={t('shell.side.recent')}>
            {#each others as project (project.id)}{@render row(project)}{/each}
          </PickList.Group>
        {/if}
        {#if pinned.length + others.length === 0 && app.projects.length > 0}<PickList.Empty shown />{/if}
        <PickList.Add
          value="add-project"
          label={t('shell.side.addProjectMore')}
          disabled={projects.busy}
          onselect={() => void add()}
        />
      </PickList.List>
    </PickList.Root>
  </Popover.Content>
</Popover.Root>
