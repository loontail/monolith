<script lang="ts">
  // A row of opened work on the line that ties its steps together: the line runs from the sign of
  // the first row to the sign of the last, through every row between, 3 px off each sign. The row
  // draws its sign, 16 px wide at its left with its middle `middle` px under the row's top; what
  // opens under it stands to the right of the line, which runs on past it. The line's parts come
  // after the row, so they stand over its hover.
  import type { Snippet } from 'svelte';
  import type { HTMLAttributes } from 'svelte/elements';

  interface Props extends HTMLAttributes<HTMLDivElement> {
    first: boolean;
    last: boolean;
    /** How far under the row's top its sign's middle is, px. */
    middle?: number;
    children: Snippet;
  }

  let { first, last, middle = 15, children, ...rest }: Props = $props();

  const SIGN = 16;
  const GAP = 3;
</script>

<div {...rest} class="relative pb-px" data-on-line>
  {@render children()}
  {#if !first}
    <span
      class="pointer-events-none absolute top-0 left-[7.5px] w-px bg-line-strong"
      style:height="{middle - SIGN / 2 - GAP}px"
      aria-hidden="true"
      data-line="above"
    ></span>
  {/if}
  {#if !last}
    <span
      class="pointer-events-none absolute bottom-0 left-[7.5px] w-px bg-line-strong"
      style:top="{middle + SIGN / 2 + GAP}px"
      aria-hidden="true"
      data-line="below"
    ></span>
  {/if}
</div>
