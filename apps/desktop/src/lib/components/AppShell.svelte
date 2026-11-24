<script lang="ts">
  // The window (docs/design/ui-v2.md 2; W3-13 phase B, docs/design/ide-layout.md): the title
  // bar with the project's tabs, then the sidebar (projects and their chats), the centre with
  // the active tab and the bottom panel under it (the user's terminals, W3-15), and the
  // context panel beside it (this chat above its project). Under 1100 px the context panel
  // floats over the centre. The slim status bar runs along the bottom (W3-11; ui-v2 R6 removed
  // the old one). After a reload the chats that still run are attached (reads only), and the
  // taskbar count and the tray icon follow the chats that wait (W3-11, AI-4).
  import { onMount, untrack } from 'svelte';
  import * as Tooltip from '$lib/components/ui/tooltip/index.js';
  import { shortcutFor, tabNumber } from '$lib/keys';
  import { CHAT_TAB, closable } from '$lib/layout/tabs';
  import { agentsIn, anyWorking, needsYouCount } from '$lib/attention/model';
  import { quitFlow } from '$lib/quit';
  import { accounts, app, attention, browser, cli, layout, sessions, settings, ui, win } from '$lib/stores';
  import { effectiveTheme } from '$lib/stores/settings.svelte';
  import type { ProjectView } from '$lib/stores/ui.svelte';
  import { PROJECT_VIEWS } from '$lib/stores/ui.svelte';
  import AddAccountDialog from './accounts/AddAccountDialog.svelte';
  import TerminalDialog from './accounts/TerminalDialog.svelte';
  import CommandPalette from './CommandPalette.svelte';
  import LinkDialog from './LinkDialog.svelte';
  import Notices from './Notices.svelte';
  import QuitDialog from './QuitDialog.svelte';
  import RemoveProjectDialog from './RemoveProjectDialog.svelte';
  import UnsavedDialog from './workspace/UnsavedDialog.svelte';
  import QuickOpen from './workspace/QuickOpen.svelte';
  import { files } from '$lib/workspace/files';
  import { quickOpen } from '$lib/workspace/quickOpenState.svelte';
  import SettingsDialog from './SettingsDialog.svelte';
  import Sidebar from './Sidebar.svelte';
  import StatusBar from './StatusBar.svelte';
  import TitleBar from './TitleBar.svelte';
  import TrustDialog from './chat/TrustDialog.svelte';
  import GitHookDialog from './git/HookDialog.svelte';
  import BottomPanel from './layout/BottomPanel.svelte';
  import CenterArea from './layout/CenterArea.svelte';
  import ContextPanel from './layout/ContextPanel.svelte';
  import { shownProjectViews } from './layout/project-views';
  import CompactDialog from './chat/CompactDialog.svelte';
  import DeleteChatDialog from './chat/lifecycle/DeleteChatDialog.svelte';
  import BranchDialog from './chat/branch/BranchDialog.svelte';
  import CreateWorktreeDialog from './worktrees/CreateWorktreeDialog.svelte';
  import RemoveWorktreeDialog from './worktrees/RemoveWorktreeDialog.svelte';

  let prefersDark = $state(true);
  let chat = $derived(ui.chatId ? app.chat(ui.chatId) : undefined);
  /** The project in view: the open chat's, else the home composer's. */
  let projectId = $derived(chat?.session.projectId ?? ui.composerProjectId);
  /** Under 1100 px the context panel floats; under 1280 px it narrows (ide-layout.md §10). */
  let overlay = $state(false);
  let narrow = $state(false);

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
    const medium = window.matchMedia('(max-width: 1279.98px)');
    const onWidth = () => {
      overlay = small.matches;
      narrow = medium.matches;
    };
    onWidth();
    small.addEventListener('change', onWidth);
    medium.addEventListener('change', onWidth);
    return () => {
      query.removeEventListener('change', onChange);
      small.removeEventListener('change', onWidth);
      medium.removeEventListener('change', onWidth);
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
    await app.load();
    // Notification clicks open their chat (or card) from now on (W3-11).
    attention.listen();
    await Promise.all([accounts.load(), cli.load(), cli.loadRuntime(), sessions.refreshCards(null)]);
    // After a webview reload the chats that still run are attached, so their cards, counts
    // and finished turns are known without opening them (reads only; W3-01b follow-up).
    await sessions.attachRunning(app.sessions, ui.chatId);
    // A reloaded window ends the browser pages it cannot show any more (W4-08b).
    await browser.reclaim();
  }

  // What the core should know: the chats that wait, as the Inbox counts them, whether something
  // works, and the files no save holds (the taskbar count, the tray icon, a quit).
  $effect(() => {
    if (!app.loaded) return;
    attention.sync(
      needsYouCount(sessions.inbox, app.sessions),
      anyWorking(app.sessions, (id) => agentsIn(sessions.get(id)?.parts.activity.liveTasks ?? [])),
      files.unsafe,
    );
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

  // The project's tab set shows, and its chat tab follows the sidebar's pick (W3-13).
  $effect(() => {
    const project = projectId;
    const id = ui.chatId;
    untrack(() => {
      layout.use(project);
      layout.followChat(id);
    });
  });

  /** After a tab switch: a chat tab's chat becomes the sidebar's. */
  function syncChat(): void {
    const tab = layout.active;
    if (tab.kind !== 'chat') return;
    const id = layout.chatOf(tab);
    const picked = id ? app.chat(id) : undefined;
    if (picked) ui.openChat(picked.session.id, picked.session.projectId);
    else ui.chatId = null;
  }

  /** W4-08b: the browser tab used last, or a new one; from a browser tab, back. */
  function toggleBrowser(): void {
    const set = layout.set;
    const kindOf = (id: string) => set.tabs.find((tab) => tab.id === id)?.kind;
    const inBrowser = layout.active.kind === 'browser';
    const to = set.recent.find((id) => (kindOf(id) === 'browser') !== inBrowser && kindOf(id) !== undefined);
    if (to) {
      layout.activate(to);
      syncChat();
    } else if (!inBrowser) browser.newTab();
  }

  function showProjectView(view: ProjectView): boolean {
    if (!projectId || !shownProjectViews(PROJECT_VIEWS).some((v) => v.id === view)) return false;
    ui.panelOpen = true;
    layout.patchPanel({ projectView: view, projectFolded: false });
    return true;
  }

  function onkeydown(event: KeyboardEvent): void {
    // While the sign-in console has focus only the reserved chords act (brief 8.7).
    const shortcut = shortcutFor(event, ui.terminalFocused);
    if (!shortcut || shortcut === 'escape') return;
    const n = tabNumber(shortcut);
    if (shortcut === 'files' || shortcut === 'git' || shortcut === 'search') {
      // A view that has not landed yet leaves its chord alone.
      if (!showProjectView(shortcut)) return;
      event.preventDefault();
      return;
    }
    event.preventDefault();
    if (shortcut === 'palette') ui.togglePalette();
    // W4-05: quick open over the project's folder (nothing without a project).
    else if (shortcut === 'quickOpen') {
      ui.paletteOpen = false;
      if (projectId) quickOpen.show();
    } else if (shortcut === 'settings') ui.openSettings();
    else if (shortcut === 'sidebar') ui.sidebarOpen = !ui.sidebarOpen;
    else if (shortcut === 'browser') toggleBrowser();
    else if (shortcut === 'terminal') ui.toggleBottom('terminal');
    else if (shortcut === 'panel') {
      if (projectId) ui.panelOpen = !ui.panelOpen;
    } else if (shortcut === 'newChat') {
      ui.paletteOpen = false;
      ui.newChat();
    } else if (shortcut === 'closeTab') {
      // Never the pinned chat tab (W3-13 Accept).
      if (closable(layout.set.active)) layout.close(layout.set.active);
      syncChat();
    } else if (shortcut === 'reopenTab') {
      layout.reopen();
      syncChat();
    } else if (shortcut === 'nextRecent' || shortcut === 'prevRecent') {
      layout.cycle(shortcut === 'nextRecent' ? 1 : -1, 'recent');
      syncChat();
    } else if (shortcut === 'nextTab' || shortcut === 'prevTab') {
      layout.cycle(shortcut === 'nextTab' ? 1 : -1, 'strip');
      syncChat();
    } else if (shortcut === 'chatTab') {
      layout.activate(CHAT_TAB);
      syncChat();
    } else if (n) {
      const tab = layout.set.tabs[n - 1];
      if (tab) {
        layout.activate(tab.id);
        syncChat();
      }
    }
  }

  let showPanel = $derived(ui.panelOpen && !!projectId);
</script>

<svelte:window {onkeydown} />

<Tooltip.Provider delayDuration={300}>
  <div class="flex h-screen flex-col overflow-hidden bg-background">
    <TitleBar />
    <div class="relative flex min-h-0 flex-1">
      {#if ui.sidebarOpen}
        <Sidebar />
      {/if}
      <div class="flex min-w-0 flex-1 flex-col">
        <CenterArea />
        <BottomPanel />
      </div>
      {#if showPanel && !overlay}
        <ContextPanel {narrow} />
      {:else if showPanel}
        <!-- Under 1100 px: a card over the centre, under the title bar (ide-layout.md §10). -->
        <div class="absolute top-2 right-2 bottom-2 z-30 flex" data-context-overlay>
          <ContextPanel overlay narrow />
        </div>
      {/if}
    </div>
    <StatusBar />
  </div>

  <CommandPalette />
  <QuickOpen {projectId} {chat} />
  <SettingsDialog />
  <RemoveProjectDialog />
  <!-- W3-14: closing a file tab with unsaved edits. -->
  <UnsavedDialog />
  <AddAccountDialog />
  <LinkDialog />
  <QuitDialog />
  <CreateWorktreeDialog />
  <RemoveWorktreeDialog />
  <TrustDialog />
  <GitHookDialog />
  <DeleteChatDialog />
  <CompactDialog />
  <BranchDialog />
  <TerminalDialog />
  <Notices />
</Tooltip.Provider>
