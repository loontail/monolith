<script lang="ts">
  // Something runs (design-system.md 2.10): one turn in 1.1 s. Without a name of its own, what
  // carries it says what runs. With reduced motion it stands still with its quarter lit. On another
  // ground `--spinner-track` and `--spinner-head` are its colours, and `--spinner-forced` its head
  // under forced colours.
  import { cn } from '$lib/utils';
  import type { SpinnerProps } from './types';

  let { size = 12, class: className }: SpinnerProps = $props();
</script>

<span
  class={cn('spinner block shrink-0 rounded-full', className)}
  class:thin={size === 9}
  style:width="{size}px"
  style:height="{size}px"
  aria-hidden="true"
></span>

<style>
  .spinner {
    border: 2px solid var(--spinner-track, var(--line-strong));
    border-top-color: var(--spinner-head, var(--primary));
    animation: turn 1.1s linear infinite;
  }
  .thin {
    border-width: 1.5px;
  }
  @keyframes turn {
    to {
      transform: rotate(360deg);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .spinner {
      animation: none;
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
