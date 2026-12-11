<script lang="ts">
  // A row that hangs off the one above it (a sub-agent). Its words that do not fit are cut with their
  // ellipsis against them, whole in their tooltip while they are.
  import { cn } from './base/utils';
  import CutText from './CutText.svelte';
  import RowFrame from './RowFrame.svelte';
  import StateMark from './StateMark.svelte';
  import { fullText } from './text';
  import TreeLines from './TreeLines.svelte';
  import type { KidRowProps } from './types';
  import { setFlat } from './around';

  // An icon button in it is flat: a plate with a rim in a row would be an object on an object.
  setFlat();

  let {
    mark = 'none',
    title,
    value,
    level = 1,
    bars = [],
    last = false,
    hasKids = false,
    class: className,
    ...rest
  }: KidRowProps = $props();
</script>

<!-- Its mark on the words of the row it hangs off, a level 26 px on (TreeLines); its sides those of
     an ItemRow (`--row-side`). -->
<RowFrame
  class={cn(
    'relative flex min-h-row-card min-w-0 items-center gap-icon pr-(--row-side) text-row text-fg [--row-side:var(--row-x,var(--space-card))]',
    className,
  )}
  style="padding-left: calc(var(--row-side) + {26 * level}px)"
  {...rest}
>
  <TreeLines {level} {bars} {last} />
  <StateMark state={mark} />
  {#if typeof title === 'string'}
    <CutText text={title} tip class="flex-1" />
  {:else}
    <span class="min-w-0 flex-1 truncate" use:fullText>{@render title()}</span>
  {/if}
  {#if value !== undefined}
    <CutText text={value} tip class="max-w-[50%] shrink-0 text-muted tabular-nums" />
  {/if}
  {#if hasKids}
    <span
      class="absolute top-[calc(50%+var(--space-kid-drop))] bottom-0 w-0.5 bg-line-strong"
      style:left="calc(var(--row-side) + var(--space-kid-x) + {level} * var(--space-kid-step))"
      aria-hidden="true"
    ></span>
  {/if}
</RowFrame>
