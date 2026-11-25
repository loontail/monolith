<script lang="ts">
  // A dialog over the dimmed app (design-system.md 2.10). The parent decides when it closes: Esc, a
  // click outside and nothing else ask for it (`onclose`), and neither does while it is `busy`. The
  // buttons are the caller's; with `settleMs` the action takes a single click of the user, and only
  // once the dialog was on screen that long (`gate.armed`, `gate.takes(event)`). Where the question
  // changes while it is open, the caller keys it. Menus and popovers close when it opens: it stands
  // beside the one it is opened from, not in it.
  import { Dialog, mergeProps } from 'bits-ui';
  import { untrack } from 'svelte';
  import { Gate } from '$lib/gate.svelte';
  import { overlay, overlays } from '$lib/overlays.svelte';
  import { cn } from '$lib/utils';
  import { setModal } from './around';
  import { focusables, giveBack, openers } from './focus';
  import { tv } from './tv';
  import type { DialogProps } from './types';

  let {
    open = $bindable(false),
    title,
    size = 'lg',
    kind = 'dialog',
    placement = 'centre',
    initialFocus = 'first',
    busy = false,
    settleMs = 0,
    children,
    actions,
    aside,
    onclose,
    focusBack,
    class: className,
    ...rest
  }: DialogProps = $props();

  const RADIUS = 14;
  setModal();

  const panel = tv({
    base: [
      'flex max-w-full flex-col rounded-xl border border-line-strong surface-card text-base wrap-anywhere text-fg outline-none',
      'data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-[0.98]',
      'data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-[0.98]',
    ],
    variants: {
      size: {
        sm: 'w-[440px]',
        md: 'w-[500px]',
        lg: 'w-[520px]',
        xl: 'w-[640px]',
        terminal: 'w-[820px]',
      },
      placement: {
        centre: 'max-h-[calc(100vh-48px)] gap-4 p-[22px]',
        top: 'max-h-[min(560px,calc(100vh-160px))] overflow-hidden shadow-window',
      },
    },
  });

  const gate = new Gate(untrack(() => settleMs));
  let content = $state<HTMLElement | null>(null);
  let body = $state<HTMLElement>();
  let footer = $state<HTMLElement>();
  let back: HTMLElement[] = [];

  // Before its content is there: a field in it takes the focus as soon as it is, and what floats over
  // the page would float over it, and hear Esc after it.
  $effect.pre(() => {
    if (!open) return;
    back = openers();
    overlays.closeFloating();
  });

  $effect(() => {
    if (!open) return;
    gate.show();
    return () => gate.hide();
  });

  function safe(): HTMLElement | undefined {
    return footer?.querySelector<HTMLElement>('[data-safe]') ?? focusables(footer)[0];
  }

  function enter(e: Event) {
    e.preventDefault();
    const target =
      initialFocus === 'first'
        ? focusables(body)[0]
        : initialFocus === 'primary'
          ? // Until it settled the action cannot have the focus.
            focusables(footer).at(-1)
          : undefined;
    // Where nothing else is asked for, Enter answers no.
    (target ?? safe() ?? content)?.focus({ preventScroll: true });
  }

  function leave(e: Event) {
    e.preventDefault();
    if (focusBack?.() ?? true) giveBack(content, back);
  }

  function esc(e: KeyboardEvent) {
    e.preventDefault();
    if (!busy) onclose('esc');
  }

  function outside(e: PointerEvent) {
    e.preventDefault();
    // A notice over the dialog is no click outside it.
    if (e.target instanceof Element && e.target.closest('[data-overlay="notice"]')) return;
    if (kind === 'dialog' && !busy) onclose('outside');
  }
</script>

<Dialog.Root bind:open={() => open, () => undefined}>
  <Dialog.Portal>
    <Dialog.Overlay
      class={[
        'fixed inset-0 z-dialog grid justify-items-center bg-scrim p-6 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=closed]:animate-out data-[state=closed]:fade-out-0',
        placement === 'top' ? 'items-start pt-24' : 'items-center',
      ]}
      data-overlay="dialog"
      data-own-esc
      {@attach overlay('dialog', RADIUS)}
    >
      <Dialog.Content
        bind:ref={content}
        preventScroll={false}
        onOpenAutoFocus={enter}
        onCloseAutoFocus={leave}
        onEscapeKeydown={esc}
        onInteractOutside={outside}
      >
        {#snippet child({ props })}
          <div
            {...mergeProps(props, rest)}
            role={kind === 'alert' ? 'alertdialog' : 'dialog'}
            aria-busy={busy ? 'true' : undefined}
            class={cn(panel({ size, placement }), className)}
          >
            <Dialog.Title class={placement === 'top' ? 'sr-only' : 'shrink-0 text-dialog'}>
              {title}
            </Dialog.Title>
            {#if placement === 'top'}
              <div bind:this={body} class="flex min-h-0 flex-1 flex-col">{@render children()}</div>
            {:else}
              <!-- The scroll bar stands at the panel's edge; focus rings of the content have room. -->
              <div
                bind:this={body}
                class="-mx-[22px] -my-1 flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-[22px] py-1"
              >
                {@render children()}
              </div>
            {/if}
            {#if actions || aside}
              <!-- What does not fit goes to the next line, also at the right. -->
              <div bind:this={footer} class="flex shrink-0 flex-wrap items-center justify-end gap-2">
                {#if aside}
                  <span class="mr-auto flex min-w-0 flex-wrap items-center gap-2">{@render aside()}</span>
                {/if}
                {@render actions?.(gate)}
              </div>
            {/if}
          </div>
        {/snippet}
      </Dialog.Content>
    </Dialog.Overlay>
  </Dialog.Portal>
</Dialog.Root>
