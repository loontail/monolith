<script lang="ts">
  // The element of a row. With a reason why it is off it stays reachable and says the reason: in its
  // tooltip, and at once when it is clicked or its key is pressed (`flashWhy`), the menu staying open.
  import { mergeProps } from 'bits-ui';
  import type { Snippet } from 'svelte';
  import { ariaKeys } from '../press';
  import { flashWhy, tipProps } from '../tip';
  import { menuRow } from './look';

  interface Props {
    /** What the menu gives the row. */
    props: Record<string, unknown>;
    /** Over a second line. */
    tall?: boolean;
    danger?: boolean;
    why?: string;
    /** A tooltip of a row that is on. */
    tip?: string;
    /** Shown as off; it still acts. */
    dim?: boolean;
    busy?: boolean;
    keys?: string;
    children: Snippet;
  }

  let {
    props,
    tall = false,
    danger = false,
    why,
    tip,
    dim = false,
    busy = false,
    keys,
    children,
  }: Props = $props();

  let reason = $derived(
    why
      ? {
          ...tipProps({ text: why, side: 'right' }),
          'aria-description': why,
          'aria-disabled': 'true',
          'data-why': '',
        }
      : tip
        ? { ...tipProps({ text: tip, side: 'right' }), 'aria-description': tip }
        : {},
  );
  /** The menu's own handlers first; a key of the menu clicks the row too. */
  let own = $derived(
    why
      ? mergeProps(props, { onclick: (e: MouseEvent) => flashWhy(e.currentTarget as HTMLElement, why) })
      : props,
  );
</script>

<div
  {...own}
  {...reason}
  aria-busy={busy ? 'true' : undefined}
  data-dim={dim ? '' : undefined}
  aria-keyshortcuts={ariaKeys(keys?.split(' '))}
  class={menuRow({ tall, danger })}
>
  {@render children()}
</div>
