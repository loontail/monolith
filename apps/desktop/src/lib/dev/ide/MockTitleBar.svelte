<script lang="ts">
  // DEV ONLY (W3-13 phase A2, docs/design/ide-layout.md §3). The title bar as the window's
  // one tab strip: no breadcrumb and no search box; the chat is the pinned first tab, file,
  // diff and repo tabs follow browser-style (MockTabs). The left zone, the badges, the panel
  // toggle and the window controls are today's. Drag: the header stays
  // `data-tauri-drag-region="deep"`, every tab is role="tab" (Tauri treats it as clickable),
  // and a spacer of at least 56 px after the strip always stays free for dragging.
  import PanelLeft from '@lucide/svelte/icons/panel-left';
  import PanelRight from '@lucide/svelte/icons/panel-right';
  import Search from '@lucide/svelte/icons/search';
  import IconButton from '$lib/components/IconButton.svelte';
  import Mark from '$lib/components/Mark.svelte';
  import WindowControls from '$lib/components/WindowControls.svelte';
  import { TITLEBAR_BADGES } from '$lib/components/titlebar/slots';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { SessionListItem } from '$lib/ipc/client';
  import { SHORTCUT_KEYS } from '$lib/keys';
  import { app, ui, win } from '$lib/stores';
  import { cn } from '$lib/utils';
  import MockTabs from './MockTabs.svelte';
  import type { IdeScene } from './scene.svelte';

  let { scene, chat }: { scene: IdeScene; chat: SessionListItem | undefined } = $props();
  const t = i18n.t;
  let dim = $derived(!win.focused);
</script>

<header
  data-tauri-drag-region="deep"
  class="relative z-20 flex h-[var(--titlebar-h)] shrink-0 items-stretch bg-background"
>
  <div
    class={cn(
      'flex shrink-0 items-center gap-1.5 pr-3 pl-2',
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
      class={cn('ml-1 flex min-w-0 items-center gap-2', dim && 'opacity-50')}
      style:--mark-whorl={ui.sidebarOpen ? 'var(--sidebar)' : 'var(--background)'}
    >
      <Mark size={15} />
      <span class="eyebrow mt-px text-muted-foreground">{t('app.brand')}</span>
      {#if app.info?.debug}
        <span
          class="rounded-[4px] px-1 py-px text-[9.5px] leading-[14px] font-semibold tracking-[0.08em] text-faint ring-1 ring-border-strong"
        >
          {t('app.dev')}
        </span>
      {/if}
    </div>
  </div>

  <div class="flex min-w-0 flex-1 items-center pl-2">
    <MockTabs tabs={scene.tabs} active={scene.active} {chat} overflow={scene.overflow} />
    <!-- Always free for dragging the window, however many tabs are open. -->
    <div class="h-full min-w-14 flex-1" aria-hidden="true"></div>

    <div class="flex h-full shrink-0 items-center">
      <div class="flex items-center gap-0.5 pr-2">
        <IconButton
          label={t('titlebar.searchLabel')}
          keys={SHORTCUT_KEYS.palette}
          onclick={() => ui.openPalette()}
        >
          <Search />
        </IconButton>
        {#each TITLEBAR_BADGES as badge (badge.id)}
          <badge.component />
        {/each}
        <IconButton
          label={ui.panelOpen ? t('titlebar.hidePanel') : t('titlebar.showPanel')}
          aria-pressed={ui.panelOpen}
          onclick={() => (ui.panelOpen = !ui.panelOpen)}
        >
          <PanelRight />
        </IconButton>
      </div>
      <WindowControls />
    </div>
  </div>
</header>
