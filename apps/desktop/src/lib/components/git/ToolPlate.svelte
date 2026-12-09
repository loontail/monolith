<script lang="ts">
  // A group of the Git head's tools on one plate: its segments (`ToolButton` `seg`) side by side, 2 px
  // in, a hairline between each two, flat on it; 32 high and the head's nested radius, as a button in
  // its head is, its segments that radius less their 2. Under glass a plate raised out of the island,
  // lit along its top, with a soft shadow; as a field (`field`), where it holds Find, the field's
  // material and edge. The tools inside it are drawn as segments (`setToolLook`), Filters too.
  import type { Snippet } from 'svelte';
  import type { HTMLAttributes } from 'svelte/elements';
  import { cn } from '$lib/utils';
  import { setToolLook } from './ToolButton.svelte';

  interface Props extends HTMLAttributes<HTMLDivElement> {
    /** It holds Find: a field's material. */
    field?: boolean;
    children: Snippet;
  }

  let { field = false, class: className, children, ...rest }: Props = $props();
  setToolLook(() => 'seg');
</script>

<div
  data-measure="git-plate"
  {...rest}
  class={cn(
    'plate flex h-8 shrink-0 items-stretch rounded-nested border p-px glass:p-0.5',
    field ? 'field border-edge bg-(--field) glass-field' : 'border-line-strong',
    className,
  )}
>
  {@render children()}
</div>

<style>
  .plate {
    /* What stands inside it is cut at its corners. */
    isolation: isolate;
  }
  :global(:root[data-glass]) .plate:not(.field) {
    border-width: 0;
    background-color: var(--plate);
    background-image: linear-gradient(var(--plate-sheen), transparent 55%);
    box-shadow: var(--rim-plate), var(--glass-raise);
  }
  /* A hairline between two segments, 14 px of their 28, gone beside the one under the pointer. */
  .plate > :global(* + *)::before {
    content: '';
    position: absolute;
    top: 7px;
    bottom: 7px;
    left: -0.5px;
    width: 1px;
    background: var(--line-strong);
    transition: opacity var(--motion-hover) var(--ease);
    pointer-events: none;
  }
  .plate > :global(:is(:hover, [aria-expanded='true'], [aria-pressed='true']) + *)::before,
  .plate > :global(:is(:hover, [aria-expanded='true'], [aria-pressed='true']))::before {
    opacity: 0;
  }
</style>
