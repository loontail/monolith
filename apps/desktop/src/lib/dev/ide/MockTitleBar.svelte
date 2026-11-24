<script lang="ts">
  // DEV ONLY (W3-13 phase A, docs/design/ide-layout.md §3). The title bar as the window's
  // one tab strip, as the user asked on 2026-11-24: the breadcrumb and the search box are
  // gone, the chat sits in the title bar as its first tab, and file, diff and git tabs follow
  // browser-style. The left zone (sidebar toggle and brand), the badges, the panel toggle and
  // the window controls are today's. Drag: the header stays `data-tauri-drag-region="deep"`;
  // every tab is role="tab", which Tauri's drag script treats as clickable (no window drag
  // on a tab), and a fixed gap after the strip always stays free for dragging. Static tabs.
  import Bot from '@lucide/svelte/icons/bot';
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import FileCode from '@lucide/svelte/icons/file-code';
  import GitCompare from '@lucide/svelte/icons/git-compare';
  import GitGraph from '@lucide/svelte/icons/git-graph';
  import PanelLeft from '@lucide/svelte/icons/panel-left';
  import PanelRight from '@lucide/svelte/icons/panel-right';
  import Plus from '@lucide/svelte/icons/plus';
  import Search from '@lucide/svelte/icons/search';
  import X from '@lucide/svelte/icons/x';
  import { rowState } from '$lib/chats';
  import IconButton from '$lib/components/IconButton.svelte';
  import Mark from '$lib/components/Mark.svelte';
  import StateIcon from '$lib/components/StateIcon.svelte';
  import WindowControls from '$lib/components/WindowControls.svelte';
  import { TITLEBAR_BADGES } from '$lib/components/titlebar/slots';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { SessionListItem } from '$lib/ipc/client';
  import { SHORTCUT_KEYS } from '$lib/keys';
  import { app, ui, win } from '$lib/stores';
  import { cn } from '$lib/utils';
  import type { IdeScene, MockTab } from './scene.svelte';

  let { scene, chat }: { scene: IdeScene; chat: SessionListItem | undefined } = $props();
  const t = i18n.t;

  const ICONS = { file: FileCode, diff: GitCompare, git: GitGraph } as const;
  let dim = $derived(!win.focused);
  let activeId = $derived(scene.shown[scene.focused]);
  let pair = $derived(scene.shown.length === 2 ? scene.shown : null);

  function titleOf(tab: MockTab): string {
    return tab.kind === 'chat' ? (chat?.session.title ?? 'New chat') : tab.title;
  }

  /** The tabs in order, with a split pair grouped as one entry. */
  let entries = $derived.by((): MockTab[][] => {
    const out: MockTab[][] = [];
    for (const tab of scene.tabs) {
      const last = out.at(-1);
      if (pair && pair.includes(tab.id) && last?.some((x) => pair.includes(x.id))) last.push(tab);
      else out.push([tab]);
    }
    return out;
  });
</script>

{#snippet tabView(tab: MockTab, inPair: boolean)}
  {@const active = tab.id === activeId}
  {@const onScreen = scene.shown.includes(tab.id)}
  <div
    role="tab"
    aria-selected={active}
    tabindex={active ? 0 : -1}
    title={tab.kind === 'chat'
      ? `${chat?.session.title ?? ''} · ${chat ? (app.project(chat.session.projectId)?.name ?? '') : ''}`
      : tab.title}
    class={cn(
      'flex h-8 items-center gap-1.5 rounded-lg pr-1.5 pl-2.5 text-[12.5px] font-medium whitespace-nowrap text-muted-foreground',
      tab.kind === 'chat'
        ? cn('min-w-[120px] shrink', scene.tabs.length === 1 ? 'max-w-[420px]' : 'max-w-[260px]')
        : 'max-w-[200px] min-w-[96px] shrink-[0.3]',
      inPair && 'h-7 rounded-md',
      active && 'bg-selected text-foreground',
      !active && onScreen && 'bg-hover text-body',
    )}
  >
    {#if tab.kind === 'chat'}
      {#if chat}<StateIcon state={rowState(chat)} />{/if}
    {:else}
      {@const Icon = ICONS[tab.kind]}
      <Icon class="size-3.5 shrink-0 text-faint" />
    {/if}
    <span class={cn('min-w-0 truncate', tab.preview && 'italic')}>{titleOf(tab)}</span>
    {#if tab.hint}<span class="shrink-0 text-[11.5px] font-normal text-faint">{tab.hint}</span>{/if}
    {#if tab.kind === 'chat'}
      <!-- The chat tab is pinned: no close button. Its menu holds today's chat-header menu
           (Rename, Stop, worktree items, Session details). -->
      <span
        class={cn('grid size-5 shrink-0 place-items-center rounded-md text-faint', !active && 'opacity-0')}
      >
        <ChevronDown class="size-3.5" />
      </span>
    {:else}
      {#if tab.agent}
        <span title="Changed by a chat, not reviewed" class="grid size-4 shrink-0 place-items-center">
          <Bot class="size-3 text-muted-foreground" />
        </span>
      {/if}
      {#if tab.dirty}
        <span class="grid size-4 shrink-0 place-items-center" title="Unsaved changes">
          <span class="size-[7px] rounded-full bg-foreground/80"></span>
        </span>
      {:else}
        <span class={cn('grid size-4 shrink-0 place-items-center text-faint', !active && 'opacity-0')}>
          <X class="size-3" />
        </span>
      {/if}
    {/if}
  </div>
{/snippet}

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

  <div class="flex min-w-0 flex-1 items-center">
    <div class="flex min-w-0 items-center gap-1 overflow-hidden pl-2" role="tablist" aria-label="Open tabs">
      {#each entries as entry, i (entry[0]?.id)}
        {#if i === 1 && scene.tabs[0]?.kind === 'chat'}
          <span class="mx-0.5 h-4 w-px shrink-0 bg-border-strong" aria-hidden="true"></span>
        {/if}
        {#if entry.length > 1}
          <!-- A split pair: the two tabs on screen side by side, joined (Edge's split screen). -->
          <div
            class="flex h-8 min-w-0 shrink items-center gap-0.5 rounded-lg px-0.5 ring-1 ring-border-strong"
            title="Split: both tabs on screen"
          >
            {#each entry as tab (tab.id)}
              {@render tabView(tab, true)}
            {/each}
          </div>
        {:else if entry[0]}
          {@render tabView(entry[0], false)}
        {/if}
      {/each}
      {#if scene.overflow}
        <span
          class="flex h-7 shrink-0 items-center gap-1 rounded-md px-2 text-[12px] text-muted-foreground ring-1 ring-border"
          title="{scene.overflow} more tabs"
        >
          +{scene.overflow}<ChevronDown class="size-3" />
        </span>
      {/if}
    </div>
    <span
      class="ml-1 grid size-7 shrink-0 place-items-center rounded-md text-faint"
      title="New tab: chat, file, browser"
    >
      <Plus class="size-4" />
    </span>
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
