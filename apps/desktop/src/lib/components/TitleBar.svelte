<script lang="ts">
  // The custom title bar of the frameless window (docs/design/ui-v2.md 2.1) and, since W3-13
  // phase B, the window's one tab strip (docs/design/ide-layout.md §3): the brand zone, the
  // project's tabs with the chat first, a gap that always drags the window, then search, the
  // badges (./titlebar/slots.ts), the context panel's toggle and the window controls. The
  // whole bar is a drag region (Tauri's data-tauri-drag-region="deep"): buttons and tabs opt
  // out on their own, and double-clicking free space toggles maximize.
  import PanelLeft from '@lucide/svelte/icons/panel-left';
  import PanelRight from '@lucide/svelte/icons/panel-right';
  import Plus from '@lucide/svelte/icons/plus';
  import Search from '@lucide/svelte/icons/search';
  import * as Tooltip from '$lib/components/ui/tooltip/index.js';
  import { i18n } from '$lib/i18n/index.svelte';
  import { SHORTCUT_KEYS } from '$lib/keys';
  import { app, cli, ui, win } from '$lib/stores';
  import { cn } from '$lib/utils';
  import type { Slot } from '$lib/slots';
  import IconButton from './IconButton.svelte';
  import Mark from './Mark.svelte';
  import { TITLEBAR_BADGES } from './titlebar/slots';
  import WindowControls from './WindowControls.svelte';
  import TabStrip from './layout/TabStrip.svelte';

  let { badges = TITLEBAR_BADGES }: { badges?: Slot } = $props();
  const t = i18n.t;

  let chat = $derived(ui.chatId ? app.chat(ui.chatId) : undefined);
  /** The project in view: the chat's, else the home composer's. */
  let projectId = $derived(chat?.session.projectId ?? ui.composerProjectId);
  let dim = $derived(!win.focused);
</script>

<header data-tauri-drag-region="deep" class="relative z-bar flex h-11 shrink-0 items-stretch surface-ground">
  <div
    class={cn(
      'flex shrink-0 items-center gap-1.5 pr-3 pl-2 transition-[width,background-color]',
      ui.sidebarOpen && 'w-68 border-r border-line surface-side',
    )}
  >
    <IconButton
      label={ui.sidebarOpen ? t('titlebar.hideSidebar') : t('titlebar.showSidebar')}
      keys={SHORTCUT_KEYS.sidebar}
      onclick={() => (ui.sidebarOpen = !ui.sidebarOpen)}
    >
      <PanelLeft />
    </IconButton>
    <div class={cn('ml-1 flex min-w-0 items-center gap-2 transition-opacity', dim && 'opacity-50')}>
      <Mark size={15} />
      <span class="text-base font-semibold text-fg">{t('app.brand')}</span>
      {#if app.info?.debug}
        <Tooltip.Root>
          <Tooltip.Trigger>
            {#snippet child({ props })}
              <!-- Focusable so keyboard users reach its tooltip (the version). -->
              <button
                type="button"
                {...props}
                class="rounded-xs px-1 text-caption leading-4 font-semibold text-faint ring-1 ring-line-strong"
              >
                {t('app.dev')}
              </button>
            {/snippet}
          </Tooltip.Trigger>
          <Tooltip.Content side="bottom">
            {t('app.devTooltip', { version: app.info.version })}
            {#if cli.info}
              <span class="text-muted">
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

  <div class="flex min-w-0 flex-1 items-center pl-2">
    <TabStrip />
    <IconButton
      label={t('layout.tab.newChat')}
      keys={SHORTCUT_KEYS.newChat}
      size="icon-xs"
      class="ml-0.5 shrink-0 text-faint"
      onclick={() => ui.newChat(projectId)}
    >
      <Plus />
    </IconButton>
    <!-- Always free for dragging the window, however many tabs are open (ide-layout.md 3.3). -->
    <div class="h-full min-w-14 flex-1" aria-hidden="true" data-drag-gap></div>

    <div class="flex h-full shrink-0 items-center">
      <div class="flex items-center gap-0.5 pr-2">
        <IconButton
          label={t('titlebar.searchLabel')}
          keys={SHORTCUT_KEYS.palette}
          onclick={() => ui.openPalette()}
        >
          <Search />
        </IconButton>
        {#each badges as badge (badge.id)}
          <badge.component />
        {/each}
        {#if projectId}
          <IconButton
            label={ui.panelOpen ? t('titlebar.hidePanel') : t('titlebar.showPanel')}
            keys={SHORTCUT_KEYS.panel}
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
