<script lang="ts" module>
  /** One turn, ms. */
  export const TURN_MS = 1100;

  /**
   * Where a spinner drawn now starts its turn: where the page's clock is in one, so every spinner
   * turns as one and a spinner drawn anew (a row that came back) goes on from there, not from the top.
   */
  export function turnPhase(now: number | null = clockNow()): number {
    return now === null ? 0 : Math.round(now % TURN_MS);
  }

  function clockNow(): number | null {
    if (typeof document !== 'undefined') {
      const at = document.timeline?.currentTime;
      if (typeof at === 'number') return at;
    }
    return typeof performance === 'undefined' ? null : performance.now();
  }
</script>

<script lang="ts">
  // Something runs: one turn in 1.1 s. Without a name of its own, what
  // carries it says what runs. With reduced motion it stands still with its quarter lit. On another
  // ground `--spinner-track` and `--spinner-head` are its colours, and `--spinner-forced` its head
  // under forced colours.
  //
  // It turns on a layer of its own, from 0 to 360 degrees both given: a turn whose start is taken
  // from the element's style is worked out again whenever that style changes, and WebKit (macOS)
  // then lets it stand while the page around it changes, as a chat that works does all the time.
  import { cn } from '$lib/utils';
  import type { SpinnerProps } from './types';

  let { size = 12, class: className }: SpinnerProps = $props();
  /** Taken once, as it is drawn: a later change would start its turn again. */
  const phase = turnPhase();
</script>

<span
  class={cn('spinner block shrink-0 rounded-full', className)}
  class:thin={size === 9}
  style:width="{size}px"
  style:height="{size}px"
  style:animation-delay="-{phase}ms"
  aria-hidden="true"
  data-spinner
></span>

<style>
  .spinner {
    border: 2px solid var(--spinner-track, var(--line-strong));
    border-top-color: var(--spinner-head, var(--spinner));
    animation: turn 1.1s linear infinite;
    will-change: transform;
  }
  .thin {
    border-width: 1.5px;
  }
  @keyframes turn {
    from {
      transform: rotate(0deg);
    }
    to {
      transform: rotate(360deg);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .spinner {
      animation: none;
      will-change: auto;
    }
  }
  @media (forced-colors: active) {
    .spinner {
      forced-color-adjust: none;
      border-color: GrayText;
      border-top-color: var(--spinner-forced, CanvasText);
    }
  }
</style>
