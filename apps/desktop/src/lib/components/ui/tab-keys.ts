// How a tab is chosen: by a press, and by the keys that move to it. bits-ui chooses on focus alone,
// which asks a parent that refuses twice for one press, and once more whenever a dialog that closes
// hands the focus back.

type Listener = (event: never) => void;

/** What bits-ui gives a tab, with the keys in place of the focus. `choose` is told the tab's value. */
export function tabKeys(
  tab: Record<string, unknown>,
  choose: (value: string) => void,
): Record<string, unknown> {
  const move = tab.onkeydown as Listener | undefined;
  return {
    ...tab,
    onfocus: undefined,
    onkeydown: (event: KeyboardEvent) => {
      move?.call(event.currentTarget, event as never);
      const to = document.activeElement;
      if (to === event.currentTarget || !(to instanceof HTMLElement)) return;
      // One with a reason against it is reached and says it.
      if (to.getAttribute('role') !== 'tab' || to.getAttribute('aria-disabled') === 'true') return;
      if (to.dataset.value !== undefined) choose(to.dataset.value);
    },
  };
}
