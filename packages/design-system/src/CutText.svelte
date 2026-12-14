<script lang="ts">
  // A line of text that may not fit its room, cut with the ellipsis flush against what stays
  // ("browser…", not "browser …"; at the start "…/docs/ai"), where `truncate` alone would let the
  // browser set its ellipsis after a space (cut.ts measures). It starts as the whole text under CSS
  // truncation and is cut once its room and font are known, before it is painted. Its box is the
  // truncated text's: what it does not show stays on the line, unseen, so its width, height and
  // overflow do not change, a selection and a copy take the whole text, a screen reader reads it
  // whole, and a tooltip that repeats it opens only while it is cut (`repeats` in tip.ts). `cut` says
  // whether it is; `tip` makes its whole text its tooltip while it is; `pre` keeps its spaces, as a
  // line of code keeps its indentation. A text that starts in a
  // right-to-left script runs that way, kept from its start, its ellipsis on its left; at the start
  // the text runs left to right, as a path does. `class` places it (it is a block: a flex or grid
  // item takes `min-w-0`, `flex-1` and the like) and may give it its font and colour; a font a class
  // further up changes is seen on its parent and on the page only. Cut at its start, it ends at its
  // box's end; with `align="start"` it stands at the box's start instead, the ellipsis first: what it
  // does not show leaves the line (still in the page, read and copied whole) and the ellipsis takes
  // its own room before what shows; given its `room`, its box is as wide as what shows, so what
  // follows stands right after its words.
  import { cn } from './base/utils';
  import { checkCut, collapse, cutAt, watchCut, widthsOf, type CutBox } from './cut';
  import { tipProps } from './tip';
  import type { CutTextProps } from './types';

  let {
    text,
    at = 'end',
    align,
    room,
    cut = $bindable(false),
    tip = false,
    pre = false,
    class: className,
    ...rest
  }: CutTextProps = $props();

  let el = $state<HTMLElement | null>(null);
  let mark = $state<HTMLElement | null>(null);
  let box = $state.raw<CutBox | null>(null);
  let whole = $derived(pre ? text : collapse(text));
  /** Where it is cut, or null: it is whole. */
  let offset = $derived.by(() => {
    const width = box && widthsOf(box.font);
    return box && width ? cutAt(whole, room ?? box.room, width, at) : null;
  });
  let shown = $derived(offset === null ? '' : at === 'end' ? whole.slice(0, offset) : whole.slice(offset));
  let hidden = $derived(offset === null ? '' : at === 'end' ? whole.slice(offset) : whole.slice(0, offset));
  /** Cut at its start, it stands at its box's start. */
  let leads = $derived(at === 'start' && align === 'start' && offset !== null);

  $effect.pre(() => {
    cut = offset !== null;
  });

  // A new cut is checked against what the page draws.
  $effect(() => {
    if (el && box && offset !== null && mark) checkCut(el, whole);
  });

  const watch = (node: HTMLElement) =>
    watchCut(
      node,
      (next) => (box = next),
      () => mark,
    );
</script>

<span
  dir={at === 'end' ? 'auto' : undefined}
  {...rest}
  {...tip && offset !== null ? tipProps({ text: whole }) : {}}
  bind:this={el}
  class={cn(
    'block min-w-0 truncate text-left',
    at === 'start' && !leads && '[direction:rtl]',
    pre && 'whitespace-pre',
    className,
  )}
  data-cut-text
  data-cut={offset === null ? undefined : at}
  data-cut-align={leads ? 'start' : undefined}
  {@attach watch}
>
  {#if at === 'start'}<bdi dir="ltr">
      {#if offset === null}{whole}{:else if leads}<span class="gone">{hidden}</span><span
          bind:this={mark}
          class="mark own"
          aria-hidden="true"
        ></span>{shown}{:else}<span class="hidden-part">{hidden}</span><span
          bind:this={mark}
          class="mark start"
          aria-hidden="true"
        ></span>{shown}{/if}
    </bdi>{:else if offset === null}{whole}{:else}{shown}<span
      bind:this={mark}
      class="mark"
      aria-hidden="true"
    ></span><span class="hidden-part">{hidden}</span>{/if}
</span>

<style>
  /* Its own ellipsis stands right after what shows; the browser's would follow the hidden part. */
  [data-cut] {
    text-overflow: clip;
  }
  /* No room of its own: the ellipsis is drawn over the start of the hidden part, the way the mark
     runs (at the start, leftwards over the end of it). */
  .mark {
    display: inline-block;
    width: 0;
  }
  .mark::before {
    content: '…';
  }
  .start {
    direction: rtl;
  }
  /* At its box's start: the ellipsis takes its own room, right before what shows. */
  .own {
    width: auto;
  }
  /* Out of the line, still in the page: read by a screen reader, selected and copied whole. */
  .gone {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
  /* Laid out, read and copied, never seen (an emoji's colours too); in a direction of its own, so
     the part that shows is ordered as if alone. */
  .hidden-part {
    opacity: 0;
    unicode-bidi: isolate;
  }
  /* A shimmer paints its gradient through every letter, an unseen one too: there it is hidden (a
     live line's words, read by a screen reader as far as they show). */
  :global(.shimmer) .hidden-part {
    visibility: hidden;
  }
</style>
