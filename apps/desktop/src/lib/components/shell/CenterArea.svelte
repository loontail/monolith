<script lang="ts">
  // The centre, the views' place in the row of islands (layout/island.svelte.ts): the active tab's
  // view, and the views that stay mounted, hidden, while another tab shows (kept.ts): its set's head
  // chat, and the last Git and file views of any project. A view of one island is that island, the
  // main one; one of several draws them itself (`TabEntry.islands`). With a page beside the chat both
  // show, each an island, in the two columns of browser/split.ts, the frame between them their edge;
  // the page's is the main one then. While the window loads it is an empty island, and a spinner says
  // so when that takes a while (LoadingState).
  import { chatWidth } from '$lib/browser/split';
  import { Island, IslandGap, LoadingState } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import { ISLAND_GAP, islands } from '$lib/layout/island.svelte';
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

  // The edge between the chat and the page moves: the window keeps the chat's share of the content's
  // width, per mille; the frame between the two islands is the page's.
  const SHARE = PANES.chatBeside;
  let room = $derived(layout.contentWidth);
  let share = $derived(layout.paneWidth('chatBeside') ?? SHARE.default);
  let column = $derived(chatWidth(room, share / 1000));
  const mille = (at: number) => (room > 0 ? Math.round((at / room) * 1000) : SHARE.default);
  function keep(at: number): void {
    const next = mille(at);
    layout.setPaneWidth('chatBeside', next === SHARE.default ? null : next);
  }
  // Beside the chat the page's island is the main one, where the terminal stands.
  $effect(() => {
    if (layout.beside) return islands.claim({ left: column + ISLAND_GAP, right: 0 });
  });

  /** A view kept behind another tab: unseen, untouched, and skipped by the engine. */
  const HIDDEN = 'pointer-events-none invisible [content-visibility:hidden]';

  /** On screen: the active tab, and the chat beside a page. */
  const visible = (tab: TabRef): boolean =>
    tab.id === layout.active.id || (tab.kind === 'chat' && layout.beside);
  /** The chat beside a page: an island as high as the row, beside the page's. */
  const besidePage = (tab: TabRef): boolean => layout.beside && tab.kind === 'chat';

  function place(tab: TabRef): string | undefined {
    if (!layout.beside) return undefined;
    return tab.kind === 'chat' ? `right: calc(100% - ${column}px)` : `left: ${column + ISLAND_GAP}px`;
  }
</script>

<main class="absolute inset-0" data-center>
  {#each mounted as tab (tab.id)}
    {@const on = visible(tab)}
    {@const View = TABS[tab.kind].view}
    <!-- A hidden view is skipped (invisible, and `content-visibility: hidden`: no style, layout or
         paint of it while another tab shows, at every step of a resize too) but not taken down, as
         display:none would: it keeps what it was laid out as and its scroll, so a chat's windowed
         list keeps its measures. Inert keeps keys and focus out of it, and frost.ts reads nothing
         in it. It is the panel of its tab in the strip, not a region beside the view it holds,
         which has the same name. -->
    {#if TABS[tab.kind].islands}
      <div
        role="tabpanel"
        class={cn('absolute inset-0', !on && HIDDEN)}
        inert={!on}
        aria-hidden={!on}
        aria-label={tabLabel(tab)}
        data-center-view={tab.kind}
        data-tab-view={tab.id}
      >
        <View {tab} visible={on} />
      </div>
    {:else}
      <!-- A file's outline, tree or inspector may stand beside it as an island of its own. -->
      <Island
        main={!besidePage(tab)}
        native={tab.kind === 'browser' && !layout.terminalOpen}
        split={tab.kind === 'file'}
        shown={on}
        role="tabpanel"
        class={cn('absolute inset-0', !on && HIDDEN)}
        style={on ? place(tab) : undefined}
        inert={!on}
        aria-hidden={!on}
        aria-label={tabLabel(tab)}
        data-center-view={tab.kind}
        data-tab-view={tab.id}
      >
        <View {tab} visible={on} />
      </Island>
    {/if}
  {/each}
  {#if layout.beside}
    <!-- The frame between the chat's island and the page's: the chat's edge. -->
    <div class="absolute inset-y-0 flex" style:left="{column}px">
      <IslandGap
        axis="x"
        label={t('browser.bar.besideWidth')}
        value={column}
        min={chatWidth(room, SHARE.min / 1000)}
        max={chatWidth(room, SHARE.max / 1000)}
        default={chatWidth(room)}
        onchange={(at) => layout.setPaneWidth('chatBeside', mille(at), false)}
        onend={keep}
        onreset={() => layout.setPaneWidth('chatBeside', null)}
        data-beside-edge
      />
    </div>
  {/if}
  {#if !ready()}
    <Island main class="absolute inset-0" data-center-loading><LoadingState scale="page" /></Island>
  {/if}
  <!-- The viewer frames, over their tabs' slots: they survive a hidden tab. -->
  <ViewerFrames />
</main>
