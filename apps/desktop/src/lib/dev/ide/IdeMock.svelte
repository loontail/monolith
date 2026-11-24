<script lang="ts">
  // DEV ONLY (W3-13 phase A, docs/design/ide-layout.md). The whole window as the IDE layout
  // proposes it: the title bar as the one tab strip (the chat is its pinned first tab), the
  // sidebar with its view switch, the centre showing one tab or a split pair, the bottom
  // panel under the centre and the chat's right panel beside it. The real Sidebar, ChatView
  // and ChatPanel render inside; the rest is a static picture from fixtures.ts.
  import ChatView from '$lib/components/ChatView.svelte';
  import Home from '$lib/components/Home.svelte';
  import Sidebar from '$lib/components/Sidebar.svelte';
  import ChatPanel from '$lib/components/chat/ChatPanel.svelte';
  import { app, sessions, ui } from '$lib/stores';
  import { cn } from '$lib/utils';
  import { FILES } from './fixtures';
  import MockBottomPanel from './MockBottomPanel.svelte';
  import MockDiff from './MockDiff.svelte';
  import MockEditor from './MockEditor.svelte';
  import MockExplorer from './MockExplorer.svelte';
  import MockGitLog from './MockGitLog.svelte';
  import MockGitView from './MockGitView.svelte';
  import MockTitleBar from './MockTitleBar.svelte';
  import { ide } from './scene.svelte';
  import ViewSwitch from './ViewSwitch.svelte';

  let scene = $derived(ide.scene);
  let chat = $derived(ui.chatId ? app.chat(ui.chatId) : undefined);
  let live = $derived(chat ? sessions.get(chat.session.id) : undefined);
  let project = $derived(chat ? app.project(chat.session.projectId) : undefined);
  let cwd = $derived(live?.init?.cwd ?? project?.path ?? null);
  let chatTitle = $derived(chat?.session.title ?? '');
</script>

{#if scene}
  <MockTitleBar {scene} {chat} />
  <div class="relative flex min-h-0 flex-1">
    {#if ui.sidebarOpen}
      <div class="flex shrink-0 flex-col">
        <ViewSwitch view={scene.view} />
        <div class="flex min-h-0 flex-1">
          {#if scene.view === 'files'}
            <MockExplorer />
          {:else if scene.view === 'git'}
            <MockGitView />
          {:else}
            <Sidebar />
          {/if}
        </div>
      </div>
    {/if}

    <div class="flex min-w-0 flex-1 flex-col">
      <div class="flex min-h-0 flex-1">
        {#each scene.tabs as tab (tab.id)}
          {@const pane = scene.shown.indexOf(tab.id)}
          {@const file = tab.file ? FILES[tab.file] : undefined}
          <!-- A tab off screen stays mounted (the chat keeps its scroll and draft). -->
          <section
            class={cn(
              'relative min-w-0 flex-1',
              pane < 0 && 'hidden',
              pane > 0 && 'border-l border-border',
              pane >= 0 && scene.shown.length > 1 && pane !== scene.focused && 'opacity-[0.97]',
            )}
            style:order={pane}
            data-ide-tab={tab.kind}
            aria-label={tab.title || chatTitle}
          >
            <div class="absolute inset-0">
              {#if tab.kind === 'chat'}
                {#if chat}
                  {#key chat.session.id}
                    <ChatView {chat} />
                  {/key}
                {:else}
                  <Home />
                {/if}
              {:else if tab.kind === 'file' && file}
                <MockEditor {file} {chatTitle} dirty={tab.dirty} />
              {:else if tab.kind === 'diff'}
                <MockDiff />
              {:else if tab.kind === 'git'}
                <MockGitLog {chatTitle} />
              {/if}
            </div>
          </section>
        {/each}
      </div>
      {#if scene.bottom}
        <MockBottomPanel tab={scene.bottom} />
      {/if}
    </div>

    {#if chat && scene.panel !== 'closed'}
      <!-- Under 1100 px the panel floats over the centre; Esc or the title-bar toggle closes it. -->
      <div
        class={cn(
          'flex',
          scene.panel === 'overlay' &&
            'absolute top-2 right-2 bottom-2 z-10 overflow-hidden rounded-xl border border-border-strong shadow-popover',
        )}
        data-ide-panel
        data-overlay={scene.panel === 'overlay'}
      >
        <ChatPanel session={live} {cwd} />
      </div>
    {/if}
  </div>
{/if}

<style>
  /* The chat header row moves into the title bar (the chat tab) and the composer chips. */
  section[data-ide-tab='chat'] :global(section > header:first-child) {
    display: none;
  }
  /* The shell owns the right panel in this layout: the chat view's own copy stays hidden. */
  section[data-ide-tab='chat'] > div > :global(div > aside) {
    display: none;
  }
  /* Without the chat header the panel's tab row needs no 52 px to line up with. */
  div[data-ide-panel] > :global(aside > div > div:first-child) {
    height: 40px;
  }
  div[data-ide-panel][data-overlay='true'] > :global(aside) {
    border-left: 0;
  }
</style>
