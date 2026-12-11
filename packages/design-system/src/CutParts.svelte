<script lang="ts">
  // A line of text in parts that look apart (the words a search found, marked; a faint lead), cut at
  // its end as CutText cuts one text: the ellipsis right against the last word kept, never after a
  // space, and what it does not show still on the line, unseen, its parts keeping their looks on both
  // sides of the cut. Its widths are those of its own font: a part may have its own colour, ground,
  // corners or weight (a heavier one runs over at first, and the check after the cut moves it in),
  // not its own size, spacing or padding. `pre` keeps its spaces, as a line of code does. `tip` makes
  // its whole text its tooltip while it is cut; `cut` says whether it is. `class` places it (a block,
  // as CutText).
  import { cn } from './base/utils';
  import { checkCut, cutAt, watchCut, widthsOf, type CutBox } from './cut';
  import { shownParts, splitParts, type CutPart } from './cutParts';
  import { tipProps } from './tip';
  import type { CutPartsProps } from './types';

  let {
    parts,
    cut = $bindable(false),
    tip = false,
    pre = false,
    class: className,
    ...rest
  }: CutPartsProps = $props();

  let el = $state<HTMLElement | null>(null);
  let mark = $state<HTMLElement | null>(null);
  let box = $state.raw<CutBox | null>(null);
  let shown = $derived(shownParts(parts, pre));
  let whole = $derived(shown.map((part) => part.text).join(''));
  /** Where it is cut, or null: it is whole. */
  let offset = $derived.by(() => {
    const width = box && widthsOf(box.font);
    return box && width ? cutAt(whole, box.room, width, 'end') : null;
  });
  let split = $derived(offset === null ? null : splitParts(shown, offset));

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

<!-- Nothing between the parts: a line with `pre` shows every space. -->
{#snippet run(list: readonly CutPart[])}{#each list as part, i (i)}{#if part.mark}<mark class={part.class}>
        {part.text}
      </mark>{:else if part.class}<span class={part.class}>
        {part.text}
      </span>{:else}{part.text}{/if}{/each}{/snippet}

<span
  dir="auto"
  {...rest}
  {...tip && split ? tipProps({ text: whole }) : {}}
  bind:this={el}
  class={cn('block min-w-0 truncate text-left', pre && 'whitespace-pre', className)}
  data-cut-text
  data-cut={split ? 'end' : undefined}
  {@attach watch}
>
  {#if split}{@render run(split.before)}<span bind:this={mark} class="mark" aria-hidden="true"></span><span
      class="hidden-part"
    >
      {@render run(split.after)}
    </span>{:else}{@render run(shown)}{/if}
</span>

<style>
  /* Its own ellipsis stands right after what shows; the browser's would follow the hidden part. */
  [data-cut] {
    text-overflow: clip;
  }
  /* No room of its own: the ellipsis is drawn over the start of the hidden part. */
  .mark {
    display: inline-block;
    width: 0;
  }
  .mark::before {
    content: '…';
  }
  /* Laid out, read and copied, never seen; in a direction of its own, so the part that shows is
     ordered as if alone. */
  .hidden-part {
    opacity: 0;
    unicode-bidi: isolate;
  }
</style>
