<script lang="ts">
  // The window is a quiet frame (the side bar of its full height and the title bar with the one tab
  // strip) round the rounded sheets all work stands on: the main sheet with the active tab and the
  // terminal panel under it, and beside it, 8 px of the frame between them, the right island where a
  // right column stands (the right panel; the Git tab's commit pane, `island`). Under 1100 px the
  // right panel floats over the main sheet's right side instead, an island with its shadow. The
  // sheets stand flush with the side bar and 8 px from the window's other edges (8 from its left too
  // while the side bar is folded). The main sheet's top-left corner is square while the side bar
  // shows and the first tab is the one on screen, so that tab grows out of the sheet's edge (Tab); its
  // bottom corners are square while a page shows, a native view that no corner of the page's can
  // round.
  import { onMount, untrack } from 'svelte';
  import { anyWorking } from '$lib/attention/model';
  import { colorScheme, paneHasKeys, paneKey } from '$lib/browser/model';
  import { browserPort } from '$lib/browser/port';
  import { ErrorState, Tooltip } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import { modalOpen } from '$lib/keys/modal';
  import { quitFlow } from '$lib/quit';
  import {
    app,
    attention,
    browser,
    keymap,
    layout,
    sessions,
    settings,
    ui,
    waitingChats,
    win,
  } from '$lib/stores';
  import { applyLook } from '$lib/theme.svelte';
  import { cn } from '$lib/utils';
  import { island, ISLAND_GAP } from '$lib/layout/island.svelte';
  import { files } from '$lib/workspace/files';
  import { openLogs, runAction } from './actions';
  import CenterArea from './CenterArea.svelte';
  import { APP_DIALOGS } from './dialogs';
  import { followTab, trackKeys } from './focus';
  import Notices from './Notices.svelte';
  import ProblemStrip from './ProblemStrip.svelte';
  import RightPanel from './RightPanel.svelte';
  import SideBar from './SideBar.svelte';
  import { followLists, noCore, readAgain, ready, start } from './start';
  import TerminalPlace from './TerminalPlace.svelte';
  import TitleBar from './TitleBar.svelte';

  const t = i18n.t;

  let prefersDark = $state(true);
  /** Under 1100 px the right panel floats. */
  let narrow = $state(false);
  /** Of the content column: it decides what stands beside what. */
  let contentWidth = $state(0);
  /** What the tab and the terminal share. */
  let mainHeight = $state(800);

  /** The first tab is on screen with the side bar beside it: the sheet's top-left corner is square. */
  let flush = $derived(layout.sideBar && ready() && layout.active.id === layout.tabs[0]?.id);
  /** A page's native view shows, in a browser tab or beside the chat. */
  let native = $derived(ready() && (layout.active.kind === 'browser' || layout.beside));

  onMount(() => {
    void start();
    settings.load().catch(() => {
      // Unreachable core: AppStore.load reports it; the defaults stay.
    });
    const stopWindow = win.init();
    const stopKeys = trackKeys();
    const dark = window.matchMedia('(prefers-color-scheme: dark)');
    const small = window.matchMedia('(max-width: 1099.98px)');
    const onMedia = () => {
      prefersDark = dark.matches;
      narrow = small.matches;
    };
    onMedia();
    dark.addEventListener('change', onMedia);
    small.addEventListener('change', onMedia);
    // What the last moments changed is written before the page goes.
    const onPageHide = () => layout.flush();
    window.addEventListener('pagehide', onPageHide);
    return () => {
      dark.removeEventListener('change', onMedia);
      small.removeEventListener('change', onMedia);
      window.removeEventListener('pagehide', onPageHide);
      stopWindow();
      stopKeys();
      attention.stop();
      quitFlow.stop();
    };
  });

  $effect(() => {
    layout.contentWidth = contentWidth;
  });
  $effect(() => {
    layout.floating = narrow;
  });

  // What the core should know: the chats that need the user, as the Inbox lists them, whether
  // something works, and the files no save holds (the taskbar count, the tray icon, a quit).
  $effect(() => {
    if (!app.loaded) return;
    attention.sync(
      waitingChats().length,
      anyWorking(app.sessions, (id) => sessions.activity.agentsRunning(id)),
      files.unsafe,
    );
  });

  // Pages in the browser pane are asked for the app's colours.
  $effect(() => {
    if (settings.loaded) void browserPort().setTheme(colorScheme(settings.theme));
  });

  // The look the user chose, once it is known: until then the page keeps what it started with.
  $effect(() => {
    if (settings.loaded) applyLook(document.documentElement, settings, prefersDark);
  });

  // Settings that could not be read are read once the core answers again (after a load, or a "Try
  // again"), and the keys with them.
  $effect(() => {
    if (!app.loaded || app.loading || app.unreachable || !settings.loaded || settings.known) return;
    untrack(() => {
      void settings.load().then(() => {
        if (settings.known) void keymap.load();
      });
    });
  });

  // The tabs as they were left, and from then on without the chats and the projects that are gone;
  // before the DOM updates (`followLists`).
  $effect.pre(followLists);

  // The keys are never lost when another tab comes on screen (`followTab`); only a switch moves
  // them, not a change of the strip or of the lists under the same tab.
  let activeId = $derived(layout.active.id);
  $effect(() => {
    const id = activeId;
    return untrack(() => (ready() ? followTab(id) : undefined));
  });

  // A new result stays marked while its chat is on screen, and is seen when the user leaves it.
  $effect(() => {
    const id = layout.chatOnScreen;
    const looking = id !== null && win.focused && win.visible;
    untrack(() => ui.look(id, looking));
  });

  function onkeydown(event: KeyboardEvent): void {
    if (event.defaultPrevented) return;
    // A page, its bar and its tab keep their own keys; beside a chat only those that
    // came from the page or are typed in its column.
    const fromPage = browser.pageKeys.has(event);
    if (
      layout.active.kind === 'browser' &&
      !ui.terminalFocused &&
      paneKey(event) &&
      paneHasKeys(layout.beside, fromPage)
    )
      return;
    const modal = modalOpen() && (ui.search.open ? 'search' : true);
    const file = layout.active.kind === 'file';
    const action = keymap.match(event, { terminal: ui.terminalFocused, modal, chat: false, file });
    if (action && runAction(action)) event.preventDefault();
  }
</script>

<svelte:window {onkeydown} />

<Tooltip.Provider>
  <div class="flex h-screen overflow-hidden surface-frame">
    <SideBar />
    <div class="column flex min-w-0 flex-1 flex-col">
      <TitleBar />
      <!-- The sheets' place: the main sheet, and beside it the right island where one stands. -->
      <div
        class={cn(
          'content relative mr-2 mb-2 flex min-h-0 min-w-0 flex-1',
          // Under forced colours, where frame and sheets are one ground, their outlines are all that
          // part them: drawn over the title bar, so the main sheet's runs on as one line under the
          // tab on screen, whose own outline would double it there.
          'forced-colors:z-bar',
          !layout.sideBar && 'ml-2',
        )}
        bind:clientWidth={contentWidth}
        data-measure="content"
      >
        <div
          class={cn(
            'sheet flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden surface-sheet',
            flush && 'rounded-tl-none',
            native && 'rounded-b-none',
          )}
          data-sheet
          data-flush={flush || undefined}
          data-native={native || undefined}
        >
          <ProblemStrip />
          <div
            class="flex min-h-0 min-w-0 flex-1 flex-col"
            bind:clientHeight={mainHeight}
            data-measure="main"
          >
            {#if noCore()}
              <ErrorState
                scale="page"
                title={t('shell.problem.start')}
                text={t('shell.problem.unreachable')}
                actions={[
                  { label: t('ui.tryAgain'), busy: app.loading, onclick: () => void readAgain() },
                  { label: t('shell.command.openLogs'), onclick: () => void openLogs() },
                ]}
                data-no-core
              />
            {:else}
              <CenterArea />
            {/if}
            <TerminalPlace centre={mainHeight} />
          </div>
        </div>
        <!-- The right island: the right panel (floating, over the main sheet's right side), else the
             place a view's own right column is drawn over (`island`). -->
        {#if layout.panelShown}
          <RightPanel floating={narrow} />
        {:else if island.reserved !== null}
          <div class="shrink-0" style:width="{island.reserved + ISLAND_GAP}px" data-island-place></div>
        {/if}
      </div>
    </div>
  </div>
  {#each APP_DIALOGS as dialog (dialog.id)}
    <dialog.component />
  {/each}
  <!-- Without the side bar, and over a dialog. -->
  <Notices place="floating" />
</Tooltip.Provider>

<style>
  /* Areas ask how wide the content is with container queries. What is fixed in it stands in it (the
     Git tab's commit pane over the island's place: `island`). */
  .content {
    container: content / inline-size;
    contain: layout;
  }
  /* A problem's strip is the sheet's top band, on the card's tone (ProblemStrip): the tab on screen
     grows out of it, in that tone (Tab). */
  .column:has(> .content > .sheet > :global([data-problem])) {
    --tab-ground: var(--card);
  }
</style>
