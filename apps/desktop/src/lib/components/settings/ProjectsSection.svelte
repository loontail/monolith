<script lang="ts">
  // Settings › Projects: the folders Dardanus knows, with reveal, rename and remove.
  import FolderOpen from '@lucide/svelte/icons/folder-open';
  import FolderPlus from '@lucide/svelte/icons/folder-plus';
  import Pencil from '@lucide/svelte/icons/pencil';
  import Trash from '@lucide/svelte/icons/trash-2';
  import { Button } from '$lib/components/ui/button/index.js';
  import { projectChatCount } from '$lib/chats';
  import { i18n } from '$lib/i18n/index.svelte';
  import { app, projects, ui } from '$lib/stores';
  import IconButton from '../IconButton.svelte';

  const t = i18n.t;

  function renameFromSettings(id: string): void {
    ui.sidebarOpen = true;
    ui.closeSettings();
    ui.renaming = id;
  }
</script>

{#if app.projects.length > 0}
  <ul class="mb-4 divide-y divide-border overflow-hidden rounded-xl border border-border">
    {#each app.projects as project (project.id)}
      {@const chats = projectChatCount(app.sessions, project.id)}
      <li class="group flex items-center gap-3 py-2.5 pr-2 pl-3.5">
        <FolderOpen class="size-4 shrink-0 text-muted-foreground" />
        <div class="min-w-0 flex-1">
          <p class="truncate text-[13px] font-medium text-foreground">{project.name}</p>
          <p
            class="truncate text-left font-mono text-[11.5px] text-muted-foreground select-text [direction:rtl]"
            title={project.path}
          >
            <bdi>{project.path}</bdi>
          </p>
        </div>
        {#if project.missing}
          <span class="text-[11.5px] text-state-attention">{t('project.missing')}</span>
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
            class="hover:text-destructive aria-disabled:hover:text-muted-foreground"
            onclick={() => {
              if (chats === 0) ui.removing = project.id;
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
    class="mb-4 rounded-xl border border-dashed border-border-strong px-4 py-6 text-center text-[13px] text-muted-foreground"
  >
    {t('settings.projects.empty')}
  </p>
{/if}
<Button variant="outline" disabled={projects.busy} onclick={() => void projects.addFromPicker()}>
  <FolderPlus />
  {t('settings.projects.add')}
</Button>
<p class="mt-6 text-[12.5px] text-faint">{t('settings.projects.rulesNote')}</p>
