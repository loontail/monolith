<script lang="ts">
  // The custom title bar of the frameless window (docs/design/ui-v2.md 2.1). The whole bar
  // is a drag region (Tauri's data-tauri-drag-region="deep"; buttons opt out on their own)
  // and double-clicking it toggles maximize. Badges right of the search box come from the
  // title-bar slot (./titlebar/slots.ts).
  import PanelLeft from '@lucide/svelte/icons/panel-left';
  import PanelRight from '@lucide/svelte/icons/panel-right';
  import Search from '@lucide/svelte/icons/search';
  import * as Tooltip from '$lib/components/ui/tooltip/index.js';
  import { i18n } from '$lib/i18n/index.svelte';
  import { SHORTCUT_KEYS } from '$lib/keys';
  import { app, cli, ui, win } from '$lib/stores';
  import { cn } from '$lib/utils';
  import type { Slot } from '$lib/slots';
  import IconButton from './IconButton.svelte';
  import Mark from './Mark.svelte';
  import Shortcut from './Shortcut.svelte';
  import { TITLEBAR_BADGES } from './titlebar/slots';
  import WindowControls from './WindowControls.svelte';

  let { badges = TITLEBAR_BADGES }: { badges?: Slot } = $props();
  const t = i18n.t;

  let chat = $derived(ui.chatId ? app.chat(ui.chatId) : undefined);
  let project = $derived(chat ? app.project(chat.session.projectId) : undefined);
  let dim = $derived(!win.focused);
</script>

<header
  data-tauri-drag-region="deep"
  class="relative z-20 flex h-[var(--titlebar-h)] shrink-0 items-stretch bg-background"
>
  <div
    class={cn(
      'flex shrink-0 items-center gap-1.5 pr-3 pl-2 transition-[width,background-color] duration-200 ease-standard',
      ui.sidebarOpen && 'w-[var(--sidebar-w)] border-r border-border bg-sidebar',
    )}
  >
    <IconButton
      label={ui.sidebarOpen ? t('titlebar.hideSidebar') : t('titlebar.showSidebar')}
      keys={SHORTCUT_KEYS.sidebar}
      onclick={() => (ui.sidebarOpen = !ui.sidebarOpen)}
    >
      <PanelLeft />
    </IconButton>
    <div
      class={cn('ml-1 flex min-w-0 items-center gap-2 transition-opacity duration-200', dim && 'opacity-50')}
      style:--mark-whorl={ui.sidebarOpen ? 'var(--sidebar)' : 'var(--background)'}
    >
      <Mark size={15} />
      <span class="eyebrow mt-px text-muted-foreground">{t('app.brand')}</span>
      {#if app.info?.debug}
        <Tooltip.Root>
          <Tooltip.Trigger>
            {#snippet child({ props })}
              <!-- Focusable so keyboard users reach its tooltip (the version). -->
              <button
                type="button"
                {...props}
                class="rounded-[4px] px-1 py-px text-[9.5px] leading-[14px] font-semibold tracking-[0.08em] text-faint ring-1 ring-border-strong"
              >
                {t('app.dev')}
              </button>
            {/snippet}
          </Tooltip.Trigger>
          <Tooltip.Content side="bottom">
            {t('app.devTooltip', { version: app.info.version })}
            {#if cli.info}
              <span class="text-muted-foreground">
                · {cli.info.version
                  ? t('app.devTooltipCli', { version: cli.info.version })
                  : t('app.devTooltipNoCli')}
              </span>
            {/if}
          </Tooltip.Content>
        </Tooltip.Root>
      {/if}
    </div>
  </div>

  <div class="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto_minmax(max-content,1fr)] items-center gap-3">
    <nav
      aria-label={t('titlebar.breadcrumb')}
      class={cn(
        'flex min-w-0 items-center gap-1.5 pl-4 text-[13px] transition-opacity duration-200',
        dim && 'opacity-50',
      )}
    >
      {#if chat}
        <span class="max-w-[40%] shrink-0 truncate text-muted-foreground">{project?.name ?? ''}</span>
        <span class="text-faint" aria-hidden="true">/</span>
        <span class="min-w-0 truncate font-medium text-foreground" aria-current="page">
          {chat.session.title}
        </span>
      {/if}
    </nav>

    <button
      type="button"
      class="group flex h-7 w-[clamp(150px,28vw,400px)] items-center gap-2 rounded-md border border-border bg-hover pr-1 pl-2.5 text-left text-[12.5px] text-faint transition-colors duration-150 hover:border-border-strong hover:text-muted-foreground"
      aria-label={t('titlebar.searchLabel')}
      onclick={() => ui.openPalette()}
    >
      <Search class="size-3.5" />
      <span class="flex-1 truncate">{t('titlebar.search')}</span>
      <Shortcut keys={SHORTCUT_KEYS.palette} />
    </button>

    <div class="flex h-full min-w-0 items-center justify-end">
      <div class="flex items-center gap-0.5 pr-2">
        {#each badges as badge (badge.id)}
          <badge.component />
        {/each}
        {#if chat}
          <IconButton
            label={ui.panelOpen ? t('titlebar.hidePanel') : t('titlebar.showPanel')}
            aria-pressed={ui.panelOpen}
            onclick={() => (ui.panelOpen = !ui.panelOpen)}
          >
            <PanelRight />
          </IconButton>
        {/if}
      </div>
      <WindowControls />
    </div>
  </div>
</header>
