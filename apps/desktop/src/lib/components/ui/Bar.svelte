<script lang="ts" module>
  import { tv } from './tv';

  const look = tv({
    base: 'flex h-[44px] shrink-0 items-center',
    variants: {
      inset: {
        chat: 'gap-2 pr-3 pl-[22px]',
        file: 'gap-2.5 px-[18px]',
        panel: 'gap-2 pr-2 pl-4',
        // A chat's head over its transcript, where the island is wider than the transcript's column
        // (748 with its 24 px sides): its first mark over the column's first letter (a pill's 3 px
        // less), its last icon button's over the column's end; the panel's ends where it is narrower.
        transcript:
          'gap-2 pr-[max(8px,calc((100%_-_748px)/2_+_17px))] pl-[max(16px,calc((100%_-_748px)/2_+_21px))]',
        browser: 'gap-0.5 px-2.5',
      },
      ends: {
        true: 'pr-4 has-[>[data-icon-button=ghost]:last-child]:pr-2 has-[>[data-bar-icons]:last-child]:pr-2',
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
  // One that `float`s is a plate of tools over its pane's scroller (Git's), at its top right.
  import { cn } from '$lib/utils';
  import CutText from './CutText.svelte';
  import type { BarProps } from './types';

  let {
    inset,
    ends = false,
    line = false,
    over = false,
    float = false,
    gap,
    title,
    subtitle,
    class: className,
    children,
    ...rest
  }: BarProps = $props();
</script>

<div
  class={cn(
    look({ inset, ends }),
    over && 'absolute inset-x-0 top-0 z-sticky',
    // A plate of tools over its pane's scroller, at its top right: 34 high, its buttons 2 px in, 8
    // round in its 10, groups parted by air (under glass the denser frost with the rim); what wraps
    // under its tools (Git's Find) 2 px under them. It floats over what the scroller holds, the
    // handles of its columns' edges too, which run under it and would take its presses.
    float &&
      'absolute top-2 right-2 z-float h-[34px] max-w-[calc(100%-16px)] gap-x-2 gap-y-0.5 rounded-pop border border-line-strong surface-card p-px shadow-float frost-plate glass:p-0.5',
    className,
  )}
  style={gap === undefined || float ? undefined : `gap: ${gap}px`}
  data-pane-head
  data-line={line ? '' : undefined}
  data-over={over ? '' : undefined}
  data-float={float ? '' : undefined}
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
