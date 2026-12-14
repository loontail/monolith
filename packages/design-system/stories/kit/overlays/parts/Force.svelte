<script lang="ts">
  // States on the rows of what floats: a menu, a popover, a pick list. Those are drawn at the end of
  // the page, outside the story, where the frame's `pseudo` and `data-force` do not reach, and their
  // rows take no attributes of the story's. A row is named by the words it starts with:
  //
  //   <Force rows={{ Hover: ['lit', 'hover'], Pressed: ['lit', 'hover', 'active'] }}>…</Force>
  //
  // `lit` is the menu's own mark of the row the pointer or the keys are at (`data-highlighted`); a
  // pick list's row is lit by `aria-selected`, which its list sets. `keys` marks the page as the keys
  // do, so the ring of `focus-visible` is drawn. What floats and names its own states (`data-force` on a
  // popover's row) gets them too. A moment after the story draws, as the menus open.
  import type { Snippet } from 'svelte';
  import { forceStates, PSEUDO_STATES, twinStates, type PseudoState } from '../../../../.storybook/pseudo';

  type RowState = PseudoState | 'lit';

  let {
    rows = {},
    keys = false,
    children,
  }: { rows?: Record<string, readonly RowState[]>; keys?: boolean; children: Snippet } = $props();

  /** What a row of a floating panel is. */
  const ROW = '[role^="menuitem"], [role="option"], [data-overlay] button, [data-overlay] [role="button"]';

  $effect(() => {
    const undo: (() => void)[] = [];
    const timer = setTimeout(() => {
      const found = [...document.querySelectorAll<HTMLElement>(ROW)];
      for (const [words, states] of Object.entries(rows)) {
        const row = found.find((el) => (el.textContent ?? '').trim().startsWith(words));
        if (!row) continue;
        for (const state of states) {
          if (state === 'lit') {
            row.setAttribute('data-highlighted', '');
            undo.push(() => row.removeAttribute('data-highlighted'));
          } else {
            row.classList.add(PSEUDO_STATES[state]);
            undo.push(() => row.classList.remove(PSEUDO_STATES[state]));
          }
        }
      }
      twinStates();
      undo.push(forceStates(document.body, undefined));
      if (keys) {
        document.documentElement.setAttribute('data-keys', '');
        undo.push(() => document.documentElement.removeAttribute('data-keys'));
      }
    }, 150);
    return () => {
      clearTimeout(timer);
      for (const step of undo) step();
    };
  });
</script>

{@render children()}
