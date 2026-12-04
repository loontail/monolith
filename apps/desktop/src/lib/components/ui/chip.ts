// The look of a pill of `Chips` and of a `ChipToggle`: 22 high, padding 2 9,
// 12/18, a full radius, an inset line; on, the selected ground, the strong line and `fg`. Under glass
// a plate that lies on its surface, on a tint of the ink in a ring of it (theme.css `glass-chip`,
// which reads `glass-chip-on`); its border goes and the padding takes the pixel. No mark comes when
// it turns on: nothing beside it moves.

import { cn } from '$lib/utils';

export function chipLook(on: boolean): string {
  return cn(
    'relative hit-area inline-flex h-[22px] shrink-0 items-center gap-1.5 rounded-full border px-2 text-caption leading-[18px] whitespace-nowrap transition-colors select-none glass-chip glass:px-[9px]',
    on
      ? 'border-line-strong bg-selected text-fg forced-colors:border-[Highlight] forced-colors:bg-[Highlight] forced-colors:text-[HighlightText] forced-colors:forced-color-adjust-none glass-chip-on'
      : 'border-line text-muted over:border-line-strong over:text-fg',
  );
}
