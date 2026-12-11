<script lang="ts">
  // How much of something is used up: amber from 80 %. The figure stands
  // beside it.
  import { cn } from './base/utils';
  import type { ProgressBarProps } from './types';

  let {
    value,
    tone,
    width = 110,
    on = 'card',
    label,
    class: className,
    ...rest
  }: ProgressBarProps = $props();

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
    'bar block shrink-0 overflow-hidden',
    on === 'selected' ? 'h-[5px] surface-ground' : 'h-[5px] bg-selected',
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
  /* Under glass the track is a well sunk into what it stands on, ringed as one is, so its whole
     length is seen; what is used is drawn over the ring. */
  :global(:root[data-glass]) .bar {
    background-color: var(--well);
    box-shadow:
      var(--glass-sink),
      inset 0 0 0 1px var(--rim);
  }
  @media (forced-colors: active) {
    .bar {
      outline: 1px solid CanvasText;
    }
  }
</style>
