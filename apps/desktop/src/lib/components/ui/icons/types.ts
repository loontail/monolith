import type { SVGAttributes } from 'svelte/elements';

/** What every icon takes: its size in px and, for layout, classes. */
export interface IconProps extends SVGAttributes<SVGSVGElement> {
  size?: number;
  class?: string;
}
