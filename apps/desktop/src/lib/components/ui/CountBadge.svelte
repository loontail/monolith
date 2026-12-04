<script lang="ts">
  // The one counter of the chrome: how many chats need the user, beside the Inbox. Nothing at 0.
  // Under glass an amber bead, lit and glossed, with no shadow of its own (theme.css `glass-bead`).
  import { cn } from '$lib/utils';
  import type { CountBadgeProps } from './types';

  let { value, label, class: className, ...rest }: CountBadgeProps = $props();
</script>

{#if value > 0}
  <span
    role="img"
    aria-label={label}
    {...rest}
    class={cn(
      'count inline-block h-[18px] min-w-5 shrink-0 bg-attention-fill px-1.5 text-center text-caption leading-[18px] font-semibold text-on-attention tabular-nums glass-bead',
      className,
    )}
  >
    {value > 99 ? '99+' : value}
  </span>
{/if}

<style>
  .count {
    border-radius: 9px;
  }
  /* A bead with no shadow under it: it stands in a row, not over it. */
  :global(:root[data-glass]) .count {
    box-shadow: var(--ink-rim);
  }
  @media (forced-colors: active) {
    .count {
      outline: 1px solid CanvasText;
    }
  }
</style>
