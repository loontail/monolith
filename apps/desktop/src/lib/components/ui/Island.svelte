<script lang="ts">
  // One island of the window's row (layout/island.svelte.ts): a rounded sheet on the frame, a column
  // of a view or the right panel, as high as the row, its pane's head at its top. Parted from the
  // frame by tone, in Fog by the sheet's ring and soft shadow too, under forced colours by its own
  // outline (`surface-sheet`). A view's main island (`main`) has the terminal in its foot while it is
  // open: its content ends over it, where the shell puts the terminal (`--terminal-room`). One whose
  // foot is a page's native view (`native`), which no corner of the page's can round, has square
  // corners there. What it holds stays mounted whichever it is.
  import { cn } from '$lib/utils';
  import type { IslandProps } from './types';

  let { main = false, native = false, class: className, children, ...rest }: IslandProps = $props();
</script>

<div
  class={cn(
    'relative flex min-h-0 min-w-0 flex-col overflow-hidden surface-sheet',
    native && 'rounded-b-none',
    className,
  )}
  data-island
  data-island-main={main || undefined}
  data-native={native || undefined}
  {...rest}
>
  <div class={cn('flex min-h-0 flex-1 flex-col', main && 'mb-(--terminal-room,0px)')} data-island-body>
    {@render children()}
  </div>
</div>
