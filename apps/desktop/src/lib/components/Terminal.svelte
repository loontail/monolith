<script lang="ts">
  // A sign-in console (docs/design/chat-structured.md 6): xterm.js, bound to a login
  // TerminalSource, shown inside the dialog of the sign-in it runs. Links open only through the
  // confirm dialog. `windowKey` names the keys that stay the dialog's (its Esc).
  import type { TerminalSource } from '$lib/runtime/ports';
  import type { TerminalEvent } from '$lib/runtime/types';
  import { TerminalController, type ControllerHooks } from '$lib/terminal/controller';
  import { links, ui } from '$lib/stores';
  import { cn } from '$lib/utils';

  let {
    source,
    label,
    autofocus = false,
    onEvent,
    onFocusChange,
    windowKey,
    class: className,
  }: {
    source: TerminalSource;
    label: string;
    autofocus?: boolean;
    onEvent?: (event: TerminalEvent) => void;
    onFocusChange?: (focused: boolean) => void;
    windowKey?: (event: KeyboardEvent) => boolean;
    class?: string;
  } = $props();

  let container: HTMLDivElement | undefined = $state();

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
    };
    const view = new TerminalController(src, hooks, windowKey ? { windowKey } : {});
    view.mount(el);
    if (autofocus) queueMicrotask(() => view.focus());
    return () => {
      ui.terminalFocused = false;
      view.dispose();
    };
  });
</script>

<div
  bind:this={container}
  role="group"
  aria-label={label}
  class={cn(
    'monolith-terminal-frame relative min-h-0 min-w-0 flex-1 overflow-hidden rounded-md border border-line surface-side',
    className,
  )}
></div>
