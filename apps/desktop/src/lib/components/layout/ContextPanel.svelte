<script lang="ts">
  // The right context panel (W3-13 phase B, docs/design/ide-layout.md §5): two stacked
  // sections. "Chat" holds what belongs to the chat in view (PANEL_TABS: Activity, Changes,
  // Todos, Usage, Plan, Folders, and what W3-02a and others register); the project's section
  // holds its Files, Git and Search (PROJECT_VIEWS). Each section folds to its 32 px header
  // (its chevron, or a click on its open tab); the divider between them and the panel's left
  // edge resize. Under 1100 px the panel floats over the centre (`overlay`).
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import Ellipsis from '@lucide/svelte/icons/ellipsis';
  import * as DropdownMenu from '$lib/components/ui/dropdown-menu/index.js';
  import { i18n } from '$lib/i18n/index.svelte';
  import { app, layout, sessions, ui } from '$lib/stores';
  import { CHAT_SHARE, PANEL_WIDTH } from '$lib/stores/layout.svelte';
  import { PANEL_TABS, PROJECT_VIEWS, type PanelTab, type ProjectView } from '$lib/stores/ui.svelte';
  import { cn } from '$lib/utils';
  import IconButton from '../IconButton.svelte';
  import { PANEL_TAB_VIEWS, shownTabs } from '../chat/panel/tabs';
  import PanelTabs from './PanelTabs.svelte';
  import { PROJECT_VIEW_COUNTS, PROJECT_VIEW_VIEWS, shownProjectViews } from './project-views';

  let { overlay = false, narrow = false }: { overlay?: boolean; narrow?: boolean } = $props();
  const t = i18n.t;

  let chat = $derived(ui.chatId ? app.chat(ui.chatId) : undefined);
  let live = $derived(chat ? sessions.get(chat.session.id) : undefined);
  let projectId = $derived(chat?.session.projectId ?? ui.composerProjectId);
  let project = $derived(projectId ? app.project(projectId) : undefined);
  let cwd = $derived(live?.init?.cwd ?? project?.path ?? null);
  let panel = $derived(layout.panel);

  let chatTabs = $derived(chat ? shownTabs(PANEL_TABS, live) : []);
  let chatView = $derived<PanelTab | null>(
    chatTabs.some((tab) => tab.id === ui.panelTab) ? ui.panelTab : (chatTabs[0]?.id ?? null),
  );
  let projectViews = $derived(shownProjectViews(PROJECT_VIEWS));
  let projectView = $derived<ProjectView | null>(
    projectViews.some((v) => v.id === panel.projectView) ? panel.projectView : (projectViews[0]?.id ?? null),
  );

  let chatOpen = $derived(!!chat && !panel.chatFolded);
  let projectOpen = $derived(!!project && !panel.projectFolded);
  let both = $derived(chatOpen && projectOpen);

  function pickChat(id: string): void {
    if (id === chatView && !panel.chatFolded) layout.patchPanel({ chatFolded: true });
    else {
      ui.panelTab = id as PanelTab;
      if (panel.chatFolded) layout.patchPanel({ chatFolded: false });
    }
  }

  function pickProject(id: string): void {
    if (id === projectView && !panel.projectFolded) layout.patchPanel({ projectFolded: true });
    else layout.patchPanel({ projectView: id as ProjectView, projectFolded: false });
  }

  // The panel's width, from its left edge (a drag, or the arrow keys on the handle).
  let aside: HTMLElement | undefined = $state();
  let widthDrag: { x: number; width: number } | null = null;
  let shown = $derived(narrow ? Math.min(layout.panelWidth, 300) : layout.panelWidth);

  function onWidthDown(event: PointerEvent): void {
    if (event.button !== 0) return;
    event.preventDefault();
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    widthDrag = { x: event.clientX, width: shown };
  }
  function onWidthMove(event: PointerEvent): void {
    if (widthDrag) layout.setPanelWidth(widthDrag.width + (widthDrag.x - event.clientX), false);
  }
  function onWidthUp(): void {
    if (!widthDrag) return;
    widthDrag = null;
    layout.setPanelWidth(layout.panelWidth);
  }
  function onWidthKey(event: KeyboardEvent): void {
    const step = event.shiftKey ? 48 : 16;
    if (event.key === 'ArrowLeft') layout.setPanelWidth(shown + step);
    else if (event.key === 'ArrowRight') layout.setPanelWidth(shown - step);
    else return;
    event.preventDefault();
  }

  // The divider between the sections.
  let shareDrag = false;
  function onShareDown(event: PointerEvent): void {
    if (event.button !== 0) return;
    event.preventDefault();
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    shareDrag = true;
  }
  function onShareMove(event: PointerEvent): void {
    if (!shareDrag || !aside) return;
    const box = aside.getBoundingClientRect();
    layout.patchPanel({ chatShare: (event.clientY - box.top) / Math.max(1, box.height) });
  }
  function onShareKey(event: KeyboardEvent): void {
    if (event.key === 'ArrowUp') layout.patchPanel({ chatShare: panel.chatShare - 0.05 });
    else if (event.key === 'ArrowDown') layout.patchPanel({ chatShare: panel.chatShare + 0.05 });
    else return;
    event.preventDefault();
  }

  // Esc closes the floating panel (it never reaches the chat behind it).
  function onkeydown(event: KeyboardEvent): void {
    if (overlay && event.key === 'Escape' && !event.defaultPrevented) {
      event.preventDefault();
      ui.panelOpen = false;
    }
  }
</script>

{#snippet header(
  name: string,
  items: { id: string; label: string; count?: number }[],
  active: string | null,
  folded: boolean,
  fold: () => void,
  select: (id: string) => void,
)}
  <div class="flex h-8 shrink-0 items-center gap-2 pr-1 pl-1.5">
    <button
      type="button"
      class="grid size-5 shrink-0 place-items-center rounded-[4px] text-faint hover:bg-hover hover:text-foreground"
      aria-label={t(folded ? 'layout.panel.unfold' : 'layout.panel.fold', { name })}
      aria-expanded={!folded}
      onclick={fold}
    >
      {#if folded}<ChevronRight class="size-3" />{:else}<ChevronDown class="size-3" />{/if}
    </button>
    <span class="eyebrow max-w-[96px] shrink-0 truncate text-faint" title={name}>{name}</span>
    <div class="ml-1 h-full min-w-0 flex-1">
      <PanelTabs {items} active={folded ? null : active} label={name} onselect={select} />
    </div>
    {#if items.length > 1}
      <DropdownMenu.Root>
        <DropdownMenu.Trigger>
          {#snippet child({ props })}
            <IconButton {...props} label={t('layout.panel.more')} size="icon-xs"><Ellipsis /></IconButton>
          {/snippet}
        </DropdownMenu.Trigger>
        <DropdownMenu.Content align="end" class="w-48">
          {#each items as item (item.id)}
            <DropdownMenu.Item onSelect={() => select(item.id)}>{item.label}</DropdownMenu.Item>
          {/each}
        </DropdownMenu.Content>
      </DropdownMenu.Root>
    {/if}
  </div>
{/snippet}

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<aside
  bind:this={aside}
  aria-label={t('layout.panel')}
  class={cn(
    'relative flex h-full shrink-0 flex-col bg-sidebar',
    overlay
      ? 'overflow-hidden rounded-xl border border-border-strong shadow-popover'
      : 'border-l border-border',
  )}
  style:width="{shown}px"
  data-context-panel
  data-own-esc
  {onkeydown}
>
  {#if !overlay}
    <!-- The left edge: drag it, or focus it and use the arrow keys. -->
    <button
      type="button"
      aria-label={t('layout.panel.resize')}
      title={`${shown} px (${PANEL_WIDTH.min}–${PANEL_WIDTH.max})`}
      class="absolute inset-y-0 -left-[3px] z-10 w-[6px] cursor-col-resize outline-none hover:bg-ring/40 focus-visible:bg-ring/60"
      onpointerdown={onWidthDown}
      onpointermove={onWidthMove}
      onpointerup={onWidthUp}
      onpointercancel={onWidthUp}
      ondblclick={() => layout.setPanelWidth(PANEL_WIDTH.default)}
      onkeydown={onWidthKey}
    ></button>
  {/if}

  {#if chat}
    <section
      aria-label={t('layout.panel.chat')}
      class={cn('flex min-h-0 flex-col', chatOpen && !both && 'flex-1', !chatOpen && 'shrink-0')}
      style:height={both ? `${panel.chatShare * 100}%` : undefined}
      data-panel-section="chat"
    >
      {@render header(
        t('layout.panel.chat'),
        chatTabs.map((tab) => ({ id: tab.id, label: t(tab.label) })),
        chatView,
        !chatOpen,
        () => layout.patchPanel({ chatFolded: chatOpen }),
        pickChat,
      )}
      {#if chatOpen && chatView}
        {@const View = PANEL_TAB_VIEWS[chatView]}
        <div class="flex min-h-0 flex-1 flex-col border-t border-border">
          <View session={live} {cwd} />
        </div>
      {/if}
    </section>
  {/if}

  {#if both}
    <button
      type="button"
      aria-label={t('layout.panel.divider')}
      class="relative z-10 -my-[3px] h-[6px] shrink-0 cursor-row-resize outline-none hover:bg-ring/40 focus-visible:bg-ring/60"
      onpointerdown={onShareDown}
      onpointermove={onShareMove}
      onpointerup={() => (shareDrag = false)}
      onpointercancel={() => (shareDrag = false)}
      ondblclick={() => layout.patchPanel({ chatShare: CHAT_SHARE.default })}
      onkeydown={onShareKey}
    ></button>
  {/if}

  {#if project && projectId}
    <section
      aria-label={project.name}
      class={cn(
        'flex min-h-0 flex-col',
        chat && 'border-t border-border',
        projectOpen ? 'flex-1' : 'shrink-0',
      )}
      data-panel-section="project"
    >
      {@render header(
        project.name,
        projectViews.map((v) => ({
          id: v.id,
          label: t(v.label),
          count: PROJECT_VIEW_COUNTS[v.id]?.(projectId),
        })),
        projectView,
        !projectOpen,
        () => layout.patchPanel({ projectFolded: projectOpen }),
        pickProject,
      )}
      {#if projectOpen && projectView}
        {@const View = PROJECT_VIEW_VIEWS[projectView]}
        <div class="flex min-h-0 flex-1 flex-col border-t border-border">
          <View {projectId} {chat} />
        </div>
      {/if}
    </section>
  {/if}
  {#if !chatOpen && !projectOpen}<div class="flex-1"></div>{/if}
</aside>
