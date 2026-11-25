<script lang="ts">
  // The one tab strip in the title bar's old chrome (SH-2 draws the new one): the chat first,
  // then the tabs the user opened, then New chat or Inbox while it shows. 28 px tabs, 12 px
  // text, the x only on the active tab and on hover. A preview tab is italic until kept (a
  // double click). Tabs that do not fit go into "+N". Drag a tab to move it; a middle click
  // closes it; a right click opens its menu. Every tab is role="tab": Tauri's drag script
  // never starts a window drag on one. A file tab with unsaved edits shows a 6 px dot in place
  // of its x (the x comes back on hover).
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import X from '@lucide/svelte/icons/x';
  import * as DropdownMenu from '$lib/components/ui/dropdown-menu/index.js';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { TabRef } from '$lib/layout/strip';
  import { app, layout, sessions } from '$lib/stores';
  import { cn } from '$lib/utils';
  import { files } from '$lib/workspace/files';
  import { TABS, tabTip, tabTitle } from '../shell/registry';
  import ChatTab from './ChatTab.svelte';

  const t = i18n.t;

  let set = $derived(layout.set);
  let strip: HTMLElement | undefined = $state();
  /** Tabs not fully in view (they are listed in "+N"). */
  let hidden = $state<string[]>([]);

  // Which tabs the strip clips: they go into the "+N" menu.
  $effect(() => {
    const root = strip;
    void set.tabs.length;
    if (!root) return;
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- the observer's own bookkeeping
    const seen = new Map<string, boolean>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const id = (entry.target as HTMLElement).dataset.tabId;
          if (id) seen.set(id, entry.intersectionRatio > 0.98);
        }
        hidden = set.tabs.map((tab) => tab.id).filter((id) => seen.get(id) === false);
      },
      { root, threshold: [0, 0.98, 1] },
    );
    for (const el of root.querySelectorAll<HTMLElement>('[data-tab-id]')) observer.observe(el);
    return () => observer.disconnect();
  });

  // The active tab scrolls into view.
  $effect(() => {
    const id = set.active;
    strip
      ?.querySelector<HTMLElement>(`[data-tab-id="${CSS.escape(id)}"]`)
      ?.scrollIntoView({ inline: 'nearest' });
  });

  // The right-click menu of a closable tab, anchored at it.
  let menuFor = $state<TabRef | null>(null);
  let menuAnchor = $state<HTMLElement | null>(null);
  let menuOpen = $state(false);

  function openMenu(tab: TabRef, element: HTMLElement): void {
    menuFor = tab;
    menuAnchor = element;
    menuOpen = true;
  }

  async function copyPath(tab: TabRef): Promise<void> {
    if (!tab.target) return;
    const sep = tab.target.base.endsWith('\\') ? '' : '\\';
    const path = tab.target.path
      ? `${tab.target.base}${sep}${tab.target.path.replaceAll('/', '\\')}`
      : tab.target.base;
    try {
      await navigator.clipboard.writeText(path);
    } catch {
      // No clipboard (tests, a denied permission): nothing to do.
    }
  }

  // Moving a tab: a press that travels 6 px starts it; the tab lands where the pointer is.
  let drag: { id: string; x: number; moved: boolean } | null = null;

  function onpointerdown(event: PointerEvent, tab: TabRef): void {
    if (event.button !== 0 || !layout.closable(tab.id)) return;
    drag = { id: tab.id, x: event.clientX, moved: false };
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  }

  function onpointermove(event: PointerEvent): void {
    if (!drag) return;
    if (!drag.moved && Math.abs(event.clientX - drag.x) < 6) return;
    drag.moved = true;
    const over = document
      .elementsFromPoint(event.clientX, event.clientY)
      .map((el) => (el as HTMLElement).closest<HTMLElement>('[data-tab-id]'))
      .find((el) => el && el.dataset.tabId !== drag?.id);
    const id = over?.dataset.tabId;
    if (!id) return;
    const index = set.tabs.findIndex((tab) => tab.id === id);
    if (index >= 0) layout.move(drag.id, index);
  }

  function onpointerup(event: PointerEvent): void {
    if (drag?.moved) event.preventDefault();
    drag = null;
  }

  function onwheel(event: WheelEvent): void {
    if (!strip || Math.abs(event.deltaY) < Math.abs(event.deltaX)) return;
    strip.scrollLeft += event.deltaY;
  }
</script>

<div
  bind:this={strip}
  role="tablist"
  aria-label={t('layout.tabs')}
  class="flex min-w-0 shrink items-center gap-0.5 overflow-hidden"
  {onwheel}
  data-tab-strip
>
  {#each set.tabs as tab, i (tab.id)}
    {@const active = tab.id === set.active}
    {#if i > 0 && tab.kind !== 'chat' && set.tabs[i - 1]?.kind === 'chat'}
      <span class="mx-1 h-3.5 w-px shrink-0 bg-line-strong" aria-hidden="true"></span>
    {/if}
    {#if tab.kind === 'chat'}
      {@const chatId = layout.chatId}
      <ChatTab
        {tab}
        chat={chatId ? app.chat(chatId) : undefined}
        session={chatId ? sessions.get(chatId) : undefined}
        {active}
        alone={set.tabs.length === 1}
        onactivate={() => layout.activate(tab.id)}
      />
    {:else}
      {@const Icon = TABS[tab.kind].icon(tab)}
      {@const mark = TABS[tab.kind].mark?.(tab) ?? null}
      {@const dirty = files.isDirty(tab.id)}
      {@const title = tabTitle(tab)}
      <div
        role="tab"
        tabindex={active ? 0 : -1}
        aria-selected={active}
        title={tabTip(tab) ?? undefined}
        class={cn(
          'group/tab flex h-7 max-w-[180px] min-w-[88px] shrink-[0.3] items-center gap-1.5 rounded-xs pr-1 pl-2 text-caption whitespace-nowrap text-muted outline-none hover:bg-hover hover:text-nav focus-visible:ring-1 focus-visible:ring-primary',
          active && 'bg-selected text-fg hover:bg-selected hover:text-fg',
        )}
        data-center-tab={tab.kind}
        data-tab-id={tab.id}
        data-tab-kind={tab.kind}
        data-tab-mark={mark ?? undefined}
        onclick={() => layout.activate(tab.id)}
        ondblclick={() => layout.keep(tab.id)}
        onkeydown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            layout.activate(tab.id);
          } else if (!layout.closable(tab.id)) return;
          else if ((e.key === 'F10' && e.shiftKey) || e.key === 'ContextMenu') {
            e.preventDefault();
            openMenu(tab, e.currentTarget as HTMLElement);
          }
        }}
        onauxclick={(e) => {
          if (e.button === 1) {
            e.preventDefault();
            layout.close(tab.id);
          }
        }}
        oncontextmenu={(e) => {
          e.preventDefault();
          if (layout.closable(tab.id)) openMenu(tab, e.currentTarget as HTMLElement);
        }}
        onpointerdown={(e) => onpointerdown(e, tab)}
        {onpointermove}
        {onpointerup}
        onpointercancel={onpointerup}
      >
        {#if mark === 'needsYou'}
          <span class="grid size-3 shrink-0 place-items-center" title={t('mark.needsYou')}>
            <span class="size-2 rounded-full bg-attention-fill"></span>
          </span>
        {:else}
          <Icon class="size-3 shrink-0 text-faint" />
        {/if}
        <span class={cn('min-w-0 truncate', tab.preview && 'pr-0.5 italic')}>{title}</span>
        {#if layout.closable(tab.id)}
          <button
            type="button"
            aria-label={dirty
              ? `${t('layout.tab.closeNamed', { name: title })} (${t('layout.tab.unsaved')})`
              : t('layout.tab.closeNamed', { name: title })}
            class={cn(
              'group/close relative grid size-4 shrink-0 place-items-center rounded-xs text-faint hover:bg-hover hover:text-fg focus-visible:opacity-100',
              !active && !dirty && 'opacity-0 group-hover/tab:opacity-100',
            )}
            data-tab-dirty={dirty || undefined}
            onpointerdown={(e) => e.stopPropagation()}
            onclick={(e) => {
              e.stopPropagation();
              layout.close(tab.id);
            }}
          >
            {#if dirty}
              <span class="size-1.5 rounded-full bg-fg/80 group-hover/tab:hidden" aria-hidden="true"></span>
              <X class="hidden size-3 group-hover/tab:block" />
            {:else}
              <X class="size-3" />
            {/if}
          </button>
        {/if}
      </div>
    {/if}
  {/each}
</div>

{#if hidden.length > 0}
  <DropdownMenu.Root>
    <DropdownMenu.Trigger>
      {#snippet child({ props })}
        <button
          type="button"
          {...props}
          class="ml-0.5 flex h-6 shrink-0 items-center gap-0.5 rounded-sm px-1.5 text-caption text-muted hover:bg-hover hover:text-fg"
          aria-label={t('layout.tab.more', { count: hidden.length })}
          data-tab-overflow
        >
          +{hidden.length}<ChevronDown class="size-3" />
        </button>
      {/snippet}
    </DropdownMenu.Trigger>
    <DropdownMenu.Content align="start" class="w-64">
      {#each set.tabs.filter((tab) => hidden.includes(tab.id)) as tab (tab.id)}
        {@const Icon = TABS[tab.kind].icon(tab)}
        <DropdownMenu.Item onSelect={() => layout.activate(tab.id)}>
          <Icon /><span class={cn('truncate', tab.preview && 'italic')}>{tabTitle(tab)}</span>
        </DropdownMenu.Item>
      {/each}
    </DropdownMenu.Content>
  </DropdownMenu.Root>
{/if}

<DropdownMenu.Root bind:open={menuOpen}>
  <DropdownMenu.Content customAnchor={menuAnchor} align="start" class="w-56">
    {#if menuFor}
      {@const tab = menuFor}
      <DropdownMenu.Item onSelect={() => layout.close(tab.id)}>{t('layout.tab.close')}</DropdownMenu.Item>
      <DropdownMenu.Item onSelect={() => layout.closeOthers(tab.id)}>
        {t('layout.tab.closeOthers')}
      </DropdownMenu.Item>
      <DropdownMenu.Item onSelect={() => layout.closeToRight(tab.id)}>
        {t('layout.tab.closeRight')}
      </DropdownMenu.Item>
      {#if tab.preview}
        <DropdownMenu.Item onSelect={() => layout.keep(tab.id)}>{t('layout.tab.keep')}</DropdownMenu.Item>
      {/if}
      {#if tab.target}
        <DropdownMenu.Separator />
        <DropdownMenu.Item onSelect={() => void copyPath(tab)}>{t('layout.tab.copyPath')}</DropdownMenu.Item>
      {/if}
      {#if files.dirtyDocs().length > 0}
        <DropdownMenu.Separator />
        <DropdownMenu.Item onSelect={() => void files.saveAll()}>{t('editor.saveAll')}</DropdownMenu.Item>
      {/if}
    {/if}
  </DropdownMenu.Content>
</DropdownMenu.Root>
