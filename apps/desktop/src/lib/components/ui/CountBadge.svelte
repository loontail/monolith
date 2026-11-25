<script lang="ts">
  // The one counter of the chrome: how many chats need the user, beside the Inbox. Nothing at 0.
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
      'count inline-block h-[18px] min-w-5 shrink-0 bg-attention-fill px-1.5 text-center text-caption leading-[18px] font-semibold text-on-attention tabular-nums',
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
  @media (forced-colors: active) {
    .count {
      outline: 1px solid CanvasText;
    }
  }
</style>
