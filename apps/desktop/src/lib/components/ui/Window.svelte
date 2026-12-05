<script lang="ts">
  // A window over the app (Settings): its menu at the left, on the frame as the app's side bar, its
  // pages at the right on an island set into the frame as the app's are, flush with the menu and
  // 8 px from the window's other edges; tone parts them, no line (under forced colours the island
  // draws its outline). A list beside a page may stand as an island of its own (IslandSide). The
  // menu's edge may move (`navEdge`, `navWidth`). It appears
  // without motion; the close button, Esc and a click outside close it, and a dialog over it closes
  // first, alone. Menus and popovers close when it opens. Under glass it is the light frost with its
  // rim (theme.css `frost`), 20 round, over a light scrim; its menu's words stand on the frost as the
  // side bar's on the frame, a step stronger, and its pages on an opaque island 8 px in, 12 round, so
  // the two corners are one curve apart and the pages keep the sharpest text.
  import { Dialog, mergeProps } from 'bits-ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import { overlay, overlays } from '$lib/overlays.svelte';
  import { cn } from '$lib/utils';
  import { setModal } from './around';
  import { focusables, giveBack, openers } from './focus';
  import IconButton from './IconButton.svelte';
  import { X } from './icons';
  import Island from './Island.svelte';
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
  /** Its corners, px: its page's island's 12 and the 8 px it stands in. */
  const RADIUS = 20;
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
      class="fixed inset-0 z-window grid place-items-center bg-scrim scrim-glass"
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
              'flex h-[min(720px,calc(100vh-48px))] w-[min(1040px,calc(100vw-48px))] overflow-hidden rounded-window border border-line surface-frame text-base text-fg shadow-window outline-none frost',
              className,
            )}
          >
            <!-- It stands on the frost as the side bar on the frame: its words a step stronger, and
                 under glass the page it is on the frame's chosen plate, a row under the pointer the
                 frame's faint veil. -->
            <div
              bind:this={menu}
              tabindex="-1"
              class="flex w-[216px] shrink-0 flex-col gap-px overflow-y-auto px-2.5 py-[18px] outline-none glass:[--hover:var(--hover-frame-glass)]"
              data-on-frame
              style:width={navWidth === undefined ? undefined : `${navWidth}px`}
            >
              <div class="shrink-0 px-2.5 pt-0.5 pb-4 text-title leading-normal">{title}</div>
              {@render nav()}
            </div>
            {@render navEdge?.()}
            <!-- Its pages are a pane (`data-pane`): a page that scrolls under the close button marks it
                 (`scrollEdge`), and the band there frosts. -->
            <div class="flex min-w-0 flex-1 py-2 pr-2" data-window-pages>
              <Island split class="flex-1" data-pane>
                <div class="flex min-h-0 flex-1 flex-col">{@render children()}</div>
                <!-- The page runs to the island's top; the close button stands over it, out of the
                     flow, on a band that is clear at rest (a page's head stands in it) and frost with
                     a line at its foot while the page is scrolled under it. -->
                <div
                  class="close-band pointer-events-none absolute inset-x-0 top-0 z-bar h-12"
                  aria-hidden="true"
                ></div>
                <!-- The last stop of the Tab key. A cross that closes says so itself: no tooltip. 9 px
                     into the island's 12 from its top and its end: 3 round. -->
                <IconButton
                  label={closeLabel ?? t('ui.close')}
                  icon={X}
                  tip={false}
                  corner="2xs"
                  class="absolute top-[9px] right-[9px] z-bar"
                  onclick={() => onclose('button')}
                  data-window-close
                />
              </Island>
            </div>
          </div>
        {/snippet}
      </Dialog.Content>
    </Dialog.Overlay>
  </Dialog.Portal>
</Dialog.Root>

<style>
  /* Over what scrolled under it: the island's own tone, as a pane's head over its scroller, with a
     line at its foot (a border under forced colours, where shadows go). Under glass it is frost the
     page is seen through, as a pane's head is: the tone does not quite cover it. */
  .close-band::before {
    content: '';
    position: absolute;
    inset: 0;
    background-color: var(--surface);
    opacity: 0;
    transition: opacity 120ms var(--ease);
  }
  :global([data-pane][data-scrolled]) .close-band {
    box-shadow: 0 1px 0 var(--line);
    @media (forced-colors: active) {
      border-bottom: 1px solid var(--line);
    }
    &::before {
      opacity: 1;
    }
  }
  :global(:root[data-glass]:not([data-pane-live]) [data-pane][data-scrolled]) .close-band {
    backdrop-filter: var(--frost-head-filter);
    &::before {
      opacity: var(--frost-head-cover);
    }
  }
</style>
