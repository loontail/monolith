<script lang="ts">
  // The window is a quiet frame (the title bar of its whole width, with the side bar's toggle and the
  // one tab strip, whose tab on screen is a plate on it, and the side bar under it) round a row of
  // islands, the rounded sheets all work stands on (layout/island.svelte.ts): the active tab's view,
  // one island or a row of its own (`TabEntry.islands`), and beside it the right column's island; 8 px
  // of the frame between two of them and no line. The terminal stands in the foot of the view's main island, under a line, and
  // the island's content ends over it (`--terminal-room`). A problem's strip is an island of its own
  // over the row. Where the column has no room beside the view (`layout.floats`: a window under
  // 1100 px, Git short of room for its graph) it floats over the view's right side instead, an island
  // with its shadow. The islands stand flush with the side bar and 8 px from the window's other edges
  // (8 from its left too while the side bar is folded). Under glass the islands stand opaque on the
  // frame with a rim and a shadow (lib/glass.ts: `data-glass` on the root); the frame is the app's
  // own drawing, glowing with the colour of the project in view (lib/frame.ts, `followFrame`), and
  // each pane paints it under its frost where the frame has it (lib/frost.ts, `anchorFrost`).
  import { onMount, untrack } from 'svelte';
  import { anyWorking } from '$lib/attention/model';
  import { colorScheme, paneHasKeys, paneKey } from '$lib/browser/model';
  import { browserPort } from '$lib/browser/port';
  import { ErrorState, Island, Tooltip } from '$lib/components/ui';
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
  import { anchorFrost } from '$lib/frost';
  import { followGlass, type GlassFollow } from '$lib/glass';
  import { followPress } from '$lib/pressLight';
  import { followFrame } from './projectInView.svelte';
  import { applyLook } from '$lib/theme.svelte';
  import { cn } from '$lib/utils';
  import { islands } from '$lib/layout/island.svelte';
  import { clampTerminal } from '$lib/stores/layout.svelte';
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
  /** Under 1100 px the right column floats beside every tab but Git, which has its own rule. */
  let narrow = $state(false);
  /** Of the content column: it decides what stands beside what. */
  let contentWidth = $state(0);
  /** What the view's islands and the terminal in the main one's foot share. */
  let mainHeight = $state(800);
  /** How much of the main island's foot the terminal takes, px: none while it is closed. */
  let terminalRoom = $derived(layout.terminalOpen ? clampTerminal(layout.terminalHeight, mainHeight) : 0);

  let glass: GlassFollow | null = null;

  onMount(() => {
    glass = followGlass(document.documentElement);
    const stopPress = followPress(document.documentElement);
    const stopFrame = followFrame(document.documentElement);
    const stopFrost = anchorFrost(document.documentElement);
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
      stopPress();
      glass?.stop();
      stopFrame();
      stopFrost();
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
  <div class="flex h-screen flex-col overflow-hidden surface-window">
    <TitleBar />
    <div class="flex min-h-0 flex-1">
      <SideBar />
      <!-- The islands' place: a problem's strip over the row, then the view's islands and the right
           panel's. -->
      <div
        class={cn(
          'content flex min-h-0 min-w-0 flex-1 flex-col mr-frame-gap mb-frame-gap',
          !layout.sideBar && 'ml-frame-gap',
        )}
        bind:clientWidth={contentWidth}
        data-measure="content"
      >
        <ProblemStrip />
        <div class="relative flex min-h-0 min-w-0 flex-1" data-islands>
          <!-- The view's islands, and the terminal in the main one's foot. -->
          <div
            class="relative min-h-0 min-w-0 flex-1"
            style:--terminal-room="{terminalRoom}px"
            bind:clientHeight={mainHeight}
            data-measure="main"
          >
            {#if noCore()}
              <Island main class="absolute inset-0">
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
              </Island>
            {:else}
              <CenterArea />
            {/if}
            <TerminalPlace centre={mainHeight} span={islands.main} />
          </div>
          {#if layout.panelShown}<RightPanel floating={layout.floats} />{/if}
        </div>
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
  /* Areas ask how wide the content is with container queries. */
  .content {
    container: content / inline-size;
  }
</style>
