<script lang="ts">
  // The centre: the active tab's view. The registry says which views stay mounted
  // while another tab of the chat's set shows: its chat always (its scroll, its draft, its live
  // rows), Git for the last three; the chat also while New chat's set shows. With a page beside the
  // chat both show, in the two columns of browser/split.ts. While the window loads it is empty, and
  // a spinner says so when that takes a while.
  import { chatWidth } from '$lib/browser/split';
  import { Spinner } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { TabRef } from '$lib/layout/strip';
  import { layout } from '$lib/stores';
  import { cn } from '$lib/utils';
  import ViewerFrames from '../viewers/ViewerFrames.svelte';
  import { KEPT_VIEWS, TABS, tabTitle } from './registry';
  import { ready } from './start';

  const t = i18n.t;
  /** Loading for longer than this is told. */
  const SPINNER_MS = 300;

  let slow = $state(false);
  $effect(() => {
    if (ready()) return;
    const timer = setTimeout(() => (slow = true), SPINNER_MS);
    return () => {
      clearTimeout(timer);
      slow = false;
    };
  });

  // Bookkeeping, not state: read as the list is made.
  // eslint-disable-next-line svelte/prefer-svelte-reactivity
  const shown = new Set<string>();
  $effect.pre(() => {
    if (ready()) shown.add(layout.active.id);
  });

  /** The tabs with a mounted view. */
  let mounted = $derived.by(() => {
    if (!ready()) return [];
    const active = layout.active.id;
    const recent = layout.recent.filter((id) =>
      layout.tabs.some((tab) => tab.id === id && TABS[tab.kind].keep === 'recent'),
    );
    // A tab that never was on screen has nothing to keep.
    const kept = recent.filter((id) => shown.has(id)).slice(0, KEPT_VIEWS);
    const own = layout.tabs.filter(
      (tab) => tab.id === active || TABS[tab.kind].keep === 'always' || kept.includes(tab.id),
    );
    // New chat's tabs: the chat that showed before them stays, hidden, for the way back.
    return layout.keptChat ? [...own, layout.keptChat] : own;
  });

  let column = $derived(chatWidth(layout.contentWidth));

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
      aria-label={tabTitle(tab)}
      data-center-view={tab.kind}
      data-tab-view={tab.id}
    >
      <View {tab} visible={on} />
    </div>
  {/each}
  {#if slow}
    <div
      class="absolute inset-0 grid place-items-center"
      role="status"
      aria-label={t('ui.loading')}
      data-center-loading
    >
      <Spinner />
    </div>
  {/if}
  <!-- The viewer frames, over their tabs' slots: they survive a hidden tab. -->
  <ViewerFrames />
</main>
