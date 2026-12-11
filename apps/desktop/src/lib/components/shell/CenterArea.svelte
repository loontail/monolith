<script lang="ts">
  // The centre, the views' place in the row of islands (layout/island.svelte.ts): the active tab's
  // view, and the views that stay mounted, hidden, while another tab shows (kept.ts): its set's head
  // chat, and the last Git and file views of any project. A view of one island is that island, the
  // main one; one of several draws them itself (`TabEntry.islands`). With a page beside the chat both
  // show, each an island, in the two columns of browser/split.ts, the frame between them their edge;
  // the page's is the main one then. While the window loads it is an empty island, and a spinner says
  // so when that takes a while (LoadingState).
  //
  // A tab a press chose shows its view a frame after that press: the frame of the press is painted
  // first, the tab or the row chosen and pressed, as a chat's is (chat/shown.svelte.ts), and the view
  // that showed stays through it as it stood (its width held, whatever the right column does
  // meanwhile). So a view that takes tens of milliseconds to make or to lay out again (Git, the Inbox,
  // a file) never holds back the frame of the press. A chat's and New chat's views come at once (each
  // makes what costs after its own frame), so do a page's and the view after one (the chat stands
  // beside a page), and any view where the one that showed is no tab of the set any more. The view
  // that stays is on its way out (`data-tab-leaving`): the keys in it go to the tab that came
  // (shell/focus.ts), as they go from a view made inert. It is not made inert itself: a viewer in it
  // (a PDF, an HTML file) would give its frame back and leave a blank place through that frame
  // (ViewerFrame).
  import { untrack } from 'svelte';
  import { afterPaint } from '$lib/afterPaint';
  import { chatWidth } from '$lib/browser/split';
  import { Island, IslandGap, LoadingState } from '@monolith/design-system';
  import { i18n } from '$lib/i18n/index.svelte';
  import { ISLAND_GAP, islands } from '@monolith/design-system/islands';
  import type { TabKind, TabRef } from '$lib/layout/strip';
  import { layout } from '$lib/stores';
  import { PANES } from '$lib/stores/layout.svelte';
  import { cn } from '@monolith/design-system/utils';
  import ViewerFrames from '../viewers/ViewerFrames.svelte';
  import { KeptViews } from './kept';
  import { TABS, tabLabel } from './registry';
  import { ready } from './start';

  const t = i18n.t;

  // Bookkeeping, not state: read as the list is made.
  const kept = new KeptViews();

  /** The kinds whose view comes in the frame of the press that chose their tab. */
  const AT_ONCE: ReadonlySet<TabKind> = new Set(['chat', 'new', 'browser']);

  /** The centre's width, which the view that stays through a press's frame keeps. */
  let width = $state(0);
  /** The view that stays on screen while the one of the tab a press chose waits for that frame. */
  let held = $state.raw<{ tab: TabRef; width: number } | null>(null);
  /** The tab whose view showed last: bookkeeping. */
  let showing: TabRef | null = null;
  let activeId = $derived(ready() ? layout.active.id : null);

  /**
   * `tab`'s view may stay on screen: it is a tab of the set on screen still, or the Inbox, a tab the
   * press took from the strip as it went (nothing of it goes with its tab).
   */
  const stays = (tab: TabRef) =>
    tab.kind === 'inbox' || layout.tabs.some((other) => other.id === tab.id && other.kind === tab.kind);

  /** The view of `to` waits for the frame of the press, the view of `from` staying on screen through it. */
  function waits(to: TabRef, from: TabRef): boolean {
    return !AT_ONCE.has(to.kind) && from.kind !== 'browser' && stays(from);
  }

  $effect.pre(() => {
    const id = activeId;
    if (id === null) return;
    return untrack(() => {
      const to = layout.active;
      const from = held?.tab ?? showing;
      if (from === null || from.id === id || !waits(to, from)) {
        showing = to;
        kept.shown(to);
        held = null;
        return undefined;
      }
      held = { tab: from, width: held?.width ?? width };
      return afterPaint(() => {
        showing = layout.active;
        kept.shown(showing);
        held = null;
      });
    });
  });

  /**
   * The tab whose view is on screen: the active one, or the one that stays through a press's frame
   * while it may (one closed meanwhile gives way at once).
   */
  let shown = $derived(held !== null && stays(held.tab) ? held.tab : layout.active);

  /** The tabs with a mounted view. */
  let mounted = $derived.by(() => {
    if (!ready()) return [];
    return kept.mounted({
      active: shown,
      tabs: layout.tabs,
      all: layout.allTabs,
      keptChat: layout.keptChat,
      held: shown === layout.active ? null : shown,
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

  /**
   * A view kept behind another tab: unseen, untouched, and skipped by the engine; marked `data-kept`,
   * so what measures in it waits until it shows (ui/keptView.ts).
   */
  const HIDDEN = 'pointer-events-none invisible [content-visibility:hidden]';

  /** On screen: the active tab (or the one that stays through a press's frame), and the chat beside a page. */
  const visible = (tab: TabRef): boolean => tab.id === shown.id || (tab.kind === 'chat' && layout.beside);
  /** The view that stays through the frame of a press that chose another tab: on its way out. */
  const leaving = (tab: TabRef): boolean => tab.id === shown.id && shown.id !== layout.active.id;
  /** The chat beside a page: an island as high as the row, beside the page's. */
  const besidePage = (tab: TabRef): boolean => layout.beside && tab.kind === 'chat';

  function place(tab: TabRef): string | undefined {
    // The view that stays through a press's frame keeps its width, a column that goes beside it too.
    if (held !== null && tab.id === shown.id && tab.id === held.tab.id && held.width > 0)
      return `right: auto; width: ${held.width}px`;
    if (!layout.beside) return undefined;
    return tab.kind === 'chat' ? `right: calc(100% - ${column}px)` : `left: ${column + ISLAND_GAP}px`;
  }
</script>

<main class="absolute inset-0" bind:clientWidth={width} data-center>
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
        style={on ? place(tab) : undefined}
        inert={!on}
        aria-hidden={!on}
        data-kept={on ? undefined : ''}
        aria-label={tabLabel(tab)}
        data-center-view={tab.kind}
        data-tab-view={tab.id}
        data-tab-leaving={on && leaving(tab) ? '' : undefined}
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
        data-kept={on ? undefined : ''}
        aria-label={tabLabel(tab)}
        data-center-view={tab.kind}
        data-tab-view={tab.id}
        data-tab-leaving={on && leaving(tab) ? '' : undefined}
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
