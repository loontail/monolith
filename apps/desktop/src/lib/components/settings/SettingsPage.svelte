<script lang="ts">
  // A page of the Settings window: its title with its actions, and its groups (accounts-settings.md
  // 2.1). It scrolls on its own. Without a title it is the detail of a list (`MasterDetail`).
  import type { Snippet } from 'svelte';
  import { settings } from '$lib/stores';
  import MemoryNote from './MemoryNote.svelte';

  let { title, actions, children }: { title?: string; actions?: Snippet; children: Snippet } = $props();
</script>

<!-- Room above for the focus ring of what stands beside the title. -->
<div class="-mt-1 min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-[34px] pt-1 pb-2.5" data-settings-page>
  <div class="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-[22px] pb-[30px]">
    {#if title || actions}
      <div class="flex min-w-0 items-center gap-2">
        {#if title}<h3 class="min-w-0 truncate text-page">{title}</h3>{/if}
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
