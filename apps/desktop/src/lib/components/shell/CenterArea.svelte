<script lang="ts">
  // The centre (shell.md 5.6): the active tab's view. The registry says which views stay mounted
  // while another tab shows: a chat always (its scroll, its draft, its live rows), Git for the last
  // three. With a page beside the chat both show, in the two columns of browser/split.ts.
  import { chatWidth } from '$lib/browser/split';
  import type { TabRef } from '$lib/layout/strip';
  import { layout } from '$lib/stores';
  import { cn } from '$lib/utils';
  import ViewerFrames from '../workspace/ViewerFrames.svelte';
  import { KEPT_VIEWS, TABS, tabTitle } from './registry';

  // Bookkeeping, not state: read as the list is made.
  // eslint-disable-next-line svelte/prefer-svelte-reactivity
  const shown = new Set<string>();
  $effect.pre(() => {
    shown.add(layout.active.id);
  });

  /** The tabs with a mounted view. */
  let mounted = $derived.by(() => {
    const active = layout.active.id;
    const recent = layout.set.recent.filter((id) =>
      layout.tabs.some((tab) => tab.id === id && TABS[tab.kind].keep === 'recent'),
    );
    // A tab that never was on screen has nothing to keep.
    const kept = recent.filter((id) => shown.has(id)).slice(0, KEPT_VIEWS);
    return layout.tabs.filter(
      (tab) => tab.id === active || TABS[tab.kind].keep === 'always' || kept.includes(tab.id),
    );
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
         keeps its measures and its scroll; inert keeps keys and focus out of it. -->
    <section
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
    </section>
  {/each}
  <!-- The viewer frames, over their tabs' slots: they survive a hidden tab. -->
  <ViewerFrames />
</main>
