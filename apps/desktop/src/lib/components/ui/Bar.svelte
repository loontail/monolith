<script lang="ts" module>
  import { tv } from './tv';

  const look = tv({
    base: 'flex h-[46px] shrink-0 items-center border-b border-line',
    variants: {
      inset: {
        chat: 'gap-2 pr-3 pl-[22px]',
        file: 'gap-2.5 px-[18px]',
        panel: 'gap-2 pr-2 pl-4',
        browser: 'gap-0.5 px-2.5',
      },
      top: { true: 'border-t' },
      ends: {
        true: 'pr-4 has-[>[data-icon-button=ghost]:last-child]:pr-2 has-[>[data-bar-icons]:last-child]:pr-2',
      },
    },
  });
</script>

<script lang="ts">
  // A header in a row of headers: 46 px with its lines. Under another
  // bar it has no line above.
  import { cn } from '$lib/utils';
  import { fullText } from './text';
  import type { BarProps } from './types';

  let {
    inset,
    ends = false,
    top = true,
    gap,
    title,
    subtitle,
    class: className,
    children,
    ...rest
  }: BarProps = $props();
</script>

<div
  class={cn(look({ inset, ends, top }), className)}
  style={gap === undefined ? undefined : `gap: ${gap}px`}
  {...rest}
>
  {#if title !== undefined}
    <span class="min-w-0 truncate font-semibold" use:fullText>{title}</span>
  {/if}
  {#if subtitle !== undefined}
    <!-- The folder gives way before the name does. -->
    <span class="min-w-0 shrink-[999] truncate text-muted" use:fullText>{subtitle}</span>
  {/if}
  {@render children?.()}
</div>
