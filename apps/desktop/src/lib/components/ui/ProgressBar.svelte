<script lang="ts">
  // How much of something is used up (design-system.md 2.10): amber from 80 %. The figure stands
  // beside it.
  import { cn } from '$lib/utils';
  import type { ProgressBarProps } from './types';

  let { value, tone, width = 110, label, class: className, ...rest }: ProgressBarProps = $props();

  let percent = $derived(Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : 0);
  let high = $derived(tone === undefined ? percent >= 80 : tone === 'attention');
</script>

<span
  {...rest}
  role="meter"
  aria-label={label}
  aria-valuemin={0}
  aria-valuemax={100}
  aria-valuenow={Math.round(percent)}
  class={cn(
    'bar block h-[5px] shrink-0 overflow-hidden bg-selected',
    width === 'full' && 'w-full',
    className,
  )}
  style:width={width === 'full' ? undefined : `${width}px`}
>
  <span class={cn('block h-full', high ? 'bg-attention-fill' : 'bg-muted')} style:width="{percent}%"></span>
</span>

<style>
  .bar {
    border-radius: 3px;
  }
  @media (forced-colors: active) {
    .bar {
      outline: 1px solid CanvasText;
    }
  }
</style>
