<script lang="ts">
  // The centre (W3-13 phase B): the active tab of the project's set, one at a time (no
  // splits). Chat tabs stay mounted while another tab shows, so a chat keeps its scroll,
  // its draft and its live rows; other tabs mount when shown (they read again then).
  import { layout } from '$lib/stores';
  import { cn } from '$lib/utils';
  import ViewerFrames from '../workspace/ViewerFrames.svelte';
  import { CENTER_TAB_VIEWS } from './tab-kinds';

  let set = $derived(layout.set);
</script>

<main class="relative min-h-0 min-w-0 flex-1" data-center>
  {#each set.tabs as tab (tab.id)}
    {@const active = tab.id === set.active}
    {#if tab.kind === 'chat' || active}
      {@const View = CENTER_TAB_VIEWS[tab.kind]}
      <!-- A hidden chat keeps its layout (invisible, not display:none), so its windowed list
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
    {/if}
  {/each}
  <!-- W4-01: the viewer frames, over their tabs' slots (they survive a hidden tab). -->
  <ViewerFrames />
</main>
