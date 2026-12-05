<script lang="ts" module>
  import { tv } from './tv';

  const look = tv({
    base: 'flex h-[44px] shrink-0 items-center',
    variants: {
      inset: {
        chat: 'gap-2 pr-3 pl-[22px]',
        file: 'gap-2.5 px-[18px]',
        panel: 'gap-2 pr-2 pl-4',
        // A chat's head over its transcript's column (748 with its 24 px sides, narrower with the
        // island): its first mark over the column's first letter (a pill's 4 px less), its last
        // ghost icon button's glyph over the column's end (7 px of the button's 30 past it), or
        // `--bar-end` from it where something stands over the column's end.
        transcript:
          'gap-2 pr-[calc(max(0px,(100%_-_748px)/2)_+_var(--bar-end,17px))] pl-[calc(max(0px,(100%_-_748px)/2)_+_20px)]',
        browser: 'gap-0.5 px-2.5',
        // A head of tools (Git's graph's): its buttons 8 px from its ends.
        tools: 'px-2',
      },
      // A worded control at its end stands 16 px from it, a ghost icon button 8 (its glyph about 15),
      // also as the last of a panel's actions.
      ends: {
        true: 'pr-4 has-[>[data-icon-button=ghost]:last-child]:pr-2 has-[>[data-bar-icons]:last-child]:pr-2 has-[>[data-panel-actions]>[data-icon-button=ghost]:last-child]:pr-2',
      },
    },
  });
</script>

<script lang="ts">
  // A pane's head: 44 px on the pane's own ground, with no line at rest. A line at its foot closes
  // what passes under it (styles/theme.css, `[data-pane-head]`): while its pane (`[data-pane]`) is
  // scrolled (`scrollEdge`, ./scrollEdge.ts) or split into columns under it (`data-split`), and
  // always with `line`, for a bar that always has a split view under it. So no line begins or ends
  // in empty space. One `over` its pane's scroller stands over its top (the glass head, styles/
  // theme.css): opaque at rest, so its words keep the sharpest text, and frost while what scrolled
  // under it is seen through; the scroller keeps the head's height free at its top (`--head-room`).
  import { cn } from '$lib/utils';
  import CutText from './CutText.svelte';
  import type { BarProps } from './types';

  let {
    inset,
    ends = false,
    line = false,
    over = false,
    gap,
    title,
    subtitle,
    class: className,
    children,
    ...rest
  }: BarProps = $props();
</script>

<div
  class={cn(look({ inset, ends }), over && 'absolute inset-x-0 top-0 z-sticky', className)}
  style={gap === undefined ? undefined : `gap: ${gap}px`}
  data-pane-head
  data-line={line ? '' : undefined}
  data-over={over ? '' : undefined}
  {...rest}
>
  {#if title !== undefined}
    <CutText text={title} tip class="font-semibold" />
  {/if}
  {#if subtitle !== undefined}
    <!-- The folder gives way before the name does. -->
    <CutText text={subtitle} tip class="shrink-[999] text-muted" />
  {/if}
  {@render children?.()}
</div>
