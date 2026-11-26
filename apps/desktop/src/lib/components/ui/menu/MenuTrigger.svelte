<script lang="ts">
  // What opens the menu, drawn by the caller: `{#snippet child({ props })}<Button {...props} …>`.
  // It notes whether the pointer or a key opened it.
  import { DropdownMenu } from 'bits-ui';
  import type { MenuTriggerProps } from '../types';
  import { menuAround } from './state';

  const uid = $props.id();

  let { id, child: draw, disabled = false }: MenuTriggerProps = $props();

  const menu = menuAround('Trigger');

  type Handler<E extends Event> = ((event: E) => void) | undefined;

  function own(props: Record<string, unknown>): Record<string, unknown> {
    const [down, key] = [
      props.onpointerdown as Handler<PointerEvent>,
      props.onkeydown as Handler<KeyboardEvent>,
    ];
    return {
      ...props,
      onpointerdown: (event: PointerEvent) => {
        menu.byPointer = true;
        down?.(event);
      },
      onkeydown: (event: KeyboardEvent) => {
        menu.byPointer = false;
        key?.(event);
      },
    };
  }
</script>

<DropdownMenu.Trigger bind:ref={() => menu.trigger, (el) => (menu.trigger = el)} id={id ?? uid} {disabled}>
  {#snippet child({ props })}{@render draw({ props: own(props) })}{/snippet}
</DropdownMenu.Trigger>
