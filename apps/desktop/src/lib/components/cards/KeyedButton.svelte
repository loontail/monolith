<script lang="ts">
  // The button that answers a card (Allow once, Approve, Submit, Answer): its keys stand in its
  // tooltip, not on it ("Allow once  Ctrl Enter"), and still name it for a screen reader
  // (`aria-keyshortcuts`). Without keys (a guard forbids them, a reason typed for Deny) it is a
  // plain button; while it waits for something its tooltip says what (Pressable's `why`).
  import { Button, Tip, type ButtonProps } from '$lib/components/ui';

  interface Props extends Omit<ButtonProps, 'hint' | 'children'> {
    /** Its words. */
    label: string;
    /** The keys that press it, as caps ("Ctrl", "Enter"); none: no key does. */
    keys?: readonly string[] | undefined;
  }

  let { label, keys = [], ...rest }: Props = $props();

  /** The caps as `aria-keyshortcuts` names them ("Control+Enter"), as the primitives do. */
  const ARIA: Readonly<Record<string, string>> = { Ctrl: 'Control', Cmd: 'Meta', Win: 'Meta', Esc: 'Escape' };
  let aria = $derived(keys.length > 0 ? keys.map((key) => ARIA[key] ?? key).join('+') : undefined);
</script>

<Tip text={label} {keys} names off={keys.length === 0}>
  {#snippet children({ props })}
    <Button {...rest} {...props} aria-keyshortcuts={aria}>{label}</Button>
  {/snippet}
</Tip>
