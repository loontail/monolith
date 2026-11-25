<script lang="ts">
  // Search and commands (docs/design/ui-v2.md 2.8): Ctrl+K or Ctrl+Shift+P. Groups:
  // Actions, Filters, Projects, Chats. Filter tokens (account:, state:, is:, project:,
  // vendor:) replace the old sidebar chips (R2); see $lib/palette.
  import Archive from '@lucide/svelte/icons/archive';
  import Folder from '@lucide/svelte/icons/folder';
  import Globe from '@lucide/svelte/icons/globe';
  import FolderPlus from '@lucide/svelte/icons/folder-plus';
  import Info from '@lucide/svelte/icons/info';
  import Layers from '@lucide/svelte/icons/layers';
  import ListFilter from '@lucide/svelte/icons/list-filter';
  import LogOut from '@lucide/svelte/icons/log-out';
  import Moon from '@lucide/svelte/icons/moon';
  import Sun from '@lucide/svelte/icons/sun';
  import SunMoon from '@lucide/svelte/icons/sun-moon';
  import PanelLeft from '@lucide/svelte/icons/panel-left';
  import SquareTerminal from '@lucide/svelte/icons/square-terminal';
  import FileSearch from '@lucide/svelte/icons/file-search';
  import Search from '@lucide/svelte/icons/search';
  import Settings from '@lucide/svelte/icons/settings';
  import SquarePen from '@lucide/svelte/icons/square-pen';
  import UserPlus from '@lucide/svelte/icons/user-plus';
  import { Command, Dialog as DialogPrimitive } from 'bits-ui';
  import type { Component } from 'svelte';
  import * as Dialog from '$lib/components/ui/dialog/index.js';
  import { lastActivity, rowState } from '$lib/chats';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import type { SessionListItem } from '$lib/ipc/client';
  import { SHORTCUT_KEYS } from '$lib/keys';
  import { filterToken, isSearch, matchesChat, matchesWords, parseQuery } from '$lib/palette';
  import { call, runtime } from '$lib/runtime';
  import { addAccount, app, browser, projects, settings, ui } from '$lib/stores';
  import { THEMES, type ThemeSetting } from '$lib/stores/settings.svelte';
  import { quickOpen } from '$lib/workspace/quickOpenState.svelte';
  import ProfileAvatar from './ProfileAvatar.svelte';
  import Shortcut from './Shortcut.svelte';
  import StateIcon from './StateIcon.svelte';

  const t = i18n.t;
  const themeLabel: Record<ThemeSetting, MessageKey> = {
    dark: 'settings.theme.dark',
    light: 'settings.theme.light',
    system: 'settings.theme.system',
  };

  interface Action {
    id: string;
    label: string;
    icon: Component<{ class?: string }>;
    keys?: readonly string[];
    run: () => void;
  }

  let query = $state('');
  let selected = $state('');

  // Opening takes the requested text (e.g. a filter token from the sidebar).
  $effect(() => {
    if (ui.paletteOpen) query = ui.paletteQuery;
  });

  let parsed = $derived(parseQuery(query));
  let searching = $derived(isSearch(parsed));
  let filtering = $derived(parsed.filters.length > 0);

  /** The project in view (quick open needs one). */
  let projectInView = $derived(
    (ui.chatId ? app.chat(ui.chatId)?.session.projectId : undefined) ?? ui.composerProjectId,
  );

  let actions = $derived.by((): Action[] => [
    {
      id: 'new-chat',
      label: t('cmd.newChat'),
      icon: SquarePen,
      keys: SHORTCUT_KEYS.newChat,
      run: () => ui.newChat(),
    },
    // W4-05: quick open over the project's folder.
    ...(projectInView
      ? [
          {
            id: 'quick-open',
            label: t('quickOpen.action'),
            icon: FileSearch,
            keys: SHORTCUT_KEYS.quickOpen,
            run: () => quickOpen.show(),
          },
        ]
      : []),
    {
      id: 'add-project',
      label: t('cmd.addProject'),
      icon: FolderPlus,
      run: () => void projects.addFromPicker(),
    },
    {
      id: 'settings',
      label: t('cmd.settings'),
      icon: Settings,
      keys: SHORTCUT_KEYS.settings,
      run: () => ui.openSettings(),
    },
    {
      id: 'sidebar',
      label: t('cmd.toggleSidebar'),
      icon: PanelLeft,
      keys: SHORTCUT_KEYS.sidebar,
      run: () => (ui.sidebarOpen = !ui.sidebarOpen),
    },
    {
      id: 'terminal',
      label: t('cmd.toggleTerminal'),
      icon: SquareTerminal,
      keys: SHORTCUT_KEYS.terminal,
      run: () => ui.toggleBottom('terminal'),
    },
    // W4-08b: a tab of Monolith's own browser.
    {
      id: 'browser',
      label: t('browser.newTabAction'),
      icon: Globe,
      keys: SHORTCUT_KEYS.browser,
      run: () => void browser.newTab(),
    },
    ...THEMES.map((theme) => ({
      id: `theme-${theme}`,
      label: t('cmd.theme', { name: t(themeLabel[theme]) }),
      icon: theme === 'dark' ? Moon : theme === 'light' ? Sun : SunMoon,
      run: () => void settings.setTheme(theme),
    })),
    { id: 'add-account', label: t('cmd.addAccount'), icon: UserPlus, run: addAccount },
    { id: 'about', label: t('cmd.about'), icon: Info, run: () => ui.openSettings('about') },
    // ADR 0027: closing the window may only hide it; this ends the app, as the tray menu's Quit.
    {
      id: 'quit',
      label: t('quit.command'),
      icon: LogOut,
      run: () => void call(() => runtime().lifetime.requestQuit()),
    },
  ]);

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
    for (const profile of app.profiles) {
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
    filtering ? [] : searching ? actions.filter((a) => matchesWords(a.label, parsed.words)) : actions,
  );
  let shownFilters = $derived(
    filtering ? [] : searching ? filters.filter((f) => matchesWords(f.label, parsed.words)) : filters,
  );
  let shownProjects = $derived(
    filtering
      ? []
      : searching
        ? app.projects.filter((p) => matchesWords(p.name, parsed.words))
        : app.projects.slice(0, 6),
  );
  let shownChats = $derived.by((): SessionListItem[] => {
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
    ui.paletteOpen = false;
    action();
  }

  function applyFilter(token: string): void {
    query = `${token} `;
  }

  const item =
    "flex h-9 cursor-default items-center gap-3 rounded-md px-2.5 text-[13px] text-body outline-none select-none data-[selected]:bg-hover data-[selected]:text-foreground [&_svg:not([class*='size-'])]:size-4 [&_svg]:shrink-0";
  const heading = 'eyebrow px-2.5 pt-3 pb-1.5 text-faint';
</script>

<Dialog.Root bind:open={ui.paletteOpen}>
  <Dialog.Portal>
    <Dialog.Overlay />
    <DialogPrimitive.Content
      class="fixed top-[14vh] left-1/2 z-50 flex max-h-[min(560px,72vh)] w-[min(620px,calc(100vw-48px))] -translate-x-1/2 flex-col overflow-hidden rounded-xl border border-border-strong bg-popover text-popover-foreground shadow-popover outline-none data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-[0.98] data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-[0.98] duration-150"
    >
      <DialogPrimitive.Title class="sr-only">{t('palette.title')}</DialogPrimitive.Title>
      <Command.Root shouldFilter={false} loop bind:value={selected} class="flex min-h-0 flex-col">
        <div class="flex h-12 shrink-0 items-center gap-2.5 border-b border-border px-4">
          <Search class="size-4 shrink-0 text-muted-foreground" />
          <Command.Input
            bind:value={query}
            placeholder={t('palette.placeholder')}
            spellcheck="false"
            autocomplete="off"
            class="h-full min-w-0 flex-1 bg-transparent text-[14px] text-foreground outline-none placeholder:text-faint focus-visible:outline-none"
          />
        </div>
        <Command.List class="min-h-0 flex-1 overflow-y-auto px-1.5 pb-1.5">
          <Command.Viewport>
            {#if empty}
              <p class="px-4 py-10 text-center text-[13px] text-muted-foreground" role="status">
                {t('palette.empty')}
              </p>
            {/if}
            {#if shownActions.length > 0}
              <Command.Group>
                <Command.GroupHeading class={heading}>{t('palette.actions')}</Command.GroupHeading>
                <Command.GroupItems>
                  {#each shownActions as action (action.id)}
                    {@const Icon = action.icon}
                    <Command.Item value={action.id} class={item} onSelect={() => run(action.run)}>
                      <Icon class="text-muted-foreground" />
                      <span class="min-w-0 flex-1 truncate">{action.label}</span>
                      {#if action.keys}<Shortcut keys={action.keys} />{/if}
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
                      <Icon class="text-muted-foreground" />
                      <span class="min-w-0 flex-1 truncate">{filter.label}</span>
                      <code class="font-mono text-[11.5px] text-faint">{filter.token}</code>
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
                      <Folder class="text-muted-foreground" />
                      <span class="min-w-0 flex-1 truncate">{project.name}</span>
                      <span class="max-w-[45%] truncate text-left text-[12px] text-faint [direction:rtl]">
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
                      <StateIcon state={rowState(chat, ui.unseen.has(chat.session.id))} />
                      <span class="min-w-0 flex-1 truncate">{chat.session.title}</span>
                      <span class="max-w-[35%] truncate text-[12px] text-faint">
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
      <footer
        class="flex h-9 shrink-0 items-center gap-4 border-t border-border px-4 text-[11.5px] text-faint"
      >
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
