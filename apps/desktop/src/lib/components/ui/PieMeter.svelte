<script lang="ts">
  // How much of something is used up, as a small pie in a ring (14 px): the context of a chat
  // beside its "38k / 200k". Amber from 80 %, or as the caller says. Without a label it is a mark
  // beside words that say the same.
  import { cn } from '$lib/utils';
  import type { PieMeterProps } from './types';

  let { value, tone, label, class: className }: PieMeterProps = $props();

  let percent = $derived(Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : 0);
  let high = $derived(tone === undefined ? percent >= 80 : tone === 'attention');
  /** The wedge is a circle's stroke as wide as its diameter, dashed to the share. */
  const R = 2.6;
  const ROUND = 2 * Math.PI * R;
  let dash = $derived(`${((percent / 100) * ROUND).toFixed(2)} ${ROUND.toFixed(2)}`);
  let meter = $derived(
    label === undefined
      ? { 'aria-hidden': 'true' as const }
      : {
          role: 'meter',
          'aria-label': label,
          'aria-valuemin': 0,
          'aria-valuemax': 100,
          'aria-valuenow': Math.round(percent),
        },
  );
</script>

<svg {...meter} class={cn('pie size-3.5 shrink-0 -rotate-90', high && 'high', className)} viewBox="0 0 16 16">
  <circle class="ring" cx="8" cy="8" r="6.4" />
  {#if percent > 0}
    <circle class="wedge" cx="8" cy="8" r={R} stroke-dasharray={dash} />
  {/if}
</svg>

<style>
  circle {
    fill: none;
  }
  .ring {
    stroke: var(--edge);
    stroke-width: 1.2;
  }
  .wedge {
    stroke: var(--fg-muted);
    stroke-width: 5.2;
  }
  .high .ring {
    stroke: color-mix(in srgb, var(--attention-fill) 60%, transparent);
  }
  .high .wedge {
    stroke: var(--attention-fill);
  }
  @media (forced-colors: active) {
    .ring,
    .wedge,
    .high .ring,
    .high .wedge {
      stroke: CanvasText;
    }
  }
</style>
