<script lang="ts">
  // The custom title bar of the frameless window and the window's one tab strip (SH-2 draws
  // the new one): the brand zone, the tabs with the chat first, a gap that always drags the
  // window, then search, the badges (./titlebar/slots.ts), the right panel's toggle and the
  // window controls. The whole bar is a drag region (Tauri's data-tauri-drag-region="deep"):
  // buttons and tabs opt out on their own, and double-clicking free space toggles maximize.
  import PanelLeft from '@lucide/svelte/icons/panel-left';
  import PanelRight from '@lucide/svelte/icons/panel-right';
  import Plus from '@lucide/svelte/icons/plus';
  import Search from '@lucide/svelte/icons/search';
  import * as Tooltip from '$lib/components/ui/tooltip/index.js';
  import { i18n } from '$lib/i18n/index.svelte';
  import { hasPanels } from '$lib/layout/strip';
  import { app, cli, keymap, layout, ui, win } from '$lib/stores';
  import { cn } from '$lib/utils';
  import type { Slot } from '$lib/slots';
  import IconButton from './IconButton.svelte';
  import Mark from './Mark.svelte';
  import { TITLEBAR_BADGES } from './titlebar/slots';
  import WindowControls from './WindowControls.svelte';
  import TabStrip from './layout/TabStrip.svelte';

  let { badges = TITLEBAR_BADGES }: { badges?: Slot } = $props();
  const t = i18n.t;

  let dim = $derived(!win.focused);
</script>

<header
  data-tauri-drag-region="deep"
  class="relative z-bar flex h-11 shrink-0 items-stretch surface-ground"
  data-measure="title-bar"
>
  <div
    class={cn(
      'flex shrink-0 items-center gap-1.5 pr-3 pl-2 transition-[width,background-color]',
      layout.sideBar && 'w-68 border-r border-line surface-side',
    )}
    data-measure={layout.sideBar ? 'title-left' : undefined}
  >
    <IconButton
      label={layout.sideBar ? t('titlebar.hideSidebar') : t('titlebar.showSidebar')}
      keys={keymap.caps('leftSide')}
      onclick={() => layout.setSideBar(!layout.sideBar)}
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
      keys={keymap.caps('newChat')}
      size="icon-xs"
      class="ml-0.5 shrink-0 text-faint"
      onclick={() => ui.newChat(layout.projectId)}
    >
      <Plus />
    </IconButton>
    <!-- Always free for dragging the window, however many tabs are open (ide-layout.md 3.3). -->
    <div class="h-full min-w-14 flex-1" aria-hidden="true" data-drag-gap></div>

    <div class="flex h-full shrink-0 items-center">
      <div class="flex items-center gap-0.5 pr-2">
        <IconButton
          label={t('titlebar.searchLabel')}
          keys={keymap.caps('search')}
          onclick={() => ui.openSearch()}
        >
          <Search />
        </IconButton>
        {#each badges as badge (badge.id)}
          <badge.component />
        {/each}
        {#if hasPanels(layout.active.kind)}
          <IconButton
            label={layout.panel ? t('titlebar.hidePanel') : t('titlebar.showPanel')}
            keys={keymap.caps('rightSide')}
            aria-pressed={layout.panel !== null}
            onclick={() => layout.toggleLastPanel()}
          >
            <PanelRight />
          </IconButton>
        {/if}
      </div>
      <WindowControls />
    </div>
  </div>
</header>
