<script lang="ts">
  // A number between two others, where the result is seen while it moves (previews only). The
  // browser's own control: arrows, Page Up and Down, Home and End.
  import { cn } from '$lib/utils';
  import type { SliderProps } from './types';

  let {
    value = $bindable(0),
    min,
    max,
    step = 1,
    label,
    format,
    onchange,
    class: className,
    ...rest
  }: SliderProps = $props();

  /** How much of the way the thumb has gone, 0 to 1. */
  let part = $derived(max > min ? (Math.min(max, Math.max(min, value)) - min) / (max - min) : 0);

  function set(event: Event & { currentTarget: HTMLInputElement }): void {
    const next = event.currentTarget.valueAsNumber;
    if (onchange) onchange(next);
    else value = next;
  }
</script>

<input
  aria-valuetext={format?.(value)}
  {...rest}
  type="range"
  aria-label={label}
  {min}
  {max}
  {step}
  {value}
  oninput={set}
  class={cn('slider h-5 w-32 min-w-0', className)}
  style:--part={part}
/>

<style>
  .slider {
    --part: 0;
    /* Under the thumb's middle. */
    --end: calc(7px + (100% - 14px) * var(--part));
    --filled: var(--fg-muted);
    --empty: var(--selected);
    --thumb-ground: var(--primary);
    appearance: none;
    background: none;
  }
  .slider::-webkit-slider-runnable-track {
    height: 4px;
    border-radius: 2px;
    background: linear-gradient(to right, var(--filled) var(--end), var(--empty) var(--end));
  }
  .slider::-webkit-slider-thumb {
    appearance: none;
    width: 14px;
    height: 14px;
    margin-top: -5px;
    border-radius: 50%;
    background: var(--thumb-ground);
  }
  .slider::-moz-range-track {
    height: 4px;
    border-radius: 2px;
    background: linear-gradient(to right, var(--filled) var(--end), var(--empty) var(--end));
  }
  .slider::-moz-range-thumb {
    width: 14px;
    height: 14px;
    border: 0;
    border-radius: 50%;
    background: var(--thumb-ground);
  }
  .slider:disabled {
    opacity: 0.45;
  }
  @media (forced-colors: active) {
    .slider {
      --filled: Highlight;
      --empty: GrayText;
      --thumb-ground: CanvasText;
      forced-color-adjust: none;
    }
  }
</style>
