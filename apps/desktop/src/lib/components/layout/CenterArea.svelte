<script lang="ts">
  // The centre: the active tab's view. The registry says which views stay mounted while another
  // tab shows: a chat always (its scroll, its draft and its live rows), Git for the last three.
  import { layout } from '$lib/stores';
  import { cn } from '$lib/utils';
  import { KEPT_VIEWS, TABS } from '../shell/registry';
  import ViewerFrames from '../workspace/ViewerFrames.svelte';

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
  // Bookkeeping, not state: read as the list is made.
  // eslint-disable-next-line svelte/prefer-svelte-reactivity
  const shown = new Set<string>();
  $effect.pre(() => {
    shown.add(layout.active.id);
  });
</script>

<main class="relative min-h-0 min-w-0 flex-1" data-center>
  {#each mounted as tab (tab.id)}
    {@const active = tab.id === layout.active.id}
    {@const View = TABS[tab.kind].view}
    <!-- A hidden view keeps its layout (invisible, not display:none), so a chat's windowed list
         keeps its measures and scroll; inert keeps keys and focus out of it. -->
    <section
      class={cn('absolute inset-0', !active && 'pointer-events-none invisible')}
      inert={!active}
      aria-hidden={!active}
      data-center-view={tab.kind}
      data-tab-view={tab.id}
    >
      <View {tab} visible={active} />
    </section>
  {/each}
  <!-- W4-01: the viewer frames, over their tabs' slots (they survive a hidden tab). -->
  <ViewerFrames />
</main>
