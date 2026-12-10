<script lang="ts" module>
  import { tv } from './tv';

  const look = tv({
    // What stands in its island's top corners stands 6 px in (44 = 6 + 32 + 6): its controls take the
    // island's radius less those 6 (`nested-1.5`, `corner="nested"`), one curve with its corners.
    base: 'flex h-bar shrink-0 items-center nested-1.5',
    variants: {
      inset: {
        chat: 'gap-2 pr-3 pl-5',
        file: 'gap-2.5 px-glyph',
        panel: 'gap-2 pr-2 pl-4',
        // A chat's head over its transcript's column (748 with its 24 px sides, narrower with the
        // island): its first mark over the column's first letter (a pill's 4 px less), its last
        // ghost icon button's glyph over the column's end (7 px of the button's 30 past it), or
        // `--bar-end` from it where something stands over the column's end.
        transcript:
          'gap-2 pr-[calc(max(0px,(100%_-_var(--w-chat))/2)_+_var(--bar-end,var(--space-bar-end)))] pl-[calc(max(0px,(100%_-_var(--w-chat))/2)_+_--spacing(5))]',
        // A head of controls at its ends (a browser's, Git's refs' and graph's tools, an archive's
        // filter): they stand in its island's top corners, as far from its end as from its top and
        // foot, 6 (44 = 6 + 32 + 6), each 32 high and the island's 14 less 6 round.
        browser: 'gap-0.5 px-1.5',
        tools: 'px-1.5',
      },
      // A worded control at its end stands 16 px from it. A ghost icon button there, also as the last
      // of a panel's actions, or a ghost with words that marks itself `data-bar-end`, stands in its
      // island's corner: 6 from its end as from its top and foot, 32 high and the island's 14 less 6
      // round (its glyph 14 in).
      ends: {
        true: 'pr-4 has-[>[data-icon-button=ghost]:last-child]:pr-1.5 has-[>[data-bar-icons]:last-child]:pr-1.5 has-[>[data-panel-actions]>[data-icon-button=ghost]:last-child]:pr-1.5 has-[>[data-bar-end]:last-child]:pr-1.5 has-[>[data-panel-actions]>[data-bar-end]:last-child]:pr-1.5',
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
