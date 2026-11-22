<script lang="ts">
  // The window: title bar on top, then the sidebar and the home screen or an open chat
  // (docs/design/ui-v2.md 2). No status bar and no dock (R5, R6).
  import { onMount } from 'svelte';
  import * as Tooltip from '$lib/components/ui/tooltip/index.js';
  import { shortcutFor } from '$lib/keys';
  import { app, settings, ui, win } from '$lib/stores';
  import { effectiveTheme } from '$lib/stores/settings.svelte';
  import ChatView from './ChatView.svelte';
  import CommandPalette from './CommandPalette.svelte';
  import Home from './Home.svelte';
  import LinkDialog from './LinkDialog.svelte';
  import Notices from './Notices.svelte';
  import RemoveProjectDialog from './RemoveProjectDialog.svelte';
  import SettingsDialog from './SettingsDialog.svelte';
  import Sidebar from './Sidebar.svelte';
  import TitleBar from './TitleBar.svelte';

  let prefersDark = $state(true);
  let chat = $derived(ui.chatId ? app.chat(ui.chatId) : undefined);

  onMount(() => {
    void app.load();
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
    // No terminal exists yet; once it does, its focus state is passed here (brief 8.7).
    const shortcut = shortcutFor(event, false);
    if (!shortcut || shortcut === 'escape') return;
    event.preventDefault();
    if (shortcut === 'palette') ui.togglePalette();
    else if (shortcut === 'settings') ui.openSettings();
    else if (shortcut === 'sidebar') ui.sidebarOpen = !ui.sidebarOpen;
    else if (shortcut === 'newChat') {
      ui.paletteOpen = false;
      ui.newChat();
    }
  }
</script>

<svelte:window {onkeydown} />

<Tooltip.Provider delayDuration={300}>
  <div class="flex h-screen flex-col overflow-hidden bg-background">
    <TitleBar />
    <div class="flex min-h-0 flex-1">
      {#if ui.sidebarOpen}
        <Sidebar />
      {/if}
      <main class="min-w-0 flex-1">
        {#if chat}
          <ChatView {chat} />
        {:else}
          <Home />
        {/if}
      </main>
    </div>
  </div>

  <CommandPalette />
  <SettingsDialog />
  <RemoveProjectDialog />
  <LinkDialog />
  <Notices />
</Tooltip.Provider>
