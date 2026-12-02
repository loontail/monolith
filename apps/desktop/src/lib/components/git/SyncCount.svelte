<script lang="ts">
  // How many commits a branch has to push (↑, the colour of what is fine) or to pull (↓, the colour
  // of attention), its arrow a little apart from its number: "↑ 5", "↓ 917". Without a number, the
  // arrow alone (a branch to publish). Its words are its caller's: a mark's name, or a menu row's.
  import type { HTMLAttributes } from 'svelte/elements';
  import { cn } from '$lib/utils';

  interface Props extends Omit<HTMLAttributes<HTMLSpanElement>, 'children'> {
    way: 'push' | 'pull';
    n?: number;
  }

  let { way, n, class: className, ...rest }: Props = $props();
</script>

<span
  {...rest}
  class={cn(
    'inline-flex shrink-0 gap-0.5 tabular-nums',
    way === 'push' ? 'text-ok' : 'text-attention',
    className,
  )}
  data-sync={way}
>
  <span>{way === 'push' ? '↑' : '↓'}</span>{#if n}<span>{n}</span>{/if}
</span>
