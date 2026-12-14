<script lang="ts">
  // Match case: "Aa" as tall as the other icons' marks, the capital 14 of the 24 units and the small
  // letter 7.5, open between them, so that its 1.5 px line is as light as theirs (lucide's letters,
  // 10 units, crowd that line into a bold mark at 16 px). Decoration: its control carries the name.
  import { cn } from '../base/utils';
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
  <path d="M1.5 19 6.5 5l5 14M3.4 14h6.2" />
  <circle cx="18.25" cy="15.25" r="3.75" />
  <path d="M22 11.5V19" />
</svg>
