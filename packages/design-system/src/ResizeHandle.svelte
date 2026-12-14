<script lang="ts">
  // The edge between two parts of the window: dragged, or moved with the arrows; a double click puts
  // it back.
  import { mergeProps } from 'bits-ui';
  import { cn } from './base/utils';
  import type { ResizeHandleProps } from './types';

  let {
    axis,
    value = $bindable(),
    min,
    max,
    default: initial,
    label,
    reverse = false,
    step = 16,
    onchange,
    onend,
    onreset,
    frame = false,
    class: className,
    ...rest
  }: ResizeHandleProps = $props();

  let drag = $state<{ at: number; from: number } | null>(null);

  const clamp = (n: number) => Math.round(Math.min(max, Math.max(min, n)));
  /** Where the pointer is along the axis. */
  const at = (e: PointerEvent) => (axis === 'x' ? e.clientX : e.clientY);
  /** The part that grows stands after the edge. */
  let sign = $derived(reverse ? -1 : 1);

  function set(next: number) {
    const clamped = clamp(next);
    if (clamped === value) return;
    if (onchange) onchange(clamped);
    else value = clamped;
  }

  function start(e: PointerEvent & { currentTarget: HTMLElement }) {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag = { at: at(e), from: value };
  }

  function move(e: PointerEvent) {
    if (drag) set(drag.from + sign * (at(e) - drag.at));
  }

  function end() {
    if (!drag) return;
    const moved = drag.from !== value;
    drag = null;
    if (moved) onend?.(value);
  }

  function key(e: KeyboardEvent) {
    const less = axis === 'x' ? 'ArrowLeft' : 'ArrowUp';
    const more = axis === 'x' ? 'ArrowRight' : 'ArrowDown';
    const next =
      e.key === less
        ? value - sign * step
        : e.key === more
          ? value + sign * step
          : e.key === 'Home'
            ? min
            : e.key === 'End'
              ? max
              : null;
    if (next === null) return;
    e.preventDefault();
    const before = value;
    set(next);
    if (value !== before) onend?.(value);
  }

  function restore() {
    if (onreset) return onreset();
    const before = value;
    set(initial);
    if (value !== before) onend?.(value);
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex (a separator that moves is a control) -->
<div
  role="separator"
  tabindex="0"
  aria-label={label}
  aria-orientation={axis === 'x' ? 'vertical' : 'horizontal'}
  aria-valuenow={value}
  aria-valuemin={min}
  aria-valuemax={max}
  data-dragging={drag ? '' : undefined}
  class={cn(
    'group z-resize flex touch-none outline-none',
    axis === 'x' ? 'w-1.5 cursor-col-resize justify-center' : 'h-1.5 cursor-row-resize items-center',
    className,
  )}
  {...mergeProps(rest, {
    onpointerdown: start,
    onpointermove: move,
    onpointerup: end,
    onpointercancel: end,
    onlostpointercapture: end,
    onkeydown: key,
    ondblclick: restore,
  })}
>
  <!-- With the keys on it, the line is the focus ring's, 2 px of its colour: a 1 px line is not seen.
       On the frame it is 2 px always: in the middle of the 8 px gap a 1 px line stands on half pixels,
       drawn half as strong across two. -->
  <span
    class={cn(
      'pointer-events-none block opacity-0 group-hover:opacity-100 keys:group-focus-visible:bg-focus keys:group-focus-visible:opacity-100 group-data-dragging:opacity-100',
      frame ? 'bg-line-frame' : 'bg-line-strong',
      axis === 'x'
        ? ['h-full keys:group-focus-visible:w-0.5', frame ? 'w-0.5' : 'w-px']
        : ['w-full keys:group-focus-visible:h-0.5', frame ? 'h-0.5' : 'h-px'],
    )}
  ></span>
</div>
