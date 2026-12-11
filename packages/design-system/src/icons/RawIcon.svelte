<script lang="ts">
  // An icon of our own, where lucide has no equal: one path in lucide's 24 box, with round ends and
  // the stroke of every icon (1.5 px on the screen, styles/theme.css). Decoration: its control
  // carries the name.
  import { cn } from '../base/utils';
  import type { IconProps } from './types';

  let { d, size = 16, class: className, ...rest }: IconProps & { d: string } = $props();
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
  <path {d} />
</svg>
