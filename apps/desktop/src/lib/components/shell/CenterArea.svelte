<script lang="ts">
  // The centre: the active tab's view, and the views that stay mounted, hidden, while another tab
  // shows (kept.ts): its set's head chat, and the last Git and file views of any project. With a
  // page beside the chat both show, in the two columns of browser/split.ts. While the window loads
  // it is empty, and a spinner says so when that takes a while (LoadingState).
  import { chatWidth } from '$lib/browser/split';
  import { LoadingState, ResizeHandle } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { TabRef } from '$lib/layout/strip';
  import { layout } from '$lib/stores';
  import { PANES } from '$lib/stores/layout.svelte';
  import { cn } from '$lib/utils';
  import ViewerFrames from '../viewers/ViewerFrames.svelte';
  import { KeptViews } from './kept';
  import { TABS, tabLabel } from './registry';
  import { ready } from './start';

  const t = i18n.t;

  // Bookkeeping, not state: read as the list is made.
  const kept = new KeptViews();
  $effect.pre(() => {
    if (ready()) kept.shown(layout.active);
  });

  /** The tabs with a mounted view. */
  let mounted = $derived.by(() => {
    if (!ready()) return [];
    return kept.mounted({
      active: layout.active,
      tabs: layout.tabs,
      all: layout.allTabs,
      keptChat: layout.keptChat,
    });
  });

  // The edge between the chat and the page moves: the window keeps the chat's share, per mille.
  const SHARE = PANES.chatBeside;
  let share = $derived(layout.paneWidth('chatBeside') ?? SHARE.default);
  let column = $derived(chatWidth(layout.contentWidth, share / 1000));
  const mille = (at: number) =>
    layout.contentWidth > 0 ? Math.round((at / layout.contentWidth) * 1000) : SHARE.default;
  function keep(at: number): void {
    const next = mille(at);
    layout.setPaneWidth('chatBeside', next === SHARE.default ? null : next);
  }

  /** On screen: the active tab, and the chat beside a page. */
  const visible = (tab: TabRef): boolean =>
    tab.id === layout.active.id || (tab.kind === 'chat' && layout.beside);

  function place(tab: TabRef): string | undefined {
    if (!layout.beside) return undefined;
    return tab.kind === 'chat' ? `right: calc(100% - ${column}px)` : `left: ${column}px`;
  }
</script>

<main class="relative min-h-0 min-w-0 flex-1" data-center>
  {#each mounted as tab (tab.id)}
    {@const on = visible(tab)}
    {@const View = TABS[tab.kind].view}
    <!-- A hidden view keeps its layout (invisible, not display:none), so a chat's windowed list
         keeps its measures and its scroll; inert keeps keys and focus out of it. It is the panel of
         its tab in the strip, not a region beside the view it holds, which has the same name. -->
    <div
      role="tabpanel"
      class={cn(
        'absolute inset-0',
        !on && 'pointer-events-none invisible',
        on && layout.beside && tab.kind === 'chat' && 'border-r border-line',
      )}
      style={on ? place(tab) : undefined}
      inert={!on}
      aria-hidden={!on}
      aria-label={tabLabel(tab)}
      data-center-view={tab.kind}
      data-tab-view={tab.id}
    >
      <View {tab} visible={on} />
    </div>
  {/each}
  {#if layout.beside}
    <ResizeHandle
      axis="x"
      class="absolute inset-y-0 -ml-[3px]"
      style="left: {column}px"
      label={t('browser.bar.besideWidth')}
      value={column}
      min={chatWidth(layout.contentWidth, SHARE.min / 1000)}
      max={chatWidth(layout.contentWidth, SHARE.max / 1000)}
      default={chatWidth(layout.contentWidth)}
      onchange={(at) => layout.setPaneWidth('chatBeside', mille(at), false)}
      onend={keep}
      onreset={() => layout.setPaneWidth('chatBeside', null)}
      data-beside-edge
    />
  {/if}
  {#if !ready()}
    <div class="absolute inset-0 flex" data-center-loading><LoadingState scale="page" /></div>
  {/if}
  <!-- The viewer frames, over their tabs' slots: they survive a hidden tab. -->
  <ViewerFrames />
</main>
