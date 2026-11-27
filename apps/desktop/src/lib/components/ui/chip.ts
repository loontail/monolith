// The look of a pill of `Chips` and of a `ChipToggle` (design-system.md 2.10): 22 high, padding 2 9,
// 12/18, a full radius, an inset line; on, the selected ground, the strong line and `fg`.

import { cn } from '$lib/utils';

export function chipLook(on: boolean): string {
  return cn(
    'relative hit-area inline-flex h-[22px] shrink-0 items-center gap-1.5 rounded-full border px-2 text-caption leading-[18px] whitespace-nowrap transition-colors select-none',
    on
      ? 'border-line-strong bg-selected text-fg forced-colors:border-[Highlight] forced-colors:bg-[Highlight] forced-colors:text-[HighlightText] forced-colors:forced-color-adjust-none'
      : 'border-line text-muted over:border-line-strong over:text-fg',
  );
}
