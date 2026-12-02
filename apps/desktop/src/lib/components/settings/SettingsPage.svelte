<script lang="ts">
  // A page of the Settings window: its title with its actions, and its groups. It scrolls on its own. Without a title it is the detail of a list (`MasterDetail`).
  import type { Snippet } from 'svelte';
  import { CutText } from '$lib/components/ui';
  import { settings } from '$lib/stores';
  import MemoryNote from './MemoryNote.svelte';

  let {
    title,
    actions,
    children,
  }: {
    title?: string;
    actions?: Snippet;
    children: Snippet;
  } = $props();
</script>

<!-- It reaches 3 px up into the window's head, with as much padding: the focus ring of a control at the
     top (2 px and 1 px off) is not cut, and everything stands where it is drawn. -->
<div
  class="-mt-[3px] min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-[34px] pt-[3px] pb-2.5"
  data-settings-page
>
  <div class="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-[22px] pb-[30px]">
    {#if title || actions}
      <!-- One height on every page, as high as the tallest actions (32 px), also while they are not
           there yet: the title and the first group stand still from page to page. -->
      <div class="flex min-h-8 min-w-0 items-center gap-2" data-page-head>
        {#if title}<h3 class="min-w-0 text-page"><CutText text={title} /></h3>{/if}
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
