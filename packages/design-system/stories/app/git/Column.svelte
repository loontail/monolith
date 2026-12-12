<script lang="ts">
  // The right column of the window as the shell draws it (RightPanel), for a pane of Git: an island
  // as wide as the column, its glass head with the pane's name, the page it shows, what stands at its
  // end before its actions, and its actions, then the pane. `own`: the pane draws its own head
  // (Commit details).
  import type { Snippet } from 'svelte';
  import { Bar, Crumbs, CutText } from '../../../src';

  let {
    title,
    width = 392,
    own = false,
    page,
    end,
    actions,
    children,
  }: {
    title: string;
    width?: number;
    own?: boolean;
    page?: Snippet;
    end?: Snippet;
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
    <Bar inset="panel" ends over class="@container/head" data-measure="panel-header">
      <Crumbs class={end ? 'grow' : undefined}>
        <CutText text={title} class="shrink-0 font-semibold" data-panel-title />
        {@render page?.()}
      </Crumbs>
      {@render end?.()}
      {#if actions}<span class="ml-auto flex shrink-0" data-panel-actions>{@render actions()}</span>{/if}
    </Bar>
  {/if}
  <div class="flex min-h-0 flex-1 flex-col" data-panel-body>
    {@render children()}
  </div>
</aside>
