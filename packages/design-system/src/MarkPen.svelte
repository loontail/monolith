<script lang="ts">
  // The round pencil at a mark's corner that changes it, in a page's head: the icon of an AI
  // account, a browser profile or a project (`MarkEdit`), a Git profile's picture. Its label is its
  // name and its tooltip; `open`: what it opened is open.
  import { cn } from './base/utils';
  import { Pencil } from './icons';
  import Pressable from './Pressable.svelte';
  import { tipProps } from './tip';
  import type { MarkPenProps } from './types';

  let { ref = $bindable(null), label, open = false, class: className, ...rest }: MarkPenProps = $props();
</script>

<Pressable
  bind:ref
  {...rest}
  class={cn(
    'absolute -right-pen-out -bottom-pen-out grid size-chip place-items-center rounded-full border border-line-strong bg-card text-muted ring-2 ring-(--surface) over:border-edge over:bg-selected over:text-fg',
    open && 'border-edge bg-selected text-fg',
    className,
  )}
  aria-label={label}
  {...tipProps({ text: label })}
  data-mark-pen
>
  <Pencil size={12} />
</Pressable>
