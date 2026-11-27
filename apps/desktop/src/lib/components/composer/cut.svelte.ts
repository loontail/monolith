// Whether a chip's name shows less than it holds (docs/design/redesign/chat.md 2.9): a chip that gives
// way in a narrow row, or whose name is longer than its room, keeps the name in its tooltip.

import type { Attachment } from 'svelte/attachments';

export class Cut {
  /** The element shows less than its text. */
  value = $state(false);

  /** `{@attach cut.attach}` on the element that truncates. */
  readonly attach: Attachment<HTMLElement> = (el) => {
    const look = () => {
      this.value = el.scrollWidth > el.clientWidth;
    };
    look();
    if (typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(look);
    watch.observe(el);
    return () => watch.disconnect();
  };
}
