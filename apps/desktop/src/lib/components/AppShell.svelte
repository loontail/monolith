<script lang="ts">
  // The window: title bar on top, then the sidebar and the home screen or an open chat
  // (docs/design/ui-v2.md 2), with the bottom panel (the user's terminals, W3-15) under it,
  // hidden until Ctrl+`. No status bar and no dock (R5, R6).
  import { onMount, type Component } from 'svelte';
  import * as Tooltip from '$lib/components/ui/tooltip/index.js';
  import { shortcutFor } from '$lib/keys';
  import { accounts, app, cli, sessions, settings, ui, win } from '$lib/stores';
  import { effectiveTheme } from '$lib/stores/settings.svelte';
  import AddAccountDialog from './accounts/AddAccountDialog.svelte';
  import TerminalDialog from './accounts/TerminalDialog.svelte';
  import ChatView from './ChatView.svelte';
  import CommandPalette from './CommandPalette.svelte';
  import Home from './Home.svelte';
  import LinkDialog from './LinkDialog.svelte';
  import Notices from './Notices.svelte';
  import QuitDialog from './QuitDialog.svelte';
  import RemoveProjectDialog from './RemoveProjectDialog.svelte';
  import SettingsDialog from './SettingsDialog.svelte';
  import Sidebar from './Sidebar.svelte';
  import TitleBar from './TitleBar.svelte';
  import TrustDialog from './chat/TrustDialog.svelte';
  import BottomPanel from './layout/BottomPanel.svelte';
  import CompactDialog from './chat/CompactDialog.svelte';
  import DeleteChatDialog from './chat/lifecycle/DeleteChatDialog.svelte';
  import BranchDialog from './chat/branch/BranchDialog.svelte';
  import CreateWorktreeDialog from './worktrees/CreateWorktreeDialog.svelte';
  import RemoveWorktreeDialog from './worktrees/RemoveWorktreeDialog.svelte';

  let prefersDark = $state(true);
  let chat = $derived(ui.chatId ? app.chat(ui.chatId) : undefined);
  /** Debug builds only: a dev-mock layout shown instead of the window's own (title bar included). */
  let devLayout = $state<Component | null>(null);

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
    return () => {
      query.removeEventListener('change', onChange);
      stopWindow();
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
        // W3-13 phase A: `ide:<scene>` shows the static IDE layout mock (docs/design/ide-layout.md).
        if (scenario.includes('ide:')) devLayout = (await import('$lib/dev/ide')).ideLayout(scenario);
      }
    }
    await app.load();
    await Promise.all([accounts.load(), cli.load(), cli.loadRuntime(), sessions.refreshCards(null)]);
  }

  // The theme lives in the settings store; no inline script (CSP script-src 'self').
  $effect(() => {
    const theme = effectiveTheme(settings.theme, prefersDark);
    const root = document.documentElement;
    root.classList.toggle('dark', theme === 'dark');
    root.dataset.theme = theme;
  });

  // A chat that disappeared (deleted elsewhere) returns to the home screen.
  $effect(() => {
    if (app.loaded && ui.chatId && !chat) ui.newChat();
  });

  function onkeydown(event: KeyboardEvent): void {
    // While the sign-in console has focus only the reserved Ctrl+Shift chords act (brief 8.7).
    const shortcut = shortcutFor(event, ui.terminalFocused);
    if (!shortcut || shortcut === 'escape') return;
    event.preventDefault();
    if (shortcut === 'palette') ui.togglePalette();
    else if (shortcut === 'settings') ui.openSettings();
    else if (shortcut === 'sidebar') ui.sidebarOpen = !ui.sidebarOpen;
    else if (shortcut === 'terminal') ui.toggleBottom('terminal');
    else if (shortcut === 'newChat') {
      ui.paletteOpen = false;
      ui.newChat();
    }
  }
</script>

<svelte:window {onkeydown} />

<Tooltip.Provider delayDuration={300}>
  <div class="flex h-screen flex-col overflow-hidden bg-background">
    {#if import.meta.env.DEV && devLayout}
      {@const Layout = devLayout}
      <Layout />
    {:else}
      <TitleBar />
      <div class="flex min-h-0 flex-1">
        {#if ui.sidebarOpen}
          <Sidebar />
        {/if}
        <div class="flex min-w-0 flex-1 flex-col">
          <main class="min-h-0 min-w-0 flex-1">
            {#if chat}
              <!-- One view per chat: its scroll position, measured rows and composer state
                 start fresh on a switch (CU-11). -->
              {#key chat.session.id}
                <ChatView {chat} />
              {/key}
            {:else}
              <Home />
            {/if}
          </main>
          <BottomPanel />
        </div>
      </div>
    {/if}
  </div>

  <CommandPalette />
  <SettingsDialog />
  <RemoveProjectDialog />
  <AddAccountDialog />
  <LinkDialog />
  <QuitDialog />
  <CreateWorktreeDialog />
  <RemoveWorktreeDialog />
  <TrustDialog />
  <DeleteChatDialog />
  <CompactDialog />
  <BranchDialog />
  <TerminalDialog />
  <Notices />
</Tooltip.Provider>
