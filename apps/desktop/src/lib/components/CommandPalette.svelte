<script lang="ts">
  // Search in the old chrome (SH-3 draws the new one): Ctrl+K, and Ctrl+Shift+P with `>` for the
  // commands only (components/shell/commands.ts). Groups: Actions, Filters, Projects, Chats.
  // Filter tokens (account:, state:, is:, project:, vendor:) are $lib/commandPalette's.
  import Archive from '@lucide/svelte/icons/archive';
  import Folder from '@lucide/svelte/icons/folder';
  import Layers from '@lucide/svelte/icons/layers';
  import ListFilter from '@lucide/svelte/icons/list-filter';
  import Search from '@lucide/svelte/icons/search';
  import { Command, Dialog as DialogPrimitive } from 'bits-ui';
  import type { Component } from 'svelte';
  import { StateMark } from '$lib/components/ui';
  import * as Dialog from '$lib/components/ui/dialog/index.js';
  import { chatMark, markName } from '$lib/attention/marks';
  import { lastActivity, rowState } from '$lib/chats';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { SessionListItem } from '$lib/ipc/client';
  import { filterToken, isSearch, matchesChat, matchesWords, parseQuery } from '$lib/commandPalette';
  import { accounts, app, keymap, sessions, ui } from '$lib/stores';
  import ProfileAvatar from './ProfileAvatar.svelte';
  import { commandLabel, matchesCommand, shownCommands } from './shell/commands';
  import Shortcut from './Shortcut.svelte';

  const t = i18n.t;

  let query = $state('');
  let selected = $state('');

  // Opening takes the requested text (a filter token from the sidebar, `>` for the commands).
  $effect(() => {
    if (ui.search.open) query = ui.search.query;
  });

  let onlyCommands = $derived(query.startsWith('>'));
  let parsed = $derived(parseQuery(onlyCommands ? query.slice(1) : query));
  let searching = $derived(isSearch(parsed));
  let filtering = $derived(parsed.filters.length > 0);

  interface FilterItem {
    id: string;
    label: string;
    token: string;
    icon: Component<{ class?: string }>;
  }

  let filters = $derived.by((): FilterItem[] => {
    const list: FilterItem[] = [];
    const counts = app.sessions;
    if (counts.some((s) => s.session.archived)) {
      list.push({ id: 'archived', label: t('cmd.filterArchived'), token: 'is:archived', icon: Archive });
    }
    if (counts.some((s) => !s.session.archived && s.session.status.state === 'background')) {
      list.push({ id: 'background', label: t('cmd.filterBackground'), token: 'is:background', icon: Layers });
    }
    if (counts.some((s) => !s.session.archived && rowState(s) === 'attention')) {
      list.push({
        id: 'needs-you',
        label: t('cmd.filterNeedsYou'),
        token: 'state:needs-you',
        icon: ListFilter,
      });
    }
    for (const { profile } of accounts.live) {
      list.push({
        id: `account-${profile.id}`,
        label: t('cmd.filterAccount', { name: profile.label }),
        token: filterToken('account', profile.label),
        icon: ListFilter,
      });
    }
    return list;
  });

  let shownActions = $derived(
    filtering ? [] : shownCommands().filter((command) => matchesCommand(command, parsed.words)),
  );
  let shownFilters = $derived(
    filtering || onlyCommands
      ? []
      : searching
        ? filters.filter((f) => matchesWords(f.label, parsed.words))
        : filters,
  );
  let shownProjects = $derived(
    filtering || onlyCommands
      ? []
      : searching
        ? app.projects.filter((p) => matchesWords(p.name, parsed.words))
        : app.projects.slice(0, 6),
  );
  let shownChats = $derived.by((): SessionListItem[] => {
    if (onlyCommands) return [];
    const ctx = {
      projectName: (item: SessionListItem) => app.project(item.session.projectId)?.name ?? '',
      unseen: (item: SessionListItem) => ui.unseen.has(item.session.id),
    };
    const list = searching
      ? app.sessions.filter((s) => matchesChat(s, parsed, ctx))
      : app.sessions.filter((s) => !s.session.archived);
    return [...list].sort((a, b) => lastActivity(b) - lastActivity(a)).slice(0, searching ? 50 : 8);
  });
  let empty = $derived(
    shownActions.length + shownFilters.length + shownProjects.length + shownChats.length === 0,
  );

  // Keep the first row highlighted as the results change.
  $effect(() => {
    const first =
      shownActions[0]?.id ?? shownFilters[0]?.id ?? shownProjects[0]?.id ?? shownChats[0]?.session.id;
    selected = first ? first : '';
  });

  function run(action: () => void): void {
    ui.closeSearch();
    action();
  }

  function applyFilter(token: string): void {
    query = `${token} `;
  }

  const item =
    "flex h-9 cursor-default items-center gap-3 rounded-sm px-2.5 text-base text-nav outline-none select-none data-[selected]:bg-hover data-[selected]:text-fg [&_svg:not([class*='size-'])]:size-4 [&_svg]:shrink-0";
  const heading = 'text-label px-2.5 pt-3 pb-1.5 text-faint';
</script>

<Dialog.Root bind:open={ui.search.open}>
  <Dialog.Portal>
    <Dialog.Overlay />
    <DialogPrimitive.Content
      class="fixed top-[14vh] left-1/2 z-dialog flex max-h-[min(560px,72vh)] w-[min(620px,calc(100vw-48px))] -translate-x-1/2 flex-col overflow-hidden rounded-xl border border-line-strong surface-card text-fg shadow-window outline-none data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-[0.98] data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-[0.98]"
    >
      <DialogPrimitive.Title class="sr-only">{t('palette.title')}</DialogPrimitive.Title>
      <!-- Ctrl+K, N, J and P are the window's, not a way through the list. -->
      <Command.Root
        shouldFilter={false}
        loop
        vimBindings={false}
        bind:value={selected}
        class="flex min-h-0 flex-col"
      >
        <div class="flex h-12 shrink-0 items-center gap-2.5 border-b border-line px-4">
          <Search class="size-4 shrink-0 text-muted" />
          <Command.Input
            bind:value={query}
            placeholder={t('palette.placeholder')}
            spellcheck="false"
            autocomplete="off"
            class="h-full min-w-0 flex-1 bg-transparent text-base text-fg outline-none placeholder:text-faint focus-visible:outline-none"
          />
        </div>
        <Command.List class="min-h-0 flex-1 overflow-y-auto px-1.5 pb-1.5">
          <Command.Viewport>
            {#if empty}
              <p class="px-4 py-10 text-center text-base text-muted" role="status">
                {t('palette.empty')}
              </p>
            {/if}
            {#if shownActions.length > 0}
              <Command.Group>
                <Command.GroupHeading class={heading}>{t('palette.actions')}</Command.GroupHeading>
                <Command.GroupItems>
                  {#each shownActions as action (action.id)}
                    {@const Icon = action.icon}
                    <Command.Item value={action.id} class={item} onSelect={() => run(() => action.run())}>
                      <Icon class="text-muted" />
                      <span class="min-w-0 flex-1 truncate">{commandLabel(action)}</span>
                      {#if action.action && keymap.chord(action.action)}
                        <Shortcut keys={keymap.caps(action.action)} />
                      {/if}
                    </Command.Item>
                  {/each}
                </Command.GroupItems>
              </Command.Group>
            {/if}
            {#if shownFilters.length > 0}
              <Command.Group>
                <Command.GroupHeading class={heading}>{t('palette.filters')}</Command.GroupHeading>
                <Command.GroupItems>
                  {#each shownFilters as filter (filter.id)}
                    {@const Icon = filter.icon}
                    <Command.Item value={filter.id} class={item} onSelect={() => applyFilter(filter.token)}>
                      <Icon class="text-muted" />
                      <span class="min-w-0 flex-1 truncate">{filter.label}</span>
                      <code class="font-mono text-caption text-faint">{filter.token}</code>
                    </Command.Item>
                  {/each}
                </Command.GroupItems>
              </Command.Group>
            {/if}
            {#if shownProjects.length > 0}
              <Command.Group>
                <Command.GroupHeading class={heading}>{t('palette.projects')}</Command.GroupHeading>
                <Command.GroupItems>
                  {#each shownProjects as project (project.id)}
                    <Command.Item
                      value={project.id}
                      class={item}
                      onSelect={() =>
                        run(() => {
                          ui.expanded.add(project.id);
                          ui.newChat(project.id);
                        })}
                    >
                      <Folder class="text-muted" />
                      <span class="min-w-0 flex-1 truncate">{project.name}</span>
                      <span class="max-w-[45%] truncate text-left text-caption text-faint [direction:rtl]">
                        <bdi>{project.path}</bdi>
                      </span>
                    </Command.Item>
                  {/each}
                </Command.GroupItems>
              </Command.Group>
            {/if}
            {#if shownChats.length > 0}
              <Command.Group>
                <Command.GroupHeading class={heading}>{t('palette.chats')}</Command.GroupHeading>
                <Command.GroupItems>
                  {#each shownChats as chat (chat.session.id)}
                    <Command.Item
                      value={chat.session.id}
                      class={item}
                      onSelect={() => run(() => ui.openChat(chat.session.id, chat.session.projectId))}
                    >
                      {@const mark = chatMark(
                        chat,
                        sessions.get(chat.session.id),
                        ui.unseen.has(chat.session.id),
                      )}
                      <StateMark state={mark ?? 'none'} label={mark ? t(markName(mark, chat)) : undefined} />
                      <span class="min-w-0 flex-1 truncate">{chat.session.title}</span>
                      <span class="max-w-[35%] truncate text-caption text-faint">
                        {app.project(chat.session.projectId)?.name ?? ''}
                      </span>
                      <ProfileAvatar label={chat.profileLabel} color={chat.profileColor} size={16} />
                    </Command.Item>
                  {/each}
                </Command.GroupItems>
              </Command.Group>
            {/if}
          </Command.Viewport>
        </Command.List>
      </Command.Root>
      <footer class="flex h-9 shrink-0 items-center gap-4 border-t border-line px-4 text-caption text-faint">
        <span class="flex items-center gap-1.5">
          <Shortcut keys={['↑', '↓']} />{t('palette.hintNavigate')}
        </span>
        <span class="flex items-center gap-1.5"><Shortcut keys={['Enter']} />{t('palette.hintRun')}</span>
        <span class="flex items-center gap-1.5"><Shortcut keys={['Esc']} />{t('palette.hintClose')}</span>
        <span class="ml-auto truncate">{t('palette.filterHint')}</span>
      </footer>
    </DialogPrimitive.Content>
  </Dialog.Portal>
</Dialog.Root>
