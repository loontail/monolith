<script lang="ts">
  // The shape of text that is about to come, for a wait under a second (design-system.md 2.10):
  // a transcript, a tree. Never decoration; with reduced motion it rests.
  import { cn } from '$lib/utils';
  import type { SkeletonProps } from './types';

  let { lines, label, class: className, ...rest }: SkeletonProps = $props();

  /** The lengths of the lines of a paragraph, in percent, over and over. */
  const LENGTHS = [92, 100, 84, 96, 62];
</script>

<div {...rest} role="status" aria-label={label} class={cn('grid w-full gap-2.5', className)}>
  {#each { length: lines }, index (index)}
    <span class="line block h-3 rounded-xs bg-selected" style:width="{LENGTHS[index % LENGTHS.length]}%"
    ></span>
  {/each}
</div>

<style>
  .line {
    animation: breathe 1.6s ease-in-out infinite;
  }
  @keyframes breathe {
    0%,
    100% {
      opacity: 1;
    }
    50% {
      opacity: 0.5;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .line {
      animation: none;
    }
  }
  @media (forced-colors: active) {
    .line {
      outline: 1px solid GrayText;
    }
  }
</style>
