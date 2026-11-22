<script lang="ts">
  // Settings as a modal dialog (docs/design/ui-v2.md 2.6, R9): five sections, each with
  // working controls; sections without any are hidden until they have some.
  import FolderOpen from '@lucide/svelte/icons/folder-open';
  import FolderPlus from '@lucide/svelte/icons/folder-plus';
  import Info from '@lucide/svelte/icons/info';
  import Pencil from '@lucide/svelte/icons/pencil';
  import SlidersHorizontal from '@lucide/svelte/icons/sliders-horizontal';
  import SquareTerminal from '@lucide/svelte/icons/square-terminal';
  import Trash from '@lucide/svelte/icons/trash-2';
  import Users from '@lucide/svelte/icons/users';
  import X from '@lucide/svelte/icons/x';
  import { Dialog as DialogPrimitive } from 'bits-ui';
  import type { Component } from 'svelte';
  import { Button } from '$lib/components/ui/button/index.js';
  import * as Dialog from '$lib/components/ui/dialog/index.js';
  import * as Tooltip from '$lib/components/ui/tooltip/index.js';
  import { defaultProfile, loginState, projectChatCount } from '$lib/chats';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import { api } from '$lib/ipc/client';
  import { app, notices, projects, settings, ui } from '$lib/stores';
  import { THEMES, type ThemeSetting } from '$lib/stores/settings.svelte';
  import { SETTINGS_SECTIONS, type SettingsSection } from '$lib/stores/ui.svelte';
  import { cn } from '$lib/utils';
  import ExternalLink from './ExternalLink.svelte';
  import IconButton from './IconButton.svelte';
  import Mark from './Mark.svelte';
  import ProfileAvatar from './ProfileAvatar.svelte';

  const t = i18n.t;
  const section: Record<SettingsSection, { label: MessageKey; icon: Component<{ class?: string }> }> = {
    general: { label: 'settings.general', icon: SlidersHorizontal },
    accounts: { label: 'settings.accounts', icon: Users },
    projects: { label: 'settings.projects', icon: FolderOpen },
    commandLine: { label: 'settings.commandLine', icon: SquareTerminal },
    about: { label: 'settings.about', icon: Info },
  };
  const themeLabel: Record<ThemeSetting, MessageKey> = {
    dark: 'settings.theme.dark',
    light: 'settings.theme.light',
    system: 'settings.theme.system',
  };

  let content: HTMLElement | null = $state(null);
  let persisted = $derived(app.info?.storage === 'database');
  let current = $derived(defaultProfile(app.profiles, settings.defaultProfile));

  async function openLogs(): Promise<void> {
    try {
      const result = await api.openLogsFolder();
      if (result.status === 'error')
        notices.push('error', t('project.error.reveal', { message: result.error.message }));
    } catch (e) {
      notices.push('error', t('project.error.reveal', { message: String(e) }));
    }
  }

  function renameFromSettings(id: string): void {
    ui.sidebarOpen = true;
    ui.closeSettings();
    ui.renaming = id;
  }
</script>

{#snippet heading(title: string, body?: string)}
  <header class="mb-5">
    <h2 class="text-[18px] leading-7 font-semibold text-foreground">{title}</h2>
    {#if body}<p class="mt-1 max-w-[520px] text-[13px] leading-5 text-muted-foreground">{body}</p>{/if}
  </header>
{/snippet}

{#snippet swatch(theme: ThemeSetting)}
  <span class="relative block h-[68px] overflow-hidden rounded-lg border border-border" aria-hidden="true">
    {#if theme === 'system'}
      <span class="absolute inset-0 [clip-path:polygon(0_0,100%_0,0_100%)]">{@render mini('dark')}</span>
      <span class="absolute inset-0 [clip-path:polygon(100%_0,100%_100%,0_100%)]">
        {@render mini('light')}
      </span>
    {:else}
      {@render mini(theme)}
    {/if}
  </span>
{/snippet}

{#snippet mini(theme: 'dark' | 'light')}
  <span class={cn('absolute inset-0 flex', theme === 'dark' ? 'bg-black' : 'bg-white')}>
    <span
      class={cn(
        'w-[30%] border-r',
        theme === 'dark' ? 'border-white/8 bg-[#0a0a0a]' : 'border-black/8 bg-[#f7f7f7]',
      )}
    >
      <span class={cn('mx-2 mt-2.5 block h-1 rounded-full', theme === 'dark' ? 'bg-white/20' : 'bg-black/15')}
      ></span>
      <span
        class={cn(
          'mx-2 mt-1.5 block h-1 w-2/3 rounded-full',
          theme === 'dark' ? 'bg-white/12' : 'bg-black/10',
        )}
      ></span>
    </span>
    <span class="flex flex-1 flex-col items-center justify-center gap-1.5 px-3">
      <span class={cn('block h-1 w-1/2 rounded-full', theme === 'dark' ? 'bg-white/30' : 'bg-black/25')}
      ></span>
      <span
        class={cn(
          'flex h-4 w-full items-center justify-end rounded-[5px] border px-0.5',
          theme === 'dark' ? 'border-white/10 bg-[#0f0f0f]' : 'border-black/10 bg-white',
        )}
      >
        <span class={cn('size-2.5 rounded-full', theme === 'dark' ? 'bg-white' : 'bg-black')}></span>
      </span>
    </span>
  </span>
{/snippet}

<Dialog.Root bind:open={ui.settingsOpen}>
  <Dialog.Portal>
    <Dialog.Overlay />
    <DialogPrimitive.Content
      bind:ref={content}
      onOpenAutoFocus={(event) => {
        // Focus the dialog itself, not the first section button (no stray focus ring).
        event.preventDefault();
        content?.focus();
      }}
      class="fixed top-1/2 left-1/2 z-50 flex h-[min(600px,calc(100vh-88px))] w-[min(880px,calc(100vw-48px))] -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-xl border border-border-strong bg-card text-card-foreground shadow-popover outline-none data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-[0.98] data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-[0.98] duration-150"
    >
      <nav
        aria-label={t('settings.sections')}
        class="flex w-52 shrink-0 flex-col gap-px border-r border-border bg-sidebar p-2"
      >
        <DialogPrimitive.Title class="px-2 pt-2 pb-3 text-[15px] font-semibold text-foreground">
          {t('settings.title')}
        </DialogPrimitive.Title>
        {#each SETTINGS_SECTIONS as name (name)}
          {@const Icon = section[name].icon}
          <button
            type="button"
            aria-current={ui.section === name ? 'page' : undefined}
            class={cn(
              'flex h-8 items-center gap-2.5 rounded-md px-2 text-left text-[13px] text-body transition-colors duration-150 hover:bg-hover hover:text-foreground',
              ui.section === name && 'bg-selected text-foreground',
            )}
            onclick={() => (ui.section = name)}
          >
            <Icon class="size-4 text-muted-foreground" />
            {t(section[name].label)}
          </button>
        {/each}
      </nav>

      <div class="relative min-w-0 flex-1 overflow-y-auto px-9 pt-8 pb-10">
        <DialogPrimitive.Close>
          {#snippet child({ props })}
            <IconButton {...props} label={t('settings.close')} class="absolute top-3 right-3">
              <X />
            </IconButton>
          {/snippet}
        </DialogPrimitive.Close>

        {#if ui.section === 'general'}
          {@render heading(t('settings.general'))}
          <fieldset>
            <legend class="mb-1 text-[13px] font-medium text-foreground">{t('settings.theme')}</legend>
            <p class="mb-3 text-[12.5px] text-muted-foreground">{t('settings.themeHint')}</p>
            <div class="grid max-w-[520px] grid-cols-3 gap-3">
              {#each THEMES as theme (theme)}
                <label
                  class={cn(
                    'group cursor-default rounded-xl border border-border p-1.5 transition-colors duration-150 hover:border-border-strong has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring',
                    settings.theme === theme && 'border-foreground/60 hover:border-foreground/60',
                  )}
                >
                  <input
                    type="radio"
                    name="theme"
                    class="sr-only"
                    value={theme}
                    checked={settings.theme === theme}
                    onchange={() => void settings.setTheme(theme)}
                  />
                  {@render swatch(theme)}
                  <span class="flex items-center gap-2 px-1 pt-2 pb-0.5 text-[13px] text-foreground">
                    <span
                      class={cn(
                        'grid size-3.5 place-items-center rounded-full border border-border-strong',
                        settings.theme === theme && 'border-foreground',
                      )}
                    >
                      {#if settings.theme === theme}<span class="size-1.5 rounded-full bg-foreground"
                        ></span>{/if}
                    </span>
                    {t(themeLabel[theme])}
                  </span>
                </label>
              {/each}
            </div>
          </fieldset>
          <p class="mt-6 text-[12.5px] text-faint">
            {persisted ? t('settings.saved') : t('settings.notPersisted')}
          </p>
        {:else if ui.section === 'accounts'}
          {@render heading(t('settings.accounts'), t('settings.accounts.body'))}
          {#if app.profiles.length > 0}
            <ul class="mb-4 divide-y divide-border overflow-hidden rounded-xl border border-border">
              {#each app.profiles as profile (profile.id)}
                <li class="flex items-center gap-3 px-3.5 py-3">
                  <ProfileAvatar label={profile.label} color={profile.color} size={28} />
                  <div class="min-w-0 flex-1">
                    <p class="truncate text-[13px] font-medium text-foreground">{profile.label}</p>
                    <p class="truncate text-[12px] text-muted-foreground">
                      {loginState(profile) === 'signedIn' ? t('account.signedIn') : t('account.notSignedIn')}
                    </p>
                  </div>
                  {#if current?.id === profile.id}
                    <span
                      class="rounded-full border border-border px-2 py-0.5 text-[11.5px] text-muted-foreground"
                    >
                      {t('settings.accounts.default')}
                    </span>
                  {/if}
                </li>
              {/each}
            </ul>
          {:else}
            <p
              class="mb-4 rounded-xl border border-dashed border-border-strong px-4 py-6 text-center text-[13px] text-muted-foreground"
            >
              {t('settings.accounts.empty')}
            </p>
          {/if}
          <div class="flex items-center gap-3">
            <Tooltip.Root>
              <Tooltip.Trigger>
                {#snippet child({ props })}
                  <Button {...props} aria-disabled="true" variant="outline">{t('account.add')}</Button>
                {/snippet}
              </Tooltip.Trigger>
              <Tooltip.Content side="top">{t('settings.accounts.addNote')}</Tooltip.Content>
            </Tooltip.Root>
            <p class="text-[12.5px] text-faint">{t('settings.accounts.addNote')}</p>
          </div>
        {:else if ui.section === 'projects'}
          {@render heading(t('settings.projects'), t('settings.projects.body'))}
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
        {:else if ui.section === 'commandLine'}
          {@render heading(t('settings.commandLine'), t('settings.cli.body'))}
          <div class="flex items-start gap-3 rounded-xl border border-border px-4 py-3.5">
            <SquareTerminal class="mt-0.5 size-4 shrink-0 text-muted-foreground" />
            <div>
              <p class="text-[13px] font-medium text-foreground">{t('settings.cli.status')}</p>
              <p class="mt-0.5 text-[12.5px] leading-5 text-muted-foreground">
                {t('settings.cli.statusNote')}
              </p>
            </div>
          </div>
        {:else}
          <div class="mb-6 flex items-center gap-4" style:--mark-whorl="var(--card)">
            <span class="grid size-14 place-items-center rounded-2xl border border-border bg-hover">
              <Mark size={30} />
            </span>
            <div>
              <h2 class="text-[18px] leading-7 font-semibold text-foreground">{t('app.name')}</h2>
              <p class="text-[13px] text-muted-foreground">{t('about.tagline')}</p>
            </div>
          </div>
          {#if app.info}
            <dl class="mb-6 grid grid-cols-[max-content_minmax(0,1fr)] gap-x-6 gap-y-2 text-[13px]">
              <dt class="text-muted-foreground">{t('about.version')}</dt>
              <dd class="font-mono text-[12.5px] text-foreground select-text">{app.info.version}</dd>
              <dt class="text-muted-foreground">{t('about.build')}</dt>
              <dd class="font-mono text-[12.5px] text-foreground select-text">
                {app.info.build.target} · {app.info.build.profile} · Tauri {app.info.build.tauriVersion}
              </dd>
              <dt class="text-muted-foreground">{t('about.webview')}</dt>
              <dd class="font-mono text-[12.5px] text-foreground select-text">
                {app.info.build.webviewVersion ?? t('about.unknown')}
              </dd>
              <dt class="text-muted-foreground">{t('about.dataFolder')}</dt>
              <dd class="font-mono text-[12.5px] break-all text-foreground select-text">
                {app.info.dataRoot}
              </dd>
              <dt class="text-muted-foreground">{t('about.storage')}</dt>
              <dd class="text-foreground">
                {app.info.storage === 'database' ? t('about.storage.database') : t('about.storage.memory')}
              </dd>
            </dl>
          {/if}
          <p
            class="mb-5 max-w-[560px] rounded-xl border border-border bg-hover px-4 py-3 text-[12.5px] leading-5 text-body select-text"
          >
            {t('about.notice')}
          </p>
          <p class="mb-1 text-[12.5px] text-muted-foreground">
            {t('about.builtWith')}
            <ExternalLink href="https://tauri.app/" label="Tauri" />,
            <ExternalLink href="https://svelte.dev/" label="Svelte" />.
          </p>
          <p class="mb-6 text-[12.5px] text-muted-foreground">{t('about.license')}</p>
          <Button variant="outline" onclick={() => void openLogs()}>
            <FolderOpen />
            {t('about.openLogs')}
          </Button>
        {/if}
      </div>
    </DialogPrimitive.Content>
  </Dialog.Portal>
</Dialog.Root>
