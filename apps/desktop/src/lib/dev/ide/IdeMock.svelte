<script lang="ts">
  // DEV ONLY (W3-13 phase A2, docs/design/ide-layout.md). The whole window as the IDE layout
  // proposes it: the title bar as the one tab strip (the chat is its pinned first tab), the
  // sidebar as today (projects and their chats), the centre showing the active tab, the
  // bottom panel under the centre, and the right context panel (this chat above the
  // project). The real Sidebar, ChatView (its header hidden) and the chat's panel views
  // render inside; the rest is a static picture from fixtures.ts.
  import ChatView from '$lib/components/ChatView.svelte';
  import Home from '$lib/components/Home.svelte';
  import Sidebar from '$lib/components/Sidebar.svelte';
  import { app, sessions, ui } from '$lib/stores';
  import { cn } from '$lib/utils';
  import { FILES } from './fixtures';
  import MockBottomPanel from './MockBottomPanel.svelte';
  import MockContextPanel from './MockContextPanel.svelte';
  import MockDiff from './MockDiff.svelte';
  import MockEditor from './MockEditor.svelte';
  import MockRepoView from './MockRepoView.svelte';
  import MockTabsCompare from './MockTabsCompare.svelte';
  import MockTitleBar from './MockTitleBar.svelte';
  import PathLinks from './PathLinks.svelte';
  import { ide, pathLine } from './scene.svelte';

  let scene = $derived(ide.scene);
  let chat = $derived(ui.chatId ? app.chat(ui.chatId) : undefined);
  let live = $derived(chat ? sessions.get(chat.session.id) : undefined);
  let project = $derived(chat ? app.project(chat.session.projectId) : undefined);
  let cwd = $derived(live?.init?.cwd ?? project?.path ?? null);
  let chatTitle = $derived(chat?.session.title ?? '');
</script>

{#if scene}
  <MockTitleBar {scene} {chat} />
  {#if scene.compare}
    <MockTabsCompare {scene} {chat} />
  {:else}
    <div class="relative flex min-h-0 flex-1">
      {#if ui.sidebarOpen}
        <Sidebar />
      {/if}

      <div class="flex min-w-0 flex-1 flex-col">
        <div class="relative min-h-0 flex-1">
          {#each scene.tabs as tab (tab.id)}
            {@const file = tab.file ? FILES[tab.file] : undefined}
            <!-- A tab off screen stays mounted (the chat keeps its scroll and draft). -->
            <section
              class={cn('absolute inset-0', tab.id !== scene.active && 'hidden')}
              data-ide-tab={tab.kind}
              aria-label={tab.title || chatTitle}
            >
              {#if tab.kind === 'chat'}
                {#if chat}
                  {#key chat.session.id}
                    <ChatView {chat} />
                  {/key}
                {:else}
                  <Home />
                {/if}
              {:else if tab.kind === 'file' && file}
                <MockEditor {file} {chatTitle} dirty={tab.dirty} goTo={tab.preview ? pathLine.line : null} />
              {:else if tab.kind === 'diff'}
                <MockDiff />
              {:else if tab.kind === 'repo'}
                <MockRepoView repoName={tab.file ?? ''} {chatTitle} />
              {/if}
            </section>
          {/each}
        </div>
        {#if scene.bottom}
          <MockBottomPanel tab={scene.bottom} />
        {/if}
      </div>

      {#if scene.panel !== 'closed'}
        <!-- Under 1100 px the panel floats over the centre; Esc or the title-bar toggle closes it. -->
        <div
          class={cn(
            'flex',
            scene.panel === 'docked' && 'border-l border-border',
            scene.panel === 'overlay' &&
              'absolute top-2 right-2 bottom-2 z-10 overflow-hidden rounded-xl border border-border-strong shadow-popover',
          )}
        >
          <MockContextPanel {scene} session={live} {cwd} project={project?.name ?? ''} />
        </div>
      {/if}
    </div>
  {/if}
  {#if scene.paths}
    <PathLinks />
  {/if}
{/if}

<style>
  /* The chat header row moves into the title bar (the chat tab) and the composer chips. */
  section[data-ide-tab='chat'] :global(section > header:first-child) {
    display: none;
  }
  /* The shell owns the right panel in this layout: the chat view's own copy stays hidden. */
  section[data-ide-tab='chat'] > :global(div > aside) {
    display: none;
  }
</style>
