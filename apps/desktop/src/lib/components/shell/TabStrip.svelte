<script lang="ts">
  // The tab strip: the project's set on screen, in the frame row, the tab on screen a plate on the
  // frame (Tab). First its head, the chat on screen or the project's New chat, which never scrolls,
  // right after the side bar's toggle, open or folded; then, no line between them, the project's
  // documents (files, Git, pages, plans) and Inbox while it shows, each with its whole name (Tab),
  // which scroll sideways where they do not fit: the wheel and a swipe move them, the app's scroll bar
  // shows under them as they move or under the pointer at their foot, an edge with tabs beyond it
  // fades. Everything in the row stands one gap apart (`GAP_PX`): the toggle and the head, two tabs,
  // the last one and "+N", "+N" and the +. The documents' row keeps that gap inside its scroll box at
  // both its ends, room for a plate's ring and shadow, so a fade starts beyond them and what follows
  // stands in one place whichever tab is on screen. Where the frame row is short of room the strip
  // gives way first, down to its least width (the head's 120 px on screen, else 88 and the document
  // on screen at 112, "+N", the +). No tab is wider than what it shows (Tab), on screen as behind
  // another. "+N" says how many are out of view and lists all documents, the one on screen checked;
  // the + menu comes last. The mouse goes
  // to a tab as its button goes down (`press-pick.ts`; a touch and the keys on the click), a drag past
  // a few px moves a document, a middle click closes it, a right click opens its menu; one tab stop,
  // the arrows move along the whole strip. The document on screen keeps its width and stays in view
  // with its room; where the room is narrower than it, it is as wide as the room. A tab under a fade
  // shows no close mark.
  import { tick, untrack } from 'svelte';
  import {
    ChipButton,
    choosesOnPress,
    choseOnPress,
    ContextMenu,
    CutText,
    Menu,
    sameChoice,
  } from '@monolith/design-system';
  import { tabRename } from '$lib/chat/titleEdit.svelte';
  import { ArrowRightToLine, ChevronDown, Copy, ListX, X } from '@monolith/design-system/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { TabRef } from '$lib/layout/strip';
  import { folderHints, type NamedFile } from '$lib/layout/title';
  import { POP_WIDTH } from '@monolith/design-system/sizes';
  import { layout } from '$lib/stores';
  import { editorFocus } from '$lib/workspace/editorFocus.svelte';
  import { copyText } from '$lib/workspace/external';
  import { files } from '$lib/workspace/files';
  import { cn } from '@monolith/design-system/utils';
  import { filePath, foldersOf } from './paths';
  import PlusMenu from './PlusMenu.svelte';
  import { TABS, tabTitle } from './registry';
  import Tab, { KEEPS } from './Tab.svelte';

  const t = i18n.t;

  /** A press that travels this far moves the tab. */
  const DRAG_PX = 6;

  /** The strip with its "+N" and its +. */
  let outer: HTMLElement | undefined = $state();
  let strip: HTMLElement | undefined = $state();
  /** The documents' row, which scrolls. */
  let list: HTMLElement | undefined = $state();
  /**
   * Documents out of view, wholly or in part: the one on screen only where the wheel or the keys took
   * the strip away from it, since it fits the room (`fit`).
   */
  let hidden = $state(0);
  /** The documents whose close mark is under a fade or beyond an edge. */
  let cut = $state.raw<readonly string[]>([]);
  /** Tabs are out of view beyond the left or the right edge: that edge fades. */
  let beyond = $state({ left: false, right: false });
  /** The tab the keyboard is on, while it is in the strip. */
  let focused = $state<string | null>(null);
  let stop = $derived(layout.tabs.some((tab) => tab.id === focused) ? focused : layout.active.id);

  let head = $derived(layout.tabs[0] as TabRef);
  let docs = $derived(layout.tabs.slice(1));
  let docOnScreen = $derived(docs.some((tab) => tab.id === layout.active.id));
  /**
   * The head is renamed and no tab is left: its title is a field, no tab (Tab), and a list of tabs
   * with none is none.
   */
  let noTabs = $derived(
    docs.length === 0 &&
      head.kind === 'chat' &&
      tabRename.chatId !== null &&
      tabRename.chatId === head.chatId,
  );

  let hints = $derived.by(() => {
    const named = layout.tabs.flatMap((tab): NamedFile[] =>
      tab.target && tab.kind === 'file'
        ? [{ id: tab.id, title: tabTitle(tab), folders: foldersOf(tab.target) }]
        : [],
    );
    return folderHints(named);
  });

  const element = (id: string): HTMLElement | null =>
    strip?.querySelector<HTMLElement>(`[data-tab-id="${CSS.escape(id)}"]`) ?? null;

  /** The tab an event is about. */
  function tabOf(target: EventTarget | null): TabRef | undefined {
    if (!(target instanceof Element)) return undefined;
    const id = target.closest<HTMLElement>('[data-tab-id]')?.dataset.tabId;
    return layout.tabs.find((tab) => tab.id === id);
  }

  // ---- Too many documents ----

  /** How wide an edge fades that has tabs beyond it, px. */
  const FADE_PX = 24;
  /** The narrowest `fit` makes the document on screen, px; one narrower by itself stays so. */
  const MIN_SHOWN_PX = 112;
  /**
   * The one gap of the title row (`gap-1.5`, `pl-1.5`, `pr-1.5`, `mr-1.5`, `ml-1.5`, TitleBar's), as
   * far as a plate stands from the row's top and foot: between two tabs, the head and the first
   * document, the last one and "+N", "+N" and the +. The documents' row keeps it inside its ends,
   * room for a plate's ring and shadow, and around one the strip brings into view, px.
   */
  const GAP_PX = 6;
  const START_PX = GAP_PX;
  const PLATE_ROOM_PX = GAP_PX;
  /** The +'s width (PlusMenu), px. */
  const PLUS_PX = 30;

  /** "+N"'s width, while it shows (the room after it aside). */
  let moreWidth = $state(0);
  /**
   * The strip's least width: the head's (what it keeps on screen or behind a document on screen, Tab;
   * a shorter head leaves the documents that much more), the documents' row's (its two ends, with a
   * document on screen between them), "+N" and the + (a gap after the head where no documents follow
   * it). The frame row gives up its strip first, down to this (`shrink-[1000]`).
   */
  let least = $derived(
    (docOnScreen ? KEEPS.headBehind : KEEPS.head) +
      (docs.length === 0 ? PLATE_ROOM_PX : START_PX + PLATE_ROOM_PX + (docOnScreen ? MIN_SHOWN_PX : 0)) +
      (hidden > 0 ? moreWidth + GAP_PX : 0) +
      PLUS_PX,
  );

  /**
   * What is beyond the edges now, how much is out of view, and which close marks are not in the clear;
   * the active tab's effect does not follow it.
   */
  function edges(): void {
    if (!list) return;
    const from = list.scrollLeft;
    const to = from + list.clientWidth;
    const left = from > 0;
    const right = to < list.scrollWidth - 1;
    // Where nothing fades (each fade stands inside the row's room at its end).
    const clear = {
      from: from + (left ? FADE_PX + PLATE_ROOM_PX : 0),
      to: to - (right ? FADE_PX + PLATE_ROOM_PX : 0),
    };
    const shown = untrack(() => layout.active.id);
    let out = 0;
    const marks: string[] = [];
    for (const child of list.children) {
      if (!(child instanceof HTMLElement)) continue;
      const start = child.offsetLeft - list.offsetLeft;
      if (start < from - 1 || start + child.offsetWidth > to + 1) out++;
      // The close mark of the one on screen always shows.
      const id = child.dataset.tabId ?? '';
      if (id === shown) continue;
      // Its square is placed in the tab, which is `relative`.
      // A tab whose start went under the fade or past the edge shows no close mark either: the end of
      // its name and a cross after it would read as a tab of its own.
      const close = child.querySelector<HTMLElement>('[data-tab-close]');
      const at = close ? start + close.offsetLeft : 0;
      if (close && (start < clear.from - 1 || at + close.offsetWidth > clear.to + 1)) marks.push(id);
    }
    untrack(() => {
      if (left !== beyond.left || right !== beyond.right) beyond = { left, right };
      if (out !== hidden) hidden = out;
      if (marks.length !== cut.length || marks.some((id, i) => id !== cut[i])) cut = marks;
    });
  }

  /**
   * The document on screen is as wide as the room leaves it beside the fades of its sides that have
   * documents and its room, where that is less than its own width: its name ends in "…" and its
   * close mark shows, rather than being cut by the edge (112 px at least). The narrower it is, the less
   * the head gives way and the less room the row has: it is fitted again until it holds, before
   * anything is painted.
   */
  function fit(tab: HTMLElement): void {
    if (!list) return;
    // What it keeps beside it: the row's start, or its room and a fade; its room, and a fade.
    const beside =
      (tab.previousElementSibling ? PLATE_ROOM_PX + FADE_PX : START_PX) +
      PLATE_ROOM_PX +
      (tab.nextElementSibling ? FADE_PX : 0);
    list.style.removeProperty('--tab-fit');
    // The room it takes whole beside its fades: the head behind it gives way for it first.
    const room = Math.max(MIN_SHOWN_PX, tab.offsetWidth) + beside;
    if (room !== shownRoom) shownRoom = room;
    for (let i = 0; i < 12 && list.scrollWidth > list.clientWidth; i++) {
      const most = Math.max(MIN_SHOWN_PX, Math.floor(list.clientWidth - beside));
      if (tab.offsetWidth <= most) return;
      list.style.setProperty('--tab-fit', `${most}px`);
      if (most === MIN_SHOWN_PX) return;
    }
  }

  /** The wheel or the keys took the documents away from the one on screen. */
  let away = false;
  /**
   * The documents' row's room for the document on screen whole beside its fades (`fit`), px: the
   * head behind it gives way down to what it keeps before that one is cut (`--docs-least`, Tab).
   */
  let shownRoom = $state(START_PX + MIN_SHOWN_PX + PLATE_ROOM_PX);

  // The active tab stays in view, also when the strip gets narrower or the tab wider; what is beyond
  // the edges follows. Another tab's width (a page's new title) moves only that: the documents stay
  // where the wheel took them, also where the room changes only with the count of "+N" that their
  // moving changed. The bar the strip stands in getting wider gives a fitted tab its width back, also
  // where the row itself does not change.
  $effect(() => {
    const root = list;
    const bar = outer?.parentElement ?? null;
    void layout.tabs;
    if (!root) {
      untrack(() => {
        hidden = 0;
        beyond = { left: false, right: false };
        cut = [];
      });
      return;
    }
    const sizes = new ResizeObserver((entries) => {
      const id = untrack(() => layout.active.id);
      const shown = element(id);
      const resized = (el: Element | null) => entries.some((entry) => entry.target === el);
      if (resized(bar) || resized(shown) || (resized(root) && !away)) reveal(id);
      else edges();
    });
    sizes.observe(root);
    for (const child of root.children) sizes.observe(child);
    if (bar) sizes.observe(bar);
    return () => sizes.disconnect();
  });

  /**
   * Scrolls a document into view, clear of the fade unless it is the first or the last. Where the
   * tab and its fades do not fit, they share the room left: one place for one room, whatever the
   * scroll was, so the count of "+N", whose width changes the room, cannot swing it back and forth.
   */
  function reveal(id: string): void {
    const tab = element(id);
    if (!list) return;
    // The head on screen: nothing to scroll to, but what is out of view still counts.
    if (!tab || !list.contains(tab)) {
      edges();
      return;
    }
    const active = untrack(() => layout.active.id);
    away = id !== active;
    // The fit is the document's on screen, also where the keys bring another one into view: that
    // one's width would give it back its own, and its growing would scroll the strip to it again.
    const shown = element(active);
    if (shown && list.contains(shown)) fit(shown);
    // The tab with its room, which the row's ends keep.
    const start = tab.offsetLeft - list.offsetLeft;
    const left = Math.max(0, start - PLATE_ROOM_PX);
    const right = start + tab.offsetWidth + PLATE_ROOM_PX;
    const room = list.clientWidth;
    const sides = (left > 0 ? 1 : 0) + (right < list.scrollWidth ? 1 : 0);
    const fade = sides === 0 ? 0 : Math.max(0, Math.min(FADE_PX, (room - (right - left)) / sides));
    const before = left > 0 ? fade : 0;
    const after = right < list.scrollWidth ? fade : 0;
    // The least scroll that shows its end, the most that shows its start; its start where both cannot.
    const at = Math.min(Math.max(list.scrollLeft, right + after - room), left - before);
    if (at !== list.scrollLeft) list.scrollLeft = at;
    edges();
  }

  $effect(() => {
    void layout.tabs;
    const id = layout.active.id;
    untrack(() => reveal(id));
  });

  /** A sideways swipe moves the documents as it moves any row; the wheel moves them sideways too. */
  function onwheel(event: WheelEvent): void {
    if (!list) return;
    away = true;
    if (Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;
    event.preventDefault();
    list.scrollLeft += event.deltaY;
  }

  /**
   * The documents in "+N", by what they are: files and plans, then Git and pages. Inbox is not
   * among them: it shows only while it is the active tab, which is always in view.
   */
  let groups = $derived.by(() => {
    const pages = (tab: TabRef) => tab.kind === 'git' || tab.kind === 'browser';
    return [
      { label: t('shell.tab.files'), tabs: docs.filter((tab) => !pages(tab) && tab.kind !== 'inbox') },
      { label: t('shell.tab.pages'), tabs: docs.filter(pages) },
    ].filter((group) => group.tabs.length > 0);
  });

  /** "+N"'s menu is open. */
  let moreOpen = $state(false);
  // It opens with the tab on screen in view among its rows, which scroll.
  $effect(() => {
    if (!moreOpen) return;
    const frame = requestAnimationFrame(() =>
      document.querySelector('[data-tab-more] [aria-checked="true"]')?.scrollIntoView({ block: 'nearest' }),
    );
    return () => cancelAnimationFrame(frame);
  });

  /** The folder a file of the list is in, beside its name. */
  function folder(tab: TabRef): string {
    if (tab.kind !== 'file' || !tab.target) return '';
    return tab.target.path.split('/').slice(0, -1).join('/');
  }

  // ---- The pointer ----

  /** A tab's own element, while it is a tab (not while the head is renamed in it). */
  function tabElementOf(target: EventTarget | null): HTMLElement | null {
    if (!(target instanceof Element)) return null;
    return target.closest<HTMLElement>('[data-tab-id][role="tab"]');
  }

  /** The click that ends a press that went to the tab already does nothing more; a key's does. */
  function onclick(event: MouseEvent): void {
    const tab = tabOf(event.target);
    const el = tabElementOf(event.target);
    if (!tab || (el && sameChoice(event, el))) return;
    activate(tab);
  }

  /** The user goes to a tab; a file's text takes the focus. */
  function activate(tab: TabRef): void {
    if (tab.kind === 'file') editorFocus.request(tab.id);
    layout.activate(tab.id);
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
  /** The tab the pointer drags, once it has moved past the threshold: it is drawn lifted. */
  let dragging = $state<string | null>(null);

  function onpointerdown(event: PointerEvent): void {
    const tab = tabOf(event.target);
    if (!tab) return;
    // The head stays first, a temporary tab last.
    const moves =
      event.button === 0 &&
      tab !== head &&
      tab.kind !== 'inbox' &&
      layout.closable(tab.id) &&
      !(event.target instanceof Element && event.target.closest('[data-tab-close]'));
    if (moves) drag = { id: tab.id, x: event.clientX, moved: false };
    // The press goes to the tab as the button goes down, as in a browser; dragged past the threshold
    // it moves the tab it went to. Not a press on its close mark, nor one with a key held.
    const el = tabElementOf(event.target);
    if (el && choosesOnPress(event, el)) {
      choseOnPress(event, el);
      activate(tab);
    }
  }

  function onpointermove(event: PointerEvent): void {
    if (!drag) return;
    // The button came up beyond the strip, which did not hear it: that press is over, and the
    // pointer coming back moves no tab.
    if ((event.buttons & 1) === 0) {
      onlostpointercapture();
      return;
    }
    if (!drag.moved) {
      if (Math.abs(event.clientX - drag.x) < DRAG_PX) return;
      drag.moved = true;
      dragging = drag.id;
      // From here on the pointer is the tab's, wherever it goes.
      strip?.setPointerCapture(event.pointerId);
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
    if (drag?.moved) strip?.releasePointerCapture(event.pointerId);
    drag = null;
    dragging = null;
  }

  /** The strip lost the pointer some other way: the drag ends where it is. */
  function onlostpointercapture(): void {
    drag = null;
    dragging = null;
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
    if (tab && tab !== head && layout.closable(tab.id)) {
      menuFor = tab;
      return;
    }
    // The head has no menu.
    event.preventDefault();
    event.stopPropagation();
  }
</script>

<!-- At the strip's start the head, right after the side bar's toggle. -->
<div bind:this={outer} class="flex min-w-0 shrink-[1000] items-stretch" style:min-width="{least}px">
  <ContextMenu.Root>
    <ContextMenu.Trigger>
      {#snippet child({ props })}
        <div
          {...props}
          bind:this={strip}
          role={noTabs ? undefined : 'tablist'}
          tabindex="-1"
          aria-label={noTabs ? undefined : t('shell.tab.list')}
          class="flex min-w-0 items-stretch"
          style:--docs-least="{docs.length > 0 && docOnScreen ? shownRoom : 0}px"
          oncontextmenucapture={oncontextmenu}
          {onclick}
          {onauxclick}
          {onmousedown}
          {onkeydown}
          onfocusin={(e) => (focused = tabOf(e.target)?.id ?? null)}
          onfocusout={() => (focused = null)}
          onpointerdowncapture={onpointerdown}
          onpointermovecapture={onpointermove}
          onpointerupcapture={onpointerup}
          onpointercancelcapture={onpointerup}
          {onlostpointercapture}
          data-tab-strip
        >
          <Tab tab={head} active={head.id === layout.active.id} stop={head.id === stop} />
          {#if docs.length > 0}
            <!-- The head, then what the project has open, as far from it as two tabs are from each
                 other: the row's own room at its start, which holds a plate's ring, and as much at its
                 end, whichever tab is on screen, so "+N" and the + never move as one comes on screen. -->
            <div
              bind:this={list}
              role="none"
              class={cn(
                // Sideways only; the app draws its scroll bar (scrollbars.ts). The width of the document
                // on screen its own, up to a tab's most, unless `fit` narrows it.
                'flex shrink-[1000] items-stretch gap-1.5 overflow-x-auto overflow-y-hidden pr-1.5 pl-1.5 [--tab-fit:240px]',
                // Before the head, which keeps its name while the documents scroll; it gives way only
                // once their row is at its least (`--docs-least`, Tab). A document on screen keeps
                // the room of its least width between the row's ends (its `min-width`). Behind the
                // head they scroll away, the row down to its ends.
                'min-w-0',
                // Each fade ends where the row's room at its end starts, which nothing beyond shows
                // in: at the start beside the head as at the end, where "+N" stands as clear of the
                // tabs as the + stands of it.
                beyond.left && 'mask-l-from-[calc(100%-30px)] mask-l-to-[calc(100%-6px)]',
                beyond.right && 'mask-r-from-[calc(100%-30px)] mask-r-to-[calc(100%-6px)]',
              )}
              style:min-width={docOnScreen ? `${START_PX + MIN_SHOWN_PX + PLATE_ROOM_PX}px` : undefined}
              onscroll={edges}
              {onwheel}
              data-tab-docs
            >
              {#each docs as tab (tab.id)}
                <Tab
                  {tab}
                  active={tab.id === layout.active.id}
                  stop={tab.id === stop}
                  hint={hints.get(tab.id)}
                  cut={cut.includes(tab.id)}
                  dragging={dragging === tab.id}
                />
              {/each}
            </div>
          {/if}
        </div>
      {/snippet}
    </ContextMenu.Trigger>
    <ContextMenu.Content label={t('shell.tab.menu')}>
      {#if menuFor}
        {@const tab = menuFor}
        <ContextMenu.Item icon={X} onselect={() => layout.close(tab.id)}>
          {t('shell.tab.close')}
        </ContextMenu.Item>
        <ContextMenu.Item icon={ListX} onselect={() => layout.closeOthers(tab.id)}>
          {t('shell.tab.closeOthers')}
        </ContextMenu.Item>
        <ContextMenu.Item icon={ArrowRightToLine} onselect={() => layout.closeToRight(tab.id)}>
          {t('shell.tab.closeRight')}
        </ContextMenu.Item>
        {#if filePath(tab) !== null}
          <ContextMenu.Divider />
          <ContextMenu.Item icon={Copy} onselect={() => void copyText(filePath(tab) ?? '')}>
            {t('shell.tab.copyPath')}
          </ContextMenu.Item>
        {/if}
      {/if}
    </ContextMenu.Content>
  </ContextMenu.Root>

  <!-- "+N" and the + menu stand in the middle of the row, as the tabs do, a gap apart. -->
  {#if hidden > 0}
    <div class="mr-1.5 flex h-8 shrink-0 items-center self-center" bind:offsetWidth={moreWidth}>
      <Menu.Root kind="action" bind:open={moreOpen}>
        <Menu.Trigger>
          {#snippet child({ props })}
            <ChipButton
              {...props}
              label={t('shell.tab.more', { count: hidden })}
              aria-label={t('shell.tab.allMore', { count: hidden })}
              trailing={ChevronDown}
              data-tab-overflow
            />
          {/snippet}
        </Menu.Trigger>
        <!-- Every document by what it is, under a line between the groups, the one on screen
             checked; only the rows scroll, and Close saved tabs stays under them. A row is the
             file's icon, its name and its folder right after it in the second line's words; short of
             room the folder gives way first, cut at its start, the name cut at its end. -->
        <Menu.Content
          align="end"
          width={POP_WIDTH.lg}
          label={t('shell.tab.all')}
          class="flex flex-col overflow-y-hidden"
        >
          <Menu.Scroll>
            <div class="contents" data-tab-more>
              {#each groups as group, i (group.label)}
                {#if i > 0}<Menu.Divider />{/if}
                <Menu.Label>{group.label}</Menu.Label>
                <Menu.Picks value={layout.active.id} onchange={(id) => layout.activate(id)}>
                  {#each group.tabs as tab (tab.id)}
                    {@const file = TABS[tab.kind].file?.(tab) ?? null}
                    {@const where = folder(tab)}
                    <Menu.Pick
                      value={tab.id}
                      icon={TABS[tab.kind].icon(tab)}
                      iconSize={16}
                      file={file !== null ? { name: file } : undefined}
                      unsaved={files.isDirty(tab.id)}
                    >
                      <span class="flex min-w-0 items-baseline gap-2" data-tab-more-row>
                        <CutText text={tabTitle(tab)} tip />
                        {#if where}<CutText
                            text={where}
                            at="start"
                            align="start"
                            tip
                            class="shrink-[4] text-label leading-second text-muted"
                            data-tab-more-folder
                          />{/if}
                      </span>
                    </Menu.Pick>
                  {/each}
                </Menu.Picks>
              {/each}
            </div>
          </Menu.Scroll>
          <Menu.Divider />
          <Menu.Item icon={ListX} onselect={() => layout.closeSaved()}>{t('shell.tab.closeSaved')}</Menu.Item>
        </Menu.Content>
      </Menu.Root>
    </div>
  {/if}
  <!-- A gap from the head's plate where no documents follow it. -->
  <div class={['flex h-8 shrink-0 items-center self-center', docs.length === 0 && 'ml-1.5']}>
    <PlusMenu />
  </div>
</div>
