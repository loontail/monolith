<script lang="ts">
  // The window (docs/design/redesign/shell.md; ADR 0030): the title bar with the one tab strip,
  // then the side bar, the centre with the active tab and the terminal panel under it, and the
  // right panel beside it, which floats over the centre under 1100 px. The old chrome stands
  // here until SH-2 draws the new one. After a reload the chats that still run are attached
  // (reads only), and the taskbar count and the tray icon follow the chats that need the user.
  import { onMount, untrack } from 'svelte';
  import * as Tooltip from '$lib/components/ui/tooltip/index.js';
  import { anyWorking } from '$lib/attention/model';
  import { colorScheme, paneKey } from '$lib/browser/model';
  import { browserPort } from '$lib/browser/port';
  import { modalOpen } from '$lib/keys/modal';
  import { quitFlow } from '$lib/quit';
  import {
    accounts,
    app,
    attention,
    browser,
    cli,
    keymap,
    layout,
    sessions,
    settings,
    ui,
    waitingChats,
    win,
  } from '$lib/stores';
  import { applyLook } from '$lib/theme.svelte';
  import Notices from './Notices.svelte';
  import { files } from '$lib/workspace/files';
  import Sidebar from './Sidebar.svelte';
  import StatusBar from './StatusBar.svelte';
  import TitleBar from './TitleBar.svelte';
  import BottomPanel from './layout/BottomPanel.svelte';
  import CenterArea from './layout/CenterArea.svelte';
  import ContextPanel from './layout/ContextPanel.svelte';
  import { runAction } from './shell/actions';
  import { APP_DIALOGS } from './shell/dialogs';

  let prefersDark = $state(true);
  /** Under 1100 px the right panel floats. */
  let overlay = $state(false);

  onMount(() => {
    void start();
    settings.load().catch(() => {
      // Unreachable core: AppStore.load reports it; the defaults stay.
    });
    const stopWindow = win.init();
    const query = window.matchMedia('(prefers-color-scheme: dark)');
    prefersDark = query.matches;
    const onChange = (event: MediaQueryListEvent) => (prefersDark = event.matches);
    query.addEventListener('change', onChange);
    const small = window.matchMedia('(max-width: 1099.98px)');
    const onWidth = () => (overlay = small.matches);
    onWidth();
    small.addEventListener('change', onWidth);
    // What the last moments changed is written before the page goes.
    const onPageHide = () => layout.flush();
    window.addEventListener('pagehide', onPageHide);
    return () => {
      query.removeEventListener('change', onChange);
      small.removeEventListener('change', onWidth);
      window.removeEventListener('pagehide', onPageHide);
      stopWindow();
      attention.stop();
      quitFlow.stop();
    };
  });

  /** Loads the core's facts and the open cards (a UI reload keeps running chats). */
  async function start(): Promise<void> {
    // Debug builds only: `?devMocks=<scenario>` swaps in the dev mocks ($lib/dev) before
    // anything loads. The whole branch is dropped from production builds.
    if (import.meta.env.DEV) {
      const scenario = new URLSearchParams(window.location.search).get('devMocks');
      if (scenario) {
        const { installDevMocks } = await import('$lib/dev/mocks');
        await installDevMocks(scenario);
      }
    }
    // Quitting works from the first moment (the core asks here, ADR 0027).
    quitFlow.listen();
    void keymap.load();
    await app.load();
    // The tabs as they were left; nothing of them loads before it shows.
    if (!app.unreachable) layout.restore(app);
    // Notification clicks open their chat (or card) from now on (W3-11).
    attention.listen();
    await Promise.all([accounts.load(), cli.load(), cli.loadRuntime(), sessions.refreshCards(null)]);
    // After a webview reload the chats that still run are attached, so their cards, counts
    // and finished turns are known without opening them (reads only; W3-01b follow-up).
    await sessions.attachRunning(app.sessions, layout.chatId);
    // A reloaded window ends the browser pages it cannot show any more (W4-08b).
    await browser.reclaim();
  }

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

  // A chat that disappeared (deleted elsewhere) leaves the window; so do a project's tabs.
  $effect(() => {
    if (!app.loaded || app.unreachable) return;
    const chats = new Set(app.sessions.map((c) => c.session.id));
    const projects = new Set(app.projects.map((p) => p.id));
    untrack(() => {
      if (layout.chatId !== null && !chats.has(layout.chatId)) layout.dropChat(layout.chatId);
      for (const tab of layout.tabs) {
        if (tab.chatId && tab.kind !== 'chat' && !chats.has(tab.chatId)) layout.dropChat(tab.chatId);
      }
      const gone = new Set(layout.tabs.map((tab) => tab.projectId).filter((id) => id && !projects.has(id)));
      for (const id of gone) if (id) layout.dropProject(id);
    });
  });

  // The chat the user looks at has no new result.
  $effect(() => {
    const id = layout.chatOnScreen;
    if (id !== null && win.focused && win.visible) untrack(() => ui.seen(id));
  });

  function onkeydown(event: KeyboardEvent): void {
    if (event.defaultPrevented) return;
    // A page, its bar and its tab keep their own keys (shell.md 2.14).
    if (layout.active.kind === 'browser' && !ui.terminalFocused && paneKey(event)) return;
    const modal = modalOpen() && (ui.search.open ? 'search' : true);
    const action = keymap.match(event, { terminal: ui.terminalFocused, modal, chat: false });
    if (action && runAction(action)) event.preventDefault();
  }
</script>

<svelte:window {onkeydown} />

<Tooltip.Provider delayDuration={300}>
  <div class="flex h-screen flex-col overflow-hidden surface-ground">
    <TitleBar />
    <div class="relative flex min-h-0 flex-1">
      {#if layout.sideBar}
        <Sidebar />
      {/if}
      <div class="flex min-w-0 flex-1 flex-col">
        <CenterArea />
        <BottomPanel />
      </div>
      {#if layout.panelShown && !overlay}
        <ContextPanel />
      {:else if layout.panelShown}
        <!-- Under 1100 px: a card over the centre, under the title bar. -->
        <div class="absolute top-2 right-2 bottom-2 z-float flex" data-context-overlay>
          <ContextPanel overlay />
        </div>
      {/if}
    </div>
    <StatusBar />
  </div>

  {#each APP_DIALOGS as dialog (dialog.id)}
    <dialog.component />
  {/each}
  <Notices />
</Tooltip.Provider>
