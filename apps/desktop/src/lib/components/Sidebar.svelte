<script lang="ts">
  // The sidebar (docs/design/ui-v2.md 2.2): New chat, Search, Projects with their chats,
  // Background and Archived only when they hold something, and the account footer. A
  // project whose chat starts waiting opens itself once (ux-audit P0-6, ui.expandWaiting).
  // Archived opens a section of the archived chats in place (W3-08), each with Unarchive
  // and its ⋯ menu on hover.
  import Archive from '@lucide/svelte/icons/archive';
  import FolderPlus from '@lucide/svelte/icons/folder-plus';
  import Layers from '@lucide/svelte/icons/layers';
  import Plus from '@lucide/svelte/icons/plus';
  import Search from '@lucide/svelte/icons/search';
  import SquarePen from '@lucide/svelte/icons/square-pen';
  import { untrack } from 'svelte';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import { archivedChats, chatCounts, chatsByProject, projectChatCount, waitingProjects } from '$lib/chats';
  import { cn } from '$lib/utils';
  import ChatRow from './ChatRow.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import { app, projects, ui } from '$lib/stores';
  import AccountMenu from './AccountMenu.svelte';
  import IconButton from './IconButton.svelte';
  import ProjectRow from './ProjectRow.svelte';
  import SidebarItem from './SidebarItem.svelte';

  const t = i18n.t;
  let byProject = $derived(chatsByProject(app.sessions));
  let counts = $derived(chatCounts(app.sessions));
  let archivedOpen = $state(false);
  let archived = $derived(archivedOpen ? archivedChats(app.sessions) : []);
  let home = $derived(ui.chatId === null);

  $effect(() => {
    const waiting = waitingProjects(app.sessions);
    untrack(() => ui.expandWaiting(waiting));
  });
</script>

<aside
  aria-label={t('sidebar.label')}
  class="flex w-[var(--sidebar-w)] shrink-0 flex-col border-r border-border bg-sidebar"
>
  <nav class="flex flex-col gap-px px-2 pt-1.5">
    <SidebarItem icon={SquarePen} label={t('sidebar.newChat')} active={home} onclick={() => ui.newChat()} />
    <SidebarItem icon={Search} label={t('sidebar.search')} onclick={() => ui.openPalette()} />
  </nav>

  <section class="mt-5 flex min-h-0 flex-1 flex-col" aria-labelledby="projects-heading">
    <header class="group/heading flex h-7 shrink-0 items-center justify-between pr-2 pl-4">
      <h2 id="projects-heading" class="eyebrow text-faint">{t('sidebar.projects')}</h2>
      <IconButton
        size="icon-xs"
        label={t('sidebar.addProject')}
        disabled={projects.busy}
        onclick={() => void projects.addFromPicker()}
      >
        <Plus />
      </IconButton>
    </header>

    <div class="min-h-0 flex-1 overflow-y-auto px-2 pt-0.5 pb-3">
      {#if app.projects.length > 0}
        <ul class="flex flex-col gap-px">
          {#each app.projects as project (project.id)}
            <ProjectRow
              {project}
              chats={byProject.get(project.id) ?? []}
              totalChats={projectChatCount(app.sessions, project.id)}
            />
          {/each}
        </ul>
      {:else if app.loaded}
        <button
          type="button"
          class="flex h-8 w-full items-center gap-2.5 rounded-md px-2 text-left text-[13px] text-muted-foreground transition-colors duration-150 hover:bg-hover hover:text-foreground"
          disabled={projects.busy}
          onclick={() => void projects.addFromPicker()}
        >
          <FolderPlus class="size-4 shrink-0" />
          {t('sidebar.addProjectHint')}
        </button>
      {/if}
    </div>
  </section>

  {#if counts.background > 0 || counts.archived > 0}
    <nav class="flex flex-col gap-px px-2 pb-1.5">
      {#if counts.background > 0}
        <SidebarItem
          icon={Layers}
          label={t('sidebar.background')}
          count={counts.background}
          onclick={() => ui.openPalette('is:background ')}
        />
      {/if}
      {#if counts.archived > 0}
        <SidebarItem
          icon={Archive}
          label={t('sidebar.archived')}
          count={counts.archived}
          aria-expanded={archivedOpen}
          title={archivedOpen ? t('lifecycle.section.hide') : t('lifecycle.section.show')}
          data-archived-toggle
          onclick={() => (archivedOpen = !archivedOpen)}
        >
          {#snippet trailing()}
            <ChevronRight
              class={cn('size-3.5 text-faint transition-transform duration-150', archivedOpen && 'rotate-90')}
            />
          {/snippet}
        </SidebarItem>
        {#if archivedOpen}
          <ul
            class="ml-[15px] flex max-h-[40vh] flex-col gap-px overflow-y-auto border-l border-border pl-[7px]"
            aria-label={t('sidebar.archived')}
            data-archived-section
          >
            {#each archived as item (item.session.id)}
              <li><ChatRow {item} /></li>
            {/each}
          </ul>
        {/if}
      {/if}
    </nav>
  {/if}

  <AccountMenu />
</aside>
