<script lang="ts">
  // Settings › Projects: the folders Monolith knows, with reveal, rename and remove.
  import FolderOpen from '@lucide/svelte/icons/folder-open';
  import FolderPlus from '@lucide/svelte/icons/folder-plus';
  import Pencil from '@lucide/svelte/icons/pencil';
  import Trash from '@lucide/svelte/icons/trash-2';
  import { Button } from '$lib/components/ui/button/index.js';
  import { projectChatCount } from '$lib/chats';
  import { i18n } from '$lib/i18n/index.svelte';
  import { app, layout, projects, ui } from '$lib/stores';
  import IconButton from '../IconButton.svelte';

  const t = i18n.t;

  function renameFromSettings(id: string): void {
    layout.setSideBar(true);
    ui.closeSettings();
    projects.renaming = id;
  }
</script>

{#if app.projects.length > 0}
  <ul class="mb-4 divide-y divide-line overflow-hidden rounded-md border border-line">
    {#each app.projects as project (project.id)}
      {@const chats = projectChatCount(app.sessions, project.id)}
      <li class="group flex items-center gap-3 py-2.5 pr-2 pl-3.5">
        <FolderOpen class="size-4 shrink-0 text-muted" />
        <div class="min-w-0 flex-1">
          <p class="truncate text-base font-medium text-fg">{project.name}</p>
          <p
            class="truncate text-left font-mono text-caption text-muted select-text [direction:rtl]"
            title={project.path}
          >
            <bdi>{project.path}</bdi>
          </p>
        </div>
        {#if project.missing}
          <span class="text-caption text-attention">{t('project.missing')}</span>
        {/if}
        <div class="flex items-center gap-0.5">
          <IconButton
            label={t('project.reveal')}
            disabled={project.missing}
            onclick={() => void projects.reveal(project.id)}
          >
            <FolderOpen />
          </IconButton>
          <IconButton label={t('project.rename')} onclick={() => renameFromSettings(project.id)}>
            <Pencil />
          </IconButton>
          <IconButton
            label={chats > 0 ? t('project.removeBlocked', { count: chats }) : t('project.remove')}
            aria-disabled={chats > 0}
            class="hover:text-error aria-disabled:hover:text-muted"
            onclick={() => {
              if (chats === 0) projects.removing = project.id;
            }}
          >
            <Trash />
          </IconButton>
        </div>
      </li>
    {/each}
  </ul>
{:else}
  <p
    class="mb-4 rounded-md border border-dashed border-line-strong px-4 py-6 text-center text-base text-muted"
  >
    {t('settings.projects.empty')}
  </p>
{/if}
<Button variant="outline" disabled={projects.busy} onclick={() => void projects.addFromPicker()}>
  <FolderPlus />
  {t('settings.projects.add')}
</Button>
<p class="mt-6 text-label text-faint">{t('settings.projects.rulesNote')}</p>
