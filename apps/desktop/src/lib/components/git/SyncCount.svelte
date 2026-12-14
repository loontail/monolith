<script lang="ts">
  // How many commits a branch has to push (↑) or to pull (↓), its arrow a little apart from its
  // number: "↑ 5", "↓ 917", quiet (the secondary tone: it stands in lists of what floats) and in no
  // colour of its own: a count, not a call (the one sync action that is due says it in words). Without a number, the arrow alone (a branch to publish).
  // Its words are its caller's: a mark's name, or a menu row's.
  import type { HTMLAttributes } from 'svelte/elements';
  import { cn } from '@monolith/design-system/utils';

  interface Props extends Omit<HTMLAttributes<HTMLSpanElement>, 'children'> {
    way: 'push' | 'pull';
    n?: number;
  }

  let { way, n, class: className, ...rest }: Props = $props();
</script>

<span {...rest} class={cn('inline-flex shrink-0 gap-0.5 text-muted tabular-nums', className)} data-sync={way}>
  <span>{way === 'push' ? '↑' : '↓'}</span>{#if n}<span>{n}</span>{/if}
</span>
