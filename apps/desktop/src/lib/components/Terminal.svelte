<script lang="ts">
  // The terminal view (docs/design/ui-sessions.md 2): xterm.js on true black, bound to a
  // TerminalSource. `persistent` keeps the view (and its scrollback) when the component
  // goes away, e.g. while another chat is shown. Links open only through the confirm
  // dialog; the title comes from runtime events, never from xterm.js.
  import type { TerminalSource } from '$lib/runtime/ports';
  import type { TerminalEvent } from '$lib/runtime/types';
  import { TerminalController, type ControllerHooks, type Renderer } from '$lib/terminal/controller';
  import { keepView, keptView } from '$lib/terminal/registry';
  import { links, ui } from '$lib/stores';
  import { cn } from '$lib/utils';

  let {
    source,
    label,
    persistent = false,
    autofocus = false,
    onEvent,
    onFocusChange,
    class: className,
  }: {
    source: TerminalSource;
    label: string;
    persistent?: boolean;
    autofocus?: boolean;
    onEvent?: (event: TerminalEvent) => void;
    onFocusChange?: (focused: boolean) => void;
    class?: string;
  } = $props();

  let container: HTMLDivElement | undefined = $state();
  let renderer = $state<Renderer>('dom');

  $effect(() => {
    const src = source;
    const el = container;
    if (!el) return;
    const hooks: ControllerHooks = {
      onLink: (url) => void links.request(url),
      onEvent: (event) => onEvent?.(event),
      onFocusChange: (focused) => {
        ui.terminalFocused = focused;
        onFocusChange?.(focused);
      },
      onRenderer: (r) => (renderer = r),
    };
    let view = persistent ? keptView<TerminalController>(src) : undefined;
    if (view) view.setHooks(hooks);
    else {
      view = new TerminalController(src, hooks);
      if (persistent) keepView(src, view);
    }
    view.mount(el);
    renderer = view.renderer;
    if (autofocus) queueMicrotask(() => view.focus());
    return () => {
      ui.terminalFocused = false;
      view.unmount();
      if (!persistent) view.dispose();
    };
  });
</script>

<div
  bind:this={container}
  role="group"
  aria-label={label}
  data-renderer={renderer}
  class={cn(
    'dardanus-terminal-frame relative min-h-0 min-w-0 flex-1 overflow-hidden rounded-xl border border-border bg-black',
    className,
  )}
></div>
