<script lang="ts">
  import { onMount } from 'svelte';
  import { i18n, resolveLocale } from '$lib/i18n/index.svelte';
  import { shortcutFor } from '$lib/keys';
  import { app, links, settings, ui } from '$lib/stores';
  import { effectiveTheme } from '$lib/stores/settings.svelte';
  import CommandPalette from './CommandPalette.svelte';
  import LinkDialog from './LinkDialog.svelte';
  import RightDock from './RightDock.svelte';
  import SessionArea from './SessionArea.svelte';
  import SettingsView from './SettingsView.svelte';
  import Sidebar from './Sidebar.svelte';
  import StatusBar from './StatusBar.svelte';

  let prefersDark = $state(true);

  onMount(() => {
    void app.load();
    settings.load().catch(() => {
      // Unreachable core: AppStore.load reports it; the defaults stay.
    });
    const query = window.matchMedia('(prefers-color-scheme: dark)');
    prefersDark = query.matches;
    const onChange = (event: MediaQueryListEvent) => (prefersDark = event.matches);
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  });

  $effect(() => {
    document.documentElement.dataset.theme = effectiveTheme(settings.theme, prefersDark);
  });

  $effect(() => {
    const locale = resolveLocale(settings.language, app.info?.osLocale ?? navigator.language);
    i18n.locale = locale;
    document.documentElement.lang = locale;
  });

  function onkeydown(event: KeyboardEvent): void {
    const shortcut = shortcutFor(event);
    if (!shortcut) return;
    if (shortcut === 'palette') {
      event.preventDefault();
      ui.paletteOpen = !ui.paletteOpen;
    } else if (shortcut === 'settings') {
      event.preventDefault();
      ui.openSettings();
    } else if (shortcut === 'escape') {
      // Open dialogs close themselves on Escape; only then does the settings view close.
      if (ui.paletteOpen || links.pending || links.problem) return;
      if (ui.view === 'settings') {
        event.preventDefault();
        ui.closeSettings();
      }
    }
  }
</script>

<svelte:window {onkeydown} />

<div class="shell">
  <Sidebar />
  <main class="main">
    {#if ui.view === 'settings'}
      <SettingsView />
    {:else}
      <SessionArea />
    {/if}
  </main>
  <RightDock />
  <StatusBar />
</div>

<CommandPalette />
<LinkDialog />

<style>
  .shell {
    display: grid;
    grid-template-columns: var(--sidebar-w) minmax(0, 1fr) auto;
    grid-template-rows: minmax(0, 1fr) var(--status-h);
    grid-template-areas:
      'sidebar main dock'
      'status status status';
    height: 100vh;
  }
  .main {
    grid-area: main;
    min-width: 0;
    min-height: 0;
    overflow: hidden;
  }
</style>
