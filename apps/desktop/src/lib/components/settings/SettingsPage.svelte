<script lang="ts">
  // A page of the Settings window: its title with its actions, and its groups. It scrolls on its own. Without a title it is the detail of a list (`MasterDetail`).
  import type { Snippet } from 'svelte';
  import { CutText, scrollEdge } from '@monolith/design-system';
  import { settings } from '$lib/stores';
  import MemoryNote from './MemoryNote.svelte';

  let {
    title,
    actions,
    under = true,
    children,
  }: {
    title?: string;
    actions?: Snippet;
    /**
     * Its top is the island's, under the window's close button: scrolled, it marks the window's pane
     * and the band there frosts. Not where something stands over it (the list as a row, narrow).
     */
    under?: boolean;
    children: Snippet;
  } = $props();
</script>

<!-- From the island's edges: 34 px at the sides, its title's line 26 px under the top (the head 22),
     its end 26 px over the foot. What the keys bring into view stays clear of the close button's
     band. -->
<div
  class="min-h-0 flex-1 scroll-pt-12 overflow-x-hidden overflow-y-auto px-page-x pt-page-gap pb-page-y"
  {@attach under && scrollEdge}
  data-settings-page
>
  <div class="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-page-gap">
    {#if title || actions}
      <!-- One height on every page, as high as the tallest actions (32 px), also while they are not
           there yet: the title and the first group stand still from page to page. Its actions end
           clear of the close button over its end. -->
      <div class={['flex min-h-control-md min-w-0 items-center gap-2', actions && 'pr-10']} data-page-head>
        {#if title}<h3 class="min-w-0 text-page leading-head"><CutText text={title} /></h3>{/if}
        {#if actions}
          <span class="min-w-0 flex-1"></span>
          {@render actions()}
        {/if}
      </div>
    {/if}
    {#if !settings.persistent}<MemoryNote />{/if}
    {@render children()}
  </div>
</div>
