<script lang="ts">
  // A window over the app (Settings): its menu at the left, on the frame's tone as the app's side
  // bar, its pages at the right on the sheet's; tone parts them, no line (under forced colours,
  // where both are the system's ground, a line does). The menu's edge may move
  // (`navEdge`, `navWidth`). It appears
  // without motion; the close button, Esc and a click outside close it, and a dialog over it closes
  // first, alone. Menus and popovers close when it opens.
  import { Dialog, mergeProps } from 'bits-ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import { overlay, overlays } from '$lib/overlays.svelte';
  import { cn } from '$lib/utils';
  import { setModal } from './around';
  import { focusables, giveBack, openers } from './focus';
  import IconButton from './IconButton.svelte';
  import { X } from './icons';
  import type { CloseReason, WindowProps } from './types';

  let {
    open = $bindable(false),
    title,
    label,
    closeLabel,
    nav,
    navWidth,
    navEdge,
    children,
    onclose,
    class: className,
    ...rest
  }: WindowProps = $props();

  const t = i18n.t;
  const RADIUS = 14;
  setModal();

  let content = $state<HTMLElement | null>(null);
  let menu = $state<HTMLElement>();
  let back: HTMLElement[] = [];

  // Before its content is there: a field in it takes the focus as soon as it is, and what floats over
  // the page would float over it, and hear Esc after it.
  $effect.pre(() => {
    if (!open) return;
    back = openers();
    overlays.closeFloating();
  });

  function enter(e: Event) {
    e.preventDefault();
    (focusables(menu)[0] ?? menu)?.focus({ preventScroll: true });
  }

  function leave(e: Event) {
    e.preventDefault();
    giveBack(content, back);
  }

  function ask(e: Event, reason: CloseReason) {
    e.preventDefault();
    if (e.target instanceof Element && e.target.closest('[data-overlay="notice"]')) return;
    onclose(reason);
  }
</script>

<Dialog.Root bind:open={() => open, () => undefined}>
  <Dialog.Portal>
    <Dialog.Overlay
      class="fixed inset-0 z-window grid place-items-center bg-scrim"
      data-overlay="sheet"
      data-own-esc
      {@attach overlay('sheet', RADIUS)}
    >
      <Dialog.Content
        bind:ref={content}
        preventScroll={false}
        onOpenAutoFocus={enter}
        onCloseAutoFocus={leave}
        onEscapeKeydown={(e) => ask(e, 'esc')}
        onInteractOutside={(e) => ask(e, 'outside')}
      >
        {#snippet child({ props })}
          <div
            {...mergeProps(props, rest)}
            aria-label={label}
            class={cn(
              'flex h-[min(720px,calc(100vh-48px))] w-[min(1040px,calc(100vw-48px))] overflow-hidden rounded-xl border border-line surface-ground text-base text-fg shadow-window outline-none',
              className,
            )}
          >
            <div
              bind:this={menu}
              tabindex="-1"
              class="flex w-[216px] shrink-0 flex-col gap-px overflow-y-auto border-line surface-frame px-2.5 py-[18px] outline-none forced-colors:border-r"
              style:width={navWidth === undefined ? undefined : `${navWidth}px`}
            >
              <div class="shrink-0 px-2.5 pt-0.5 pb-4 text-title leading-normal">{title}</div>
              {@render nav()}
            </div>
            {@render navEdge?.()}
            <div class="flex min-w-0 flex-1 flex-col">
              <div class="flex min-h-0 flex-1 flex-col">{@render children()}</div>
              <!-- The last stop of the Tab key, above the page. A page's list may reach up beside it
                   (MasterDetail): only its button takes the pointer. -->
              <div
                class="pointer-events-none order-first flex h-12 shrink-0 items-center justify-end px-3 *:pointer-events-auto"
              >
                <!-- A cross that closes says so itself: no tooltip. 10 px into the window's 14: 4 round. -->
                <IconButton
                  label={closeLabel ?? t('ui.close')}
                  icon={X}
                  tip={false}
                  corner="xs"
                  onclick={() => onclose('button')}
                />
              </div>
            </div>
          </div>
        {/snippet}
      </Dialog.Content>
    </Dialog.Overlay>
  </Dialog.Portal>
</Dialog.Root>
