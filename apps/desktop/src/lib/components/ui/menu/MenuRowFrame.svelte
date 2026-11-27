<script lang="ts">
  // The element of a row. With a reason why it is off it stays reachable and says the reason.
  import type { Snippet } from 'svelte';
  import { ariaKeys } from '../press';
  import { tipProps } from '../tip';
  import { menuRow } from './look';
  import type { MenuState } from './state';

  interface Props {
    /** What the menu gives the row. */
    props: Record<string, unknown>;
    look: MenuState['look'];
    /** Under a mark or over a second line. */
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
    look,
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
</script>

<div
  {...props}
  {...reason}
  aria-busy={busy ? 'true' : undefined}
  data-dim={dim ? '' : undefined}
  aria-keyshortcuts={ariaKeys(keys?.split(' '))}
  class={menuRow({ tall, danger, compact: look === 'context' })}
>
  {@render children()}
</div>
