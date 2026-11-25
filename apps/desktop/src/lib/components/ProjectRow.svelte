<script lang="ts">
  // A project in the sidebar (docs/design/ui-v2.md 2.2, ux-audit P0-6): chevron, folder
  // icon and name, and on hover a "+" for a new chat and a "more" menu. Expanded, it lists
  // its chats under a tree line; collapsed, it shows how many of them work or need you (the
  // project counts slot, ./sidebar/slots.ts).
  import Archive from '@lucide/svelte/icons/archive';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import Ellipsis from '@lucide/svelte/icons/ellipsis';
  import Folder from '@lucide/svelte/icons/folder';
  import FolderOpen from '@lucide/svelte/icons/folder-open';
  import FolderX from '@lucide/svelte/icons/folder-x';
  import Pencil from '@lucide/svelte/icons/pencil';
  import Plus from '@lucide/svelte/icons/plus';
  import Trash from '@lucide/svelte/icons/trash-2';
  import { slide } from 'svelte/transition';
  import * as DropdownMenu from '$lib/components/ui/dropdown-menu/index.js';
  import { chatMark } from '$lib/attention/marks';
  import { LISTED_CHATS, listedChats } from '$lib/chats';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { ProjectItem, SessionListItem } from '$lib/ipc/client';
  import { filterToken } from '$lib/commandPalette';
  import { inMs } from '$lib/motion';
  import { layout, projects, sessions, ui } from '$lib/stores';
  import { cn } from '$lib/utils';
  import ChatRow from './ChatRow.svelte';
  import IconButton from './IconButton.svelte';
  import { PROJECT_COUNTS, projectCounts, type ProjectCount } from './sidebar/slots';

  let {
    project,
    chats,
    totalChats,
    counts: countList = PROJECT_COUNTS,
  }: {
    project: ProjectItem;
    chats: SessionListItem[];
    totalChats: number;
    counts?: readonly ProjectCount[];
  } = $props();

  const t = i18n.t;
  let menuOpen = $state(false);
  let draft = $state('');
  let expanded = $derived(ui.expanded.has(project.id));
  let renaming = $derived(projects.renaming === project.id);
  let showAll = $derived(ui.allShown.has(project.id));
  let list = $derived(
    listedChats(chats, {
      all: showAll,
      openId: layout.chatId,
      marks: (c) => chatMark(c, sessions.get(c.session.id), ui.unseen.has(c.session.id)),
    }),
  );
  let current = $derived(chats.some((c) => c.session.id === layout.chatOnScreen));
  // What a collapsed project says about its chats.
  let counts = $derived(projectCounts(chats, countList));

  $effect(() => {
    if (renaming) draft = project.name;
  });

  async function commitRename(): Promise<void> {
    if (projects.renaming !== project.id) return;
    const name = draft.trim();
    projects.renaming = null;
    if (name && name !== project.name) await projects.rename(project.id, name);
  }

  function onRenameKey(event: KeyboardEvent): void {
    if (event.key === 'Enter') {
      event.preventDefault();
      void commitRename();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      projects.renaming = null;
    }
  }

  function focusAndSelect(node: HTMLInputElement): void {
    // After the menu has closed and returned focus to its trigger.
    requestAnimationFrame(() => {
      node.focus();
      node.select();
    });
  }
</script>

<li>
  {#if renaming}
    <div class="flex h-8 items-center gap-2.5 rounded-sm bg-hover pr-1 pl-2">
      <Folder class="size-4 shrink-0 text-muted" />
      <input
        class="h-6 min-w-0 flex-1 rounded-xs surface-card px-1.5 text-base text-fg outline-1 outline-line-strong focus-visible:outline-1 focus-visible:outline-offset-0 focus-visible:outline-primary"
        aria-label={t('project.renameLabel')}
        maxlength={80}
        spellcheck="false"
        autocomplete="off"
        bind:value={draft}
        onkeydown={onRenameKey}
        onblur={() => void commitRename()}
        use:focusAndSelect
      />
    </div>
  {:else}
    <div
      class={cn(
        'group/project relative flex h-8 items-center rounded-sm transition-colors hover:bg-hover',
        menuOpen && 'bg-hover',
      )}
    >
      <button
        type="button"
        class={cn(
          'flex h-8 min-w-0 flex-1 items-center rounded-sm pr-[60px] pl-1 text-left text-base font-medium text-nav group-hover/project:text-fg',
          current && !expanded && 'text-fg',
        )}
        aria-expanded={expanded}
        title={project.missing ? `${t('project.missing')}: ${project.path}` : project.path}
        onclick={() => ui.toggleExpanded(project.id)}
      >
        <ChevronRight
          class={cn(
            'size-3.5 shrink-0 text-faint transition-transform group-hover/project:text-muted',
            expanded && 'rotate-90',
          )}
        />
        <span class="ml-1 grid size-4 shrink-0 place-items-center text-muted">
          {#if project.missing}
            <FolderX class="size-4 text-faint" />
          {:else if expanded}
            <FolderOpen class="size-4" />
          {:else}
            <Folder class="size-4" />
          {/if}
        </span>
        <span class={cn('ml-2 min-w-0 truncate', project.missing && 'text-muted')}>
          {project.name}
        </span>
        {#if project.missing}
          <span class="sr-only">({t('project.missing')})</span>
        {/if}
      </button>

      {#if !expanded && counts.length > 0}
        <span
          class={cn(
            'pointer-events-none absolute right-2 flex items-center gap-2 text-caption tabular-nums transition-opacity group-focus-within/project:opacity-0 group-hover/project:opacity-0',
            menuOpen && 'opacity-0',
          )}
          data-project-counts
        >
          {#each counts as count (count.id)}
            <count.component count={count.value} />
          {/each}
        </span>
      {/if}

      <div
        class={cn(
          'absolute right-1 flex items-center gap-0.5 opacity-0 transition-opacity group-focus-within/project:opacity-100 group-hover/project:opacity-100',
          menuOpen && 'opacity-100',
        )}
      >
        <IconButton
          size="icon-xs"
          label={t('project.newChat', { name: project.name })}
          onclick={() => ui.newChat(project.id)}
        >
          <Plus />
        </IconButton>
        <DropdownMenu.Root bind:open={menuOpen}>
          <DropdownMenu.Trigger>
            {#snippet child({ props })}
              <IconButton {...props} size="icon-xs" label={t('project.actions', { name: project.name })}>
                <Ellipsis />
              </IconButton>
            {/snippet}
          </DropdownMenu.Trigger>
          <DropdownMenu.Content align="start" side="right" sideOffset={8} class="w-60">
            <DropdownMenu.Item disabled={project.missing} onSelect={() => void projects.reveal(project.id)}>
              <FolderOpen />
              {t('project.reveal')}
            </DropdownMenu.Item>
            <DropdownMenu.Item onSelect={() => (projects.renaming = project.id)}>
              <Pencil />
              {t('project.rename')}
            </DropdownMenu.Item>
            <DropdownMenu.Item
              onSelect={() => ui.openSearch(`is:archived ${filterToken('project', project.name)} `)}
            >
              <Archive />
              {t('project.showArchived')}
            </DropdownMenu.Item>
            <DropdownMenu.Separator />
            <DropdownMenu.Item
              variant="destructive"
              disabled={totalChats > 0}
              class="h-auto min-h-8 py-1.5"
              onSelect={() => (projects.removing = project.id)}
            >
              <Trash />
              <span class="flex min-w-0 flex-col">
                <span>{t('project.remove')}</span>
                {#if totalChats > 0}
                  <span class="text-caption text-muted">
                    {t('project.removeBlocked', { count: totalChats })}
                  </span>
                {/if}
              </span>
            </DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Root>
      </div>
    </div>
  {/if}

  {#if expanded}
    <!-- The tree line runs under the folder icon's centre; chats sit to its right. -->
    <ul transition:slide={{ duration: inMs() }} class="mt-px mb-1.5 ml-[29.5px] border-l border-line pl-1.5">
      {#each list.shown as item (item.session.id)}
        <li><ChatRow {item} /></li>
      {:else}
        <li class="flex h-[30px] items-center pl-1.5 text-caption text-faint">{t('project.noChats')}</li>
      {/each}
      {#if list.hidden > 0 || (showAll && chats.length > LISTED_CHATS)}
        <li>
          <button
            type="button"
            class="flex h-7 w-full items-center rounded-sm pl-1.5 text-left text-caption text-faint hover:bg-hover hover:text-fg"
            onclick={() => ui.toggleAllShown(project.id)}
          >
            {showAll ? t('project.showFewer') : t('project.showAll', { count: chats.length })}
          </button>
        </li>
      {/if}
    </ul>
  {/if}
</li>
