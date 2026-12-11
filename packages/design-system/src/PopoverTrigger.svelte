<script lang="ts">
  // What opens the popover, drawn by the caller: `{#snippet child({ props })}<Button {...props} …>`.
  // It opens and closes as the mouse's button goes down, as a menu's button does (`press-pick.ts`):
  // the click that ends that press does nothing more; the button has the focus before it opens, so the
  // popover gives it back there. A touch and the keys open it on the click (Enter, Space), and
  // ArrowDown opens it, as it opens a menu, unless the arrows move along a list the button stands in
  // (`arrows`).
  import { Popover } from 'bits-ui';
  import { opensByKey, pressToggles, sameChoice } from './press-pick';
  import { popoverOf } from './popover-state';
  import type { PopoverTriggerProps } from './types';

  const uid = $props.id();

  let { id, child: draw, disabled = false, arrows = true }: PopoverTriggerProps = $props();

  const popover = popoverOf('Trigger');

  type Handler<E extends Event> = ((event: E) => void) | undefined;

  function own(props: Record<string, unknown>): Record<string, unknown> {
    const [click, key] = [props.onclick as Handler<MouseEvent>, props.onkeydown as Handler<KeyboardEvent>];
    return {
      ...props,
      onpointerdown: (event: PointerEvent) => {
        if (!disabled)
          pressToggles(
            event,
            () => click?.(event),
            () => popover.open,
          );
      },
      onclick: (event: MouseEvent) => {
        if (event.currentTarget instanceof Element && sameChoice(event, event.currentTarget)) return;
        click?.(event);
      },
      onkeydown: (event: KeyboardEvent) => {
        if (arrows && !disabled && !popover.open && opensByKey(event)) {
          event.preventDefault();
          popover.show();
        } else key?.(event);
      },
    };
  }
</script>

<Popover.Trigger bind:ref={() => popover.trigger, (el) => (popover.trigger = el)} id={id ?? uid} {disabled}>
  {#snippet child({ props })}{@render draw({ props: own(props) })}{/snippet}
</Popover.Trigger>
