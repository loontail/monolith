// The open path menu of one chat view (W3-06b): what it is for and where the pointer was.
// The menu itself (PathMenu.svelte) loads the first time it opens.

import type { PathMenuItem } from './paths';

export class PathMenuState {
  open = $state(false);
  /** Whether the menu was ever opened (it mounts from then on). */
  used = $state(false);
  item = $state.raw<PathMenuItem | null>(null);
  at = $state({ x: 0, y: 0 });

  show(event: MouseEvent | KeyboardEvent, item: PathMenuItem): void {
    if (
      typeof MouseEvent !== 'undefined' &&
      event instanceof MouseEvent &&
      event.clientX + event.clientY > 0
    ) {
      this.at = { x: event.clientX, y: event.clientY };
    } else {
      const rect = (event.currentTarget as HTMLElement | null)?.getBoundingClientRect();
      this.at = { x: rect?.left ?? 0, y: rect?.bottom ?? 0 };
    }
    this.item = item;
    this.used = true;
    this.open = true;
  }
}
