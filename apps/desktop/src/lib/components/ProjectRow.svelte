<script lang="ts">
  // A project in the sidebar (docs/design/ui-v2.md 2.2, ux-audit P0-6): chevron, folder
  // icon and name, and on hover a "+" for a new chat and a "more" menu. Expanded, it lists
  // its chats under a tree line; collapsed, it shows how many of them work or need you.
  import Archive from '@lucide/svelte/icons/archive';
  import CircleAlert from '@lucide/svelte/icons/circle-alert';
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
  import { chatState, VISIBLE_CHATS, visibleChats } from '$lib/chats';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { ProjectItem, SessionListItem } from '$lib/ipc/client';
  import { filterToken } from '$lib/palette';
  import { projects, ui } from '$lib/stores';
  import { cn } from '$lib/utils';
  import ChatRow from './ChatRow.svelte';
  import IconButton from './IconButton.svelte';

  let { project, chats, totalChats }: { project: ProjectItem; chats: SessionListItem[]; totalChats: number } =
    $props();

  const t = i18n.t;
  let menuOpen = $state(false);
  let draft = $state('');
  let expanded = $derived(ui.expanded.has(project.id));
  let renaming = $derived(ui.renaming === project.id);
  let showAll = $derived(ui.showAll.has(project.id));
  let list = $derived(visibleChats(chats, showAll));
  let current = $derived(ui.chatId !== null && chats.some((c) => c.session.id === ui.chatId));
  // What a collapsed project says about its chats.
  let working = $derived(chats.filter((c) => chatState(c.session.status) === 'working').length);
  let waiting = $derived(
    chats.filter((c) => chatState(c.session.status) === 'attention' || c.openInteractions > 0).length,
  );

  $effect(() => {
    if (renaming) draft = project.name;
  });

  async function commitRename(): Promise<void> {
    if (ui.renaming !== project.id) return;
    const name = draft.trim();
    ui.renaming = null;
    if (name && name !== project.name) await projects.rename(project.id, name);
  }

  function onRenameKey(event: KeyboardEvent): void {
    if (event.key === 'Enter') {
      event.preventDefault();
      void commitRename();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      ui.renaming = null;
    }
  }

  function focusAndSelect(node: HTMLInputElement): void {
    // After the menu has closed and returned focus to its trigger.
    requestAnimationFrame(() => {
      node.focus();
      node.select();
    });
  }

  function toggleShowAll(): void {
    if (showAll) ui.showAll.delete(project.id);
    else ui.showAll.add(project.id);
  }
</script>

<li>
  {#if renaming}
    <div class="flex h-8 items-center gap-2.5 rounded-md bg-hover pr-1 pl-2">
      <Folder class="size-4 shrink-0 text-muted-foreground" />
      <input
        class="h-6 min-w-0 flex-1 rounded-[5px] bg-input px-1.5 text-[13px] text-foreground outline-1 outline-border-strong focus-visible:outline-1 focus-visible:outline-offset-0 focus-visible:outline-ring"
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
        'group/project relative flex h-8 items-center rounded-md transition-colors duration-150 hover:bg-hover',
        menuOpen && 'bg-hover',
      )}
    >
      <button
        type="button"
        class={cn(
          'flex h-8 min-w-0 flex-1 items-center rounded-md pr-[60px] pl-1 text-left text-[13px] font-medium text-body group-hover/project:text-foreground',
          current && !expanded && 'text-foreground',
        )}
        aria-expanded={expanded}
        title={project.missing ? `${t('project.missing')}: ${project.path}` : project.path}
        onclick={() => ui.toggleExpanded(project.id)}
      >
        <ChevronRight
          class={cn(
            'size-3.5 shrink-0 text-faint transition-transform duration-150 group-hover/project:text-muted-foreground',
            expanded && 'rotate-90',
          )}
        />
        <span class="ml-1 grid size-4 shrink-0 place-items-center text-muted-foreground">
          {#if project.missing}
            <FolderX class="size-4 text-faint" />
          {:else if expanded}
            <FolderOpen class="size-4" />
          {:else}
            <Folder class="size-4" />
          {/if}
        </span>
        <span class={cn('ml-2 min-w-0 truncate', project.missing && 'text-muted-foreground')}>
          {project.name}
        </span>
        {#if project.missing}
          <span class="sr-only">({t('project.missing')})</span>
        {/if}
      </button>

      {#if !expanded && (working > 0 || waiting > 0)}
        <span
          class={cn(
            'pointer-events-none absolute right-2 flex items-center gap-2 text-[11.5px] tabular-nums transition-opacity duration-150 group-focus-within/project:opacity-0 group-hover/project:opacity-0',
            menuOpen && 'opacity-0',
          )}
          data-project-counts
        >
          {#if waiting > 0}
            <span
              class="flex items-center gap-1 text-state-attention"
              title={t('project.waiting', { count: waiting })}
            >
              <CircleAlert class="size-3" strokeWidth={2.5} />{waiting}
            </span>
          {/if}
          {#if working > 0}
            <span
              class="flex items-center gap-1 text-muted-foreground"
              title={t('project.working', { count: working })}
            >
              <span class="working size-1.5 rounded-full bg-state-working"></span>{working}
            </span>
          {/if}
        </span>
      {/if}

      <div
        class={cn(
          'absolute right-1 flex items-center gap-0.5 opacity-0 transition-opacity duration-150 group-focus-within/project:opacity-100 group-hover/project:opacity-100',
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
            <DropdownMenu.Item onSelect={() => (ui.renaming = project.id)}>
              <Pencil />
              {t('project.rename')}
            </DropdownMenu.Item>
            <DropdownMenu.Item
              onSelect={() => ui.openPalette(`is:archived ${filterToken('project', project.name)} `)}
            >
              <Archive />
              {t('project.showArchived')}
            </DropdownMenu.Item>
            <DropdownMenu.Separator />
            <DropdownMenu.Item
              variant="destructive"
              disabled={totalChats > 0}
              class="h-auto min-h-8 py-1.5"
              onSelect={() => (ui.removing = project.id)}
            >
              <Trash />
              <span class="flex min-w-0 flex-col">
                <span>{t('project.remove')}</span>
                {#if totalChats > 0}
                  <span class="text-[11.5px] text-muted-foreground">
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
    <ul transition:slide={{ duration: 150 }} class="mt-px mb-1.5 ml-[29.5px] border-l border-border pl-1.5">
      {#each list.shown as item (item.session.id)}
        <li><ChatRow {item} /></li>
      {:else}
        <li class="flex h-[30px] items-center pl-1.5 text-[12px] text-faint">{t('project.noChats')}</li>
      {/each}
      {#if chats.length > VISIBLE_CHATS}
        <li>
          <button
            type="button"
            class="flex h-7 w-full items-center rounded-md pl-1.5 text-left text-[12px] text-faint hover:bg-hover hover:text-foreground"
            onclick={toggleShowAll}
          >
            {showAll ? t('project.showFewer') : t('project.showAll', { count: chats.length })}
          </button>
        </li>
      {/if}
    </ul>
  {/if}
</li>

<style>
  .working {
    animation: pulse 1.6s var(--ease) infinite;
  }
  @keyframes pulse {
    0%,
    100% {
      opacity: 1;
    }
    50% {
      opacity: 0.45;
    }
  }
</style>
