<script lang="ts">
  // Where the right click counts: a row or a whole list. Opens by right click, Shift+F10 and the
  // menu key. The caller draws the element: `{#snippet child({ props })}<div {...props}>`.
  import { ContextMenu } from 'bits-ui';
  import type { MenuTriggerProps } from '../types';

  const uid = $props.id();

  let { id, child: draw, disabled = false }: MenuTriggerProps = $props();

  /** Whether the focus stops at the element is the caller's, and `disabled` is no attribute of a div. */
  function own(props: Record<string, unknown>): Record<string, unknown> {
    const out = { ...props };
    delete out.tabindex;
    delete out.disabled;
    return out;
  }
</script>

<ContextMenu.Trigger id={id ?? uid} {disabled}>
  {#snippet child({ props })}{@render draw({ props: own(props) })}{/snippet}
</ContextMenu.Trigger>
