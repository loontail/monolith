<script lang="ts">
  // A line between things (design-system.md 2.10): across, upright between the groups of a bar, or
  // with words in it ("Continued in Claude Personal, 19:42").
  import { cn } from '$lib/utils';
  import type { DividerProps } from './types';

  let { vertical = false, label, class: className, ...rest }: DividerProps = $props();
</script>

{#if label !== undefined}
  <div
    {...rest}
    class={cn(
      'flex w-full items-center gap-3.5 text-label text-muted before:h-px before:min-w-4 before:flex-1 before:bg-line after:h-px after:min-w-4 after:flex-1 after:bg-line',
      className,
    )}
  >
    <span class="min-w-0 text-center wrap-anywhere">{label}</span>
  </div>
{:else if vertical}
  <span
    {...rest}
    role="separator"
    aria-orientation="vertical"
    class={cn('mx-1.5 block h-5 w-px shrink-0 bg-line', className)}
  ></span>
{:else}
  <div {...rest} role="separator" class={cn('h-px w-full shrink-0 bg-line', className)}></div>
{/if}
