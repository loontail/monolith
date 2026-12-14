<script lang="ts">
  // A line between things: across, or with words in it ("Continued in Claude Personal, 19:42").
  // Upright, between the groups of a bar, it is 12 px of space and no line: a short line there would
  // begin and end in empty space. It is still a separator to a screen reader.
  import { cn } from './base/utils';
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
    class={cn('block w-3 shrink-0 self-stretch', className)}
  ></span>
{:else}
  <div {...rest} role="separator" class={cn('h-px w-full shrink-0 bg-line', className)}></div>
{/if}
