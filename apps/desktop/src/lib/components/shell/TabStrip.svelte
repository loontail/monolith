<script lang="ts">
  // The tab strip: the set of the chat on screen (the chat, then the tabs the user opened while it
  // showed) or New chat's, then Inbox while it shows, and the + menu after them. Tabs shrink, then
  // the strip scrolls, an edge with tabs beyond it fades, and "All tabs" lists them. A drag moves a tab, a middle click closes it, a
  // right click opens its menu; one tab stop, the arrows move along the strip.
  import { tick, untrack } from 'svelte';
  import { ContextMenu, IconButton, Menu } from '$lib/components/ui';
  import { ChevronDown } from '$lib/components/ui/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { TabRef } from '$lib/layout/strip';
  import { folderHints, type NamedFile } from '$lib/layout/title';
  import { layout, notices } from '$lib/stores';
  import { editorFocus } from '$lib/workspace/editorFocus.svelte';
  import { cn } from '$lib/utils';
  import { filePath, foldersOf } from './paths';
  import PlusMenu from './PlusMenu.svelte';
  import { TABS, tabTitle } from './registry';
  import Tab from './Tab.svelte';

  const t = i18n.t;

  /** A press that travels this far moves the tab. */
  const DRAG_PX = 6;

  let list: HTMLElement | undefined = $state();
  let overflows = $state(false);
  /** Tabs are out of view beyond the left or the right edge: that edge fades. */
  let beyond = $state({ left: false, right: false });
  /** The tab the keyboard is on, while it is in the strip. */
  let focused = $state<string | null>(null);
  let stop = $derived(layout.tabs.some((tab) => tab.id === focused) ? focused : layout.active.id);

  let hints = $derived.by(() => {
    const named = layout.tabs.flatMap((tab): NamedFile[] =>
      tab.target && tab.kind === 'file'
        ? [{ id: tab.id, title: tabTitle(tab), folders: foldersOf(tab.target) }]
        : [],
    );
    return folderHints(named);
  });

  const element = (id: string): HTMLElement | null =>
    list?.querySelector<HTMLElement>(`[data-tab-id="${CSS.escape(id)}"]`) ?? null;

  /** The tab an event is about. */
  function tabOf(target: EventTarget | null): TabRef | undefined {
    if (!(target instanceof Element)) return undefined;
    const id = target.closest<HTMLElement>('[data-tab-id]')?.dataset.tabId;
    return layout.tabs.find((tab) => tab.id === id);
  }

  // ---- Too many tabs ----

  /** How wide an edge fades that has tabs beyond it, px. */
  const FADE_PX = 24;

  /** What is beyond the edges now; the active tab's effect does not follow it. */
  function edges(): void {
    if (!list) return;
    const left = list.scrollLeft > 0;
    const right = list.scrollLeft + list.clientWidth < list.scrollWidth - 1;
    untrack(() => {
      if (left !== beyond.left || right !== beyond.right) beyond = { left, right };
    });
  }

  $effect(() => {
    const root = list;
    void layout.tabs;
    if (!root) return;
    const measure = () => {
      overflows = root.scrollWidth > root.clientWidth + 1;
      edges();
    };
    const sizes = new ResizeObserver(measure);
    sizes.observe(root);
    for (const child of root.children) sizes.observe(child);
    return () => sizes.disconnect();
  });

  /** Scrolls a tab into view, clear of the fade unless it is the first or the last. */
  function reveal(id: string): void {
    const tab = element(id);
    if (!tab || !list) return;
    const left = tab.offsetLeft - list.offsetLeft;
    const right = left + tab.offsetWidth;
    const before = left <= 0 ? 0 : FADE_PX;
    const after = right >= list.scrollWidth ? 0 : FADE_PX;
    if (left - before < list.scrollLeft) list.scrollLeft = left - before;
    else if (right + after > list.scrollLeft + list.clientWidth)
      list.scrollLeft = right + after - list.clientWidth;
    edges();
  }

  // The active tab stays in view, also when the strip gets narrower.
  $effect(() => {
    void overflows;
    void layout.tabs;
    reveal(layout.active.id);
  });

  /** The strip has no scroll bar: the wheel and a sideways swipe move it. */
  function onwheel(event: WheelEvent): void {
    if (!list) return;
    list.scrollLeft += Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
  }

  // ---- The pointer ----

  function onclick(event: MouseEvent): void {
    const tab = tabOf(event.target);
    if (tab) activate(tab);
  }

  /** The user goes to a tab; a file's text takes the focus. */
  function activate(tab: TabRef): void {
    if (tab.kind === 'file') editorFocus.request(tab.id);
    layout.activate(tab.id);
  }

  function ondblclick(event: MouseEvent): void {
    const tab = tabOf(event.target);
    if (tab) layout.keep(tab.id);
  }

  function onauxclick(event: MouseEvent): void {
    const tab = tabOf(event.target);
    if (event.button === 1 && tab && layout.closable(tab.id)) layout.close(tab.id);
  }

  // The middle button closes; it starts no scrolling.
  function onmousedown(event: MouseEvent): void {
    if (event.button === 1) event.preventDefault();
  }

  let drag: { id: string; x: number; moved: boolean } | null = null;

  function onpointerdown(event: PointerEvent): void {
    const tab = tabOf(event.target);
    // The first tab stays first, a temporary one last.
    if (event.button !== 0 || !tab || !layout.closable(tab.id) || tab.kind === 'new' || tab.kind === 'inbox')
      return;
    if (event.target instanceof Element && event.target.closest('[data-tab-close]')) return;
    drag = { id: tab.id, x: event.clientX, moved: false };
  }

  function onpointermove(event: PointerEvent): void {
    if (!drag) return;
    if (!drag.moved) {
      if (Math.abs(event.clientX - drag.x) < DRAG_PX) return;
      drag.moved = true;
      // From here on the pointer is the tab's, wherever it goes.
      list?.setPointerCapture(event.pointerId);
    }
    const from = layout.tabs.findIndex((tab) => tab.id === drag?.id);
    const to = layout.tabs.findIndex((tab, i) => {
      const box = i === from ? undefined : element(tab.id)?.getBoundingClientRect();
      if (!box || event.clientX < box.left || event.clientX > box.right) return false;
      // Past its middle: the two do not change places back and forth.
      const middle = box.left + box.width / 2;
      return i < from ? event.clientX < middle : event.clientX > middle;
    });
    if (to >= 0) layout.move(drag.id, to);
  }

  function onpointerup(event: PointerEvent): void {
    if (drag?.moved) list?.releasePointerCapture(event.pointerId);
    drag = null;
  }

  // ---- Keys ----

  async function focusTab(id: string): Promise<void> {
    await tick();
    element(id)?.focus({ preventScroll: true });
    reveal(id);
  }

  function onkeydown(event: KeyboardEvent): void {
    const tab = tabOf(event.target);
    if (!tab || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
    const ids = layout.tabs.map((other) => other.id);
    const at = ids.indexOf(tab.id);
    const go = (to: number) => void focusTab(ids[(to + ids.length) % ids.length] ?? tab.id);
    if (event.key === 'ArrowLeft') go(at - 1);
    else if (event.key === 'ArrowRight') go(at + 1);
    else if (event.key === 'Home') go(0);
    else if (event.key === 'End') go(-1);
    else if (event.key === 'Enter' || event.key === ' ') {
      // Space looks at it, Enter goes there.
      if (event.key === 'Enter') activate(tab);
      else layout.activate(tab.id);
      if (event.key === 'Enter') layout.keep(tab.id);
    } else if (event.key === 'Delete' && layout.closable(tab.id)) {
      layout.close(tab.id);
      // One with unsaved edits stays and asks.
      if (!layout.tabs.some((other) => other.id === tab.id)) void focusTab(layout.active.id);
    } else return;
    event.preventDefault();
  }

  // ---- The menu of a right click ----

  let menuFor = $state.raw<TabRef | null>(null);

  function oncontextmenu(event: MouseEvent): void {
    const tab = tabOf(event.target);
    if (tab && layout.closable(tab.id)) {
      menuFor = tab;
      return;
    }
    // The chat's own tab has no menu.
    event.preventDefault();
    event.stopPropagation();
  }

  async function copyPath(tab: TabRef): Promise<void> {
    try {
      await navigator.clipboard.writeText(filePath(tab) ?? '');
    } catch {
      notices.push('error', t('shell.tab.notCopied'));
    }
  }
</script>

<div class="flex min-w-0 items-center gap-[3px] pl-2">
  <ContextMenu.Root>
    <ContextMenu.Trigger>
      {#snippet child({ props })}
        <div
          {...props}
          bind:this={list}
          role="tablist"
          tabindex="-1"
          aria-label={t('shell.tab.list')}
          class={cn(
            'flex min-w-0 items-center gap-[3px] overflow-hidden',
            beyond.left && 'mask-l-from-[calc(100%-24px)]',
            beyond.right && 'mask-r-from-[calc(100%-24px)]',
          )}
          oncontextmenucapture={oncontextmenu}
          onscroll={edges}
          {onclick}
          {ondblclick}
          {onauxclick}
          {onmousedown}
          {onkeydown}
          onfocusin={(e) => (focused = tabOf(e.target)?.id ?? null)}
          onfocusout={() => (focused = null)}
          onpointerdowncapture={onpointerdown}
          onpointermovecapture={onpointermove}
          onpointerupcapture={onpointerup}
          onpointercancelcapture={onpointerup}
          {onwheel}
          data-tab-strip
        >
          {#each layout.tabs as tab (tab.id)}
            <Tab {tab} active={tab.id === layout.active.id} stop={tab.id === stop} hint={hints.get(tab.id)} />
          {/each}
        </div>
      {/snippet}
    </ContextMenu.Trigger>
    <ContextMenu.Content label={t('shell.tab.menu')}>
      {#if menuFor}
        {@const tab = menuFor}
        <ContextMenu.Item onselect={() => layout.close(tab.id)}>{t('shell.tab.close')}</ContextMenu.Item>
        <ContextMenu.Item onselect={() => layout.closeOthers(tab.id)}>
          {t('shell.tab.closeOthers')}
        </ContextMenu.Item>
        <ContextMenu.Item onselect={() => layout.closeToRight(tab.id)}>
          {t('shell.tab.closeRight')}
        </ContextMenu.Item>
        {#if filePath(tab) !== null}
          <ContextMenu.Divider />
          <ContextMenu.Item onselect={() => void copyPath(tab)}>{t('shell.tab.copyPath')}</ContextMenu.Item>
        {/if}
      {/if}
    </ContextMenu.Content>
  </ContextMenu.Root>

  {#if overflows}
    <Menu.Root kind="pick">
      <Menu.Trigger>
        {#snippet child({ props })}
          <IconButton
            {...props}
            label={t('shell.tab.all')}
            icon={ChevronDown}
            iconSize={16}
            data-tab-overflow
          />
        {/snippet}
      </Menu.Trigger>
      <Menu.Content align="end" width={260} label={t('shell.tab.all')}>
        <Menu.Picks value={layout.active.id} onchange={(id) => layout.activate(id)}>
          {#each layout.tabs as tab (tab.id)}
            {@const file = TABS[tab.kind].file?.(tab) ?? null}
            <Menu.Pick
              value={tab.id}
              icon={TABS[tab.kind].icon(tab)}
              iconSize={16}
              file={file !== null ? { name: file } : undefined}
            >
              {tabTitle(tab)}
            </Menu.Pick>
          {/each}
        </Menu.Picks>
      </Menu.Content>
    </Menu.Root>
  {/if}
  <PlusMenu />
</div>
