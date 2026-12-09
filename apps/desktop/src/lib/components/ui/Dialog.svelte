<script lang="ts">
  // A dialog over the dimmed app (under glass the light frost with its rim over the scrim every modal
  // has, which dims and never blurs, theme.css `frost`, `scrim-glass`; the scrim and the card each
  // fade on their own, so the frost sees the page the whole time, `scrim-fade`): a card with its
  // title, a line under it that says what it is about, and a close mark in the corner; the content,
  // labels over their fields; at the foot Cancel, then the action. The parent decides when it closes:
  // Esc, a click outside and the close mark ask for it (`onclose`), and none of them does while it is
  // `busy`. Once something was typed into it, a click
  // outside asks nothing: the card only gives a little, and what was typed stays (Esc, Cancel and the
  // close mark are the ways out). It comes in `--motion-dialog`; going, it takes no click, and one
  // meant for the app under it reaches the app. The buttons are the caller's; with
  // `settleMs` the action takes a single click of the user, and only once the dialog was on screen
  // that long (`gate.armed`, `gate.takes(event)`). Where what it asks about arrives or changes while
  // it is open, the caller names it (`settleOn`), and the action settles again from there. Menus and
  // popovers close when it opens: it stands beside the one it is opened from, not in it. A short
  // question that its title and line say whole may be one band instead (`sign`): the sign, the words
  // and the buttons in a row.
  import { Dialog, mergeProps } from 'bits-ui';
  import { untrack } from 'svelte';
  import { Gate } from '$lib/gate.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import { moveMs } from '$lib/motion';
  import { overlay, overlays } from '$lib/overlays.svelte';
  import { cn } from '$lib/utils';
  import { setModal } from './around';
  import DialogFoot from './DialogFoot.svelte';
  import { scrollStop } from './scroll';
  import { focusables, giveBack, openers } from './focus';
  import IconButton from './IconButton.svelte';
  import { X } from './icons';
  import { tv } from './tv';
  import type { DialogProps } from './types';

  let {
    open = $bindable(false),
    title,
    description,
    size = 'md',
    kind = 'dialog',
    placement = 'centre',
    steady = false,
    initialFocus = 'first',
    busy = false,
    settleMs = 0,
    settleOn,
    children,
    sign,
    actions,
    aside,
    onclose,
    focusBack,
    class: className,
    ...rest
  }: DialogProps = $props();

  const t = i18n.t;
  /** Its corners, px: a dialog's 14; over the page (Search) the command bar's 16, its rows' 10 6 px in. */
  const RADIUS = 14;
  const RADIUS_TOP = 16;
  /** Px a dialog keeps from the window's edges (the scrim's padding). */
  const MARGIN = 24;
  setModal();

  const panel = tv({
    base: [
      'flex max-w-full flex-col rounded-lg border border-line surface-card text-base wrap-anywhere text-fg shadow-window outline-none frost',
      'data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-[0.97] data-[state=open]:[--tw-animation-duration:var(--motion-dialog)]',
      'data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-[0.98] data-[state=closed]:pointer-events-none!',
    ],
    variants: {
      size: {
        /** A question: Delete, Stop, Discard. */
        sm: 'w-[420px]',
        /** A form. */
        md: 'w-[480px]',
        /** A list to pick from, or a form with a list in it. */
        lg: 'w-[560px]',
        /** What is read more than answered: an output, a review. */
        xl: 'w-[640px]',
        /** The icon editor in a dialog: its 392 px, the padding and the border, as far in on both sides. */
        icon: 'w-[434px]',
        /** Two panes, or a list of many columns (Add a remote). */
        wide: 'w-[720px]',
        terminal: 'w-[820px]',
      },
      placement: {
        centre: 'relative max-h-[calc(100vh-48px)] gap-[18px] px-5 pt-[18px] pb-5',
        /**
         * A list over the page (Search, the command bar): its rows 6 px in, 10 round in its 16, 36 high
         * with their words 12 from their edge.
         */
        top: 'max-h-[min(560px,calc(100vh-160px))] overflow-hidden rounded-float origin-top [&_[role=option]]:min-h-9 [&_[role=option]]:rounded-pop [&_[role=option]]:px-3',
        /** One row: the sign, the words, the buttons. */
        band: 'w-[576px] flex-row items-center gap-3.5 py-3.5 pr-3.5 pl-4',
      },
    },
  });

  const gate = new Gate(untrack(() => settleMs));
  let content = $state<HTMLElement | null>(null);
  let body = $state<HTMLElement>();
  let footer = $state<HTMLElement>();
  let back: HTMLElement[] = [];

  /** Px from the window's top where a steady dialog stays; null while it is centred. */
  let top = $state<number | null>(null);
  /** The user typed into it, or changed a field, since it opened. */
  let typed = false;

  // Before its content is there: a field in it takes the focus as soon as it is, and what floats over
  // the page would float over it, and hear Esc after it.
  $effect.pre(() => {
    if (!open) return;
    back = openers();
    typed = false;
    overlays.closeFloating();
  });

  $effect(() => {
    // Shown again whenever what it asks about is new; held while there is nothing yet.
    if (!open || settleOn === null) return;
    void settleOn;
    gate.show();
    return () => gate.hide();
  });

  // Once it is placed, a steady dialog keeps its top: where its centre is, less half its height
  // (it may still be zooming in).
  $effect(() => {
    top = null;
    if (!open || !steady || placement !== 'centre' || !content) return;
    void size;
    const panel = content;
    const frame = requestAnimationFrame(() => {
      const box = panel.getBoundingClientRect();
      top = Math.max(0, Math.round(box.top + box.height / 2 - panel.offsetHeight / 2));
    });
    return () => cancelAnimationFrame(frame);
  });

  // What a steady dialog holds may grow past the room under its top (a list arrives, a plan opens):
  // then it rises just as far as it must, never above the margin, and keeps that top. It never goes
  // down again, so what stands in it moves only when it would not fit.
  let placed = $derived(top !== null);
  $effect(() => {
    const inner = body;
    const panel = content;
    if (!placed || !inner || !panel) return;
    const fit = () => {
      const over = inner.scrollHeight - inner.clientHeight;
      const now = untrack(() => top);
      if (over <= 1 || now === null) return;
      // Its height with nothing cut, wherever its top is now.
      const room = Math.max(MARGIN, window.innerHeight - MARGIN - (panel.offsetHeight + over));
      if (room < now) top = room;
    };
    const sizes = new ResizeObserver(fit);
    const follow = () => {
      sizes.disconnect();
      sizes.observe(inner);
      for (const child of inner.children) sizes.observe(child);
      fit();
    };
    const kids = new MutationObserver(follow);
    kids.observe(inner, { childList: true });
    follow();
    return () => {
      kids.disconnect();
      sizes.disconnect();
    };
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
    if (kind !== 'dialog' || busy) return;
    // A stray click beside a form does not throw away what was typed into it; the command bar,
    // which is only looked through, goes.
    if (typed && placement === 'centre') nudge();
    else onclose('outside');
  }

  /** The card gives a little where the click is no way out. */
  function nudge(): void {
    const ms = moveMs();
    if (ms === 0 || !content || typeof content.animate !== 'function') return;
    content.animate([{ scale: 1 }, { scale: 1.012 }, { scale: 1 }], { duration: ms, easing: 'ease-out' });
  }
</script>

<Dialog.Root bind:open={() => open, () => undefined}>
  <Dialog.Portal>
    <Dialog.Overlay
      class={[
        'fixed inset-0 z-dialog grid justify-items-center bg-scrim p-6 scrim-glass scrim-fade',
        placement === 'top' ? 'items-start pt-24' : top !== null ? 'items-start' : 'items-center',
      ]}
      style={top === null ? undefined : `padding-top: ${top}px`}
      data-overlay="dialog"
      data-command-bar={placement === 'top' || undefined}
      data-own-esc
      {@attach overlay('dialog', placement === 'top' ? RADIUS_TOP : RADIUS)}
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
            {...mergeProps(props, rest, { oninput: () => (typed = true) })}
            role={kind === 'alert' ? 'alertdialog' : 'dialog'}
            aria-busy={busy ? 'true' : undefined}
            class={cn(panel({ size, placement: sign ? 'band' : placement }), className)}
            style:max-height={top === null ? undefined : `calc(100vh - ${top}px - ${MARGIN}px)`}
            data-steady={top === null ? undefined : ''}
          >
            {#if sign}
              {@render sign()}
              <div class="grid min-w-0 flex-1 gap-0.5" data-dialog-head>
                <Dialog.Title class="text-[calc(var(--fs-base)+1px)] leading-5 font-semibold">
                  {title}
                </Dialog.Title>
                {#if description}
                  <Dialog.Description>
                    {#snippet child({ props })}
                      <p {...props} class="text-label leading-[18px] text-muted">
                        {#if typeof description === 'string'}{description}{:else}{@render description()}{/if}
                      </p>
                    {/snippet}
                  </Dialog.Description>
                {/if}
              </div>
              <div bind:this={footer} class="flex shrink-0 items-center gap-2">{@render actions?.(gate)}</div>
            {:else if placement === 'top'}
              <Dialog.Title class="sr-only">{title}</Dialog.Title>
              <div bind:this={body} class="flex min-h-0 flex-1 flex-col">{@render children?.()}</div>
            {:else}
              <div class="flex shrink-0 items-start gap-3" data-dialog-head>
                <div class="grid min-w-0 flex-1 gap-[3px]">
                  <Dialog.Title
                    class="text-[calc(var(--fs-title)-1px)] leading-[1.375] font-semibold tracking-[-0.01em]"
                  >
                    {title}
                  </Dialog.Title>
                  {#if description}
                    <Dialog.Description>
                      {#snippet child({ props })}
                        <p {...props} class="text-row leading-[1.45] text-muted">
                          {#if typeof description === 'string'}{description}{:else}{@render description()}{/if}
                        </p>
                      {/snippet}
                    </Dialog.Description>
                  {/if}
                </div>
                <!-- The close mark's room. -->
                <span class="w-[21px] shrink-0"></span>
              </div>
              <!-- The scroll bar stands at the panel's edge; focus rings of the content have room. A
                body that scrolls is a tab stop, so the keys reach what has no control. A question
                that its title and line say whole has none. -->
              <div
                bind:this={body}
                {@attach scrollStop}
                class="-mx-5 -my-1 flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto px-5 py-1 focus-inset empty:hidden"
                data-dialog-body
              >
                {@render children?.()}
              </div>
              {#if actions || aside}
                <DialogFoot bind:ref={footer} {aside}>{@render actions?.(gate)}</DialogFoot>
              {/if}
              <!-- The last stop of the Tab key, in the corner: as far from the top as from the side (15,
                   past the panel's 14, so it keeps its own 6), its middle on the title's line. -->
              <IconButton
                label={t('ui.close')}
                icon={X}
                keys={['Esc']}
                size="sm"
                tip="left"
                disabled={busy}
                class="absolute top-[15px] right-[15px]"
                onclick={() => onclose('button')}
                data-dialog-close
              />
            {/if}
          </div>
        {/snippet}
      </Dialog.Content>
    </Dialog.Overlay>
  </Dialog.Portal>
</Dialog.Root>
