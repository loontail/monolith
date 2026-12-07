<script lang="ts">
  // A regular expression as VS Code's codicon draws it: lucide's asterisk over a solid dot, where
  // lucide has a hollow square (at 16 px that square reads as the letter o, the sign as "o*").
  // Decoration: its control carries the name.
  import { cn } from '$lib/utils';
  import type { IconProps } from './types';

  let { size = 16, class: className, ...rest }: IconProps = $props();
</script>

<svg
  width={size}
  height={size}
  viewBox="0 0 24 24"
  fill="none"
  stroke="currentColor"
  stroke-linecap="round"
  stroke-linejoin="round"
  aria-hidden="true"
  focusable="false"
  {...rest}
  class={cn('ui-icon', className)}
>
  <path d="M17 3v10M12.67 5.5l8.66 5M12.67 10.5l8.66-5" />
  <rect x="2.6" y="14.6" width="6.8" height="6.8" rx="1.6" fill="currentColor" stroke="none" />
</svg>
