<script module lang="ts">
  // The dialogs of a project over the window: New folder… and Clone a repository… (NewProjectDialogs
  // holds them with the card of the project they made, AddedProjectDialog), the icon and colour of a
  // project (ProjectLookDialog), and "Remove atlas?" (RemoveProjectDialog), which says what runs.
  import { defineMeta } from '@storybook/svelte-vite';
  import AddedProjectDialog from '$lib/components/projects/AddedProjectDialog.svelte';
  import CloneProjectDialog from '$lib/components/projects/CloneProjectDialog.svelte';
  import NewFolderDialog from '$lib/components/projects/NewFolderDialog.svelte';
  import NewProjectDialogs from '$lib/components/projects/NewProjectDialogs.svelte';
  import ProjectLookDialog from '$lib/components/projects/ProjectLookDialog.svelte';
  import RemoveProjectDialog from '$lib/components/RemoveProjectDialog.svelte';
  import type { ProjectId } from '$lib/ipc/client';
  import { projectMeta, projects } from '$lib/stores';
  import type { Making } from '$lib/stores/projects.svelte';
  import { asInWindow } from './window';

  const { Story } = defineMeta({
    title: 'App/Shell/ProjectDialogs',
    component: NewProjectDialogs,
    parameters: { frame: 'bare', mocks: 'ref,open:done' },
  });

  const making = (kind: Making['kind']) => asInWindow(() => (projects.making = { kind, near: 'atlas' }));
  const added = (id: ProjectId) => asInWindow(() => (projects.added = id));
  const look = (id: ProjectId) => asInWindow(() => (projectMeta.editing = { id }));
  const removing = (id: ProjectId) => asInWindow(() => (projects.removing = id));
</script>

{#snippet all()}
  <div class="h-screen"><NewProjectDialogs /></div>
{/snippet}

<Story name="New folder" parameters={{ setup: making('folder') }} template={all} />

<Story
  name="New folder, refused"
  parameters={{ mocks: 'ref,open:done,proj-refused', setup: making('folder') }}
>
  {#snippet template()}
    <div class="h-screen"><NewFolderDialog /></div>
  {/snippet}
</Story>

<Story name="Clone a repository" parameters={{ setup: making('clone') }}>
  {#snippet template()}
    <div class="h-screen"><CloneProjectDialog /></div>
  {/snippet}
</Story>

<Story name="The project made" parameters={{ setup: added('atlas') }}>
  {#snippet template()}
    <div class="h-screen"><AddedProjectDialog /></div>
  {/snippet}
</Story>

<Story name="Its icon and colour" parameters={{ setup: look('atlas') }}>
  {#snippet template()}
    <div class="h-screen"><ProjectLookDialog /></div>
  {/snippet}
</Story>

<Story name="Remove: chats of it run" parameters={{ setup: removing('atlas') }}>
  {#snippet template()}
    <div class="h-screen"><RemoveProjectDialog /></div>
  {/snippet}
</Story>

<Story
  name="Remove: nothing runs"
  parameters={{ mocks: 'ref,open:done,proj-idle', setup: removing('loontail-launcher') }}
>
  {#snippet template()}
    <div class="h-screen"><RemoveProjectDialog /></div>
  {/snippet}
</Story>

<Story name="Remove: a project without chats" parameters={{ setup: removing('web-admin') }}>
  {#snippet template()}
    <div class="h-screen"><RemoveProjectDialog /></div>
  {/snippet}
</Story>
