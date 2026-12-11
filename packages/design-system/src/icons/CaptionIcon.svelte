<script lang="ts">
  // A glyph of the window's own controls, drawn as Windows 11 draws its caption buttons (Segoe Fluent's
  // Chrome glyphs at 100 %): square ends and the system's 1 px line (`.ui-caption`, styles/theme.css),
  // in a box of `box` px whose straight lines lie on half pixels, so at its own size each one is one
  // row of pixels. Glyphs of straight lines only (crisp) snap to whole pixels on a scaled display too,
  // as the system's hinted glyphs do; the cross keeps its smoothing. Decoration: its control carries
  // the name.
  import { cn } from '../base/utils';
  import type { IconProps } from './types';

  let {
    d,
    box,
    crisp = false,
    size = box,
    class: className,
    ...rest
  }: IconProps & { d: string; box: number; crisp?: boolean } = $props();
</script>

<svg
  width={size}
  height={size}
  viewBox="0 0 {box} {box}"
  fill="none"
  stroke="currentColor"
  stroke-linejoin="round"
  shape-rendering={crisp ? 'crispEdges' : undefined}
  aria-hidden="true"
  focusable="false"
  {...rest}
  class={cn('ui-icon ui-caption', className)}
>
  <path {d} />
</svg>
