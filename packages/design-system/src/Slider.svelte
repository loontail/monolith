<script lang="ts">
  // A number between two others, where the result is seen while it moves (previews, a player's
  // volume). The browser's own control: arrows, Page Up and Down, Home and End. An upright one has
  // its least at the foot.
  import { mergeProps } from 'bits-ui';
  import { tick } from 'svelte';
  import { cn } from './base/utils';
  import { notInButton } from './around';
  import type { SliderProps } from './types';

  let {
    value = $bindable(0),
    min,
    max,
    step = 1,
    label,
    format,
    onchange,
    vertical = false,
    class: className,
    ...rest
  }: SliderProps = $props();

  notInButton('A slider');

  /** How much of the way the thumb has gone, 0 to 1. */
  let part = $derived(max > min ? (Math.min(max, Math.max(min, value)) - min) / (max - min) : 0);

  async function set(event: Event & { currentTarget: HTMLInputElement }): Promise<void> {
    const input = event.currentTarget;
    const next = input.valueAsNumber;
    if (onchange) onchange(next);
    else value = next;
    // The browser moved the thumb already: it stands where the value is, also after a refusal.
    await tick();
    if (input.valueAsNumber !== value) input.value = String(value);
  }
</script>

<input
  aria-valuetext={format?.(value)}
  {...mergeProps(rest, { oninput: set })}
  type="range"
  aria-label={label}
  aria-orientation={vertical ? 'vertical' : undefined}
  {min}
  {max}
  {step}
  {value}
  class={cn('slider', vertical ? 'upright h-[96px] w-6 min-h-0' : 'h-6 w-[128px] min-w-0', className)}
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
    border-radius: var(--radius-sm);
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
    --filled: var(--fg-disabled);
    --thumb-ground: var(--fg-disabled);
  }
  /* Under glass the track is a well ringed as one is, its muted fill as far as the thumb, and the
     thumb a bead of ink, glossed, lit along its top and shaded along its foot, a little shadow
     under it; lighter under the pointer. Off, the bead is the ground of what is off in the strong
     line. */
  :global(:root[data-glass]) .slider {
    --end: calc(8px + (100% - 16px) * var(--part));
    --empty: var(--well);
    --thumb-ground: linear-gradient(to bottom, var(--ink-gloss), transparent 60%), var(--primary);
    --thumb-edge: var(--ink-rim), 0 1px 2px var(--rim-drop);
  }
  :global(:root[data-glass]) .slider:hover:not(:disabled) {
    --thumb-ground: linear-gradient(to bottom, var(--ink-gloss-hover), transparent 60%), var(--primary-hover);
  }
  :global(:root[data-glass]) .slider:disabled {
    --filled: var(--fg-disabled);
    --thumb-ground: var(--fill-disabled);
    --thumb-edge: inset 0 0 0 1px var(--line-strong);
  }
  :global(:root[data-glass]) .slider::-webkit-slider-runnable-track {
    box-shadow:
      var(--glass-sink),
      inset 0 0 0 1px var(--rim);
  }
  :global(:root[data-glass]) .slider::-webkit-slider-thumb {
    width: 16px;
    height: 16px;
    margin-top: -6px;
    box-shadow: var(--thumb-edge);
  }
  :global(:root[data-glass]) .slider.upright::-webkit-slider-thumb {
    margin-top: 0;
    margin-left: -6px;
  }
  .slider.upright {
    writing-mode: vertical-lr;
    direction: rtl;
  }
  .slider.upright::-webkit-slider-runnable-track {
    width: 4px;
    height: auto;
    background: linear-gradient(to top, var(--filled) var(--end), var(--empty) var(--end));
  }
  .slider.upright::-webkit-slider-thumb {
    margin-top: 0;
    margin-left: -5px;
  }
  .slider.upright::-moz-range-track {
    width: 4px;
    height: auto;
    background: linear-gradient(to top, var(--filled) var(--end), var(--empty) var(--end));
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
