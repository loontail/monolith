<script lang="ts">
  // The right column of the window as the shell draws it (RightPanel), for a pane of Git: an island
  // as wide as the column, its glass head with the pane's name, the page it shows and its actions,
  // then the pane. `own`: the pane draws its own head (Commit details).
  import type { Snippet } from 'svelte';
  import { Bar, Crumbs, CutText } from '../../../src';

  let {
    title,
    width = 392,
    own = false,
    page,
    actions,
    children,
  }: {
    title: string;
    width?: number;
    own?: boolean;
    page?: Snippet;
    actions?: Snippet;
    children: Snippet;
  } = $props();
</script>

<aside
  class="relative flex shrink-0 flex-col overflow-hidden surface-sheet"
  style:width="{width}px"
  aria-label={title}
  data-island
  data-pane
  data-panel="story"
>
  {#if !own}
    <Bar inset="panel" ends over data-measure="panel-header">
      <Crumbs>
        <CutText text={title} class="font-semibold" />
        {@render page?.()}
      </Crumbs>
      {#if actions}<span class="ml-auto flex shrink-0" data-panel-actions>{@render actions()}</span>{/if}
    </Bar>
  {/if}
  <div class="flex min-h-0 flex-1 flex-col" data-panel-body>
    {@render children()}
  </div>
</aside>
