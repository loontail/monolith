<script lang="ts" module>
  /** The places of the stack; one of them shows the notices at a time. */
  export type NoticePlaceName = 'side' | 'floating' | 'window';

  /**
   * What a place has shown, read once as a card comes and never followed: a notice, or the update's
   * card, that another place shows after it has moved is not new.
   */
  const shown = {
    notices: new Set<number>(),
    update: false,
  };
  /** Where the side bar's cards stand across, px, while the side bar is there. */
  let sideCards = $state<{ left: number; width: number } | null>(null);
</script>

<script lang="ts">
  // Outcomes without a place of their own. They stand at the foot of the side bar,
  // over its list, in the sheet's tone (under the command bar's scrim they stay there: the
  // window stays in sight); without a side bar, or while a dialog is open, at the window's foot on the left
  // (lifted out of the side bar over a dialog, as wide and as far in as they stood there),
  // where they cover neither the composer nor a commit button nor the terminal nor the dialog, and
  // the browser's page makes room (where not even a card has room beside a dialog, they wait unseen
  // until it closes); while the Settings window is open, at the foot of its page. The stack never
  // grows past its place: it scrolls, and a new notice is scrolled to. Floating, they stand 8 px into
  // the island at the window's left edge, as they stand 8 px over its foot (`NOTICE_FOOT`). An info goes after a while that does not pass while the pointer
  // or the focus is on it; an error stays until it is closed. The app's update stands last, nearest Settings, for as
  // long as there is one (UpdateNotice). A card comes in once, as it is new: one that moves to another
  // place is there at once. A card that goes sinks and fades as it came, and then the
  // others move into its place (not while it fades: their frost over its words would read as both).
  import { onDestroy, tick } from 'svelte';
  import { flip } from 'svelte/animate';
  import type { TransitionConfig } from 'svelte/transition';
  import { NoticeCard, scrollFade } from '@monolith/design-system';
  import { Ban, Check } from '@monolith/design-system/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import { ease, EASE_EXIT, moveMs, outMs } from '@monolith/design-system/motion';
  import { overlays } from '@monolith/design-system/overlays';
  import { layout, notices, updates } from '$lib/stores';
  import { expires, NOTICE_MS, type Notice } from '$lib/stores/notices.svelte';
  import { cn } from '@monolith/design-system/utils';
  import { focusInto } from './focus';
  import {
    keepClear,
    NOTICE_EDGE,
    NOTICE_FOOT,
    NOTICE_WIDTH,
    noticePlace,
    openDialog,
    whatMoves,
    wholeFoot,
    type NoticePlace,
  } from './notices';
  import UpdateNotice from './UpdateNotice.svelte';

  let { place }: { place: NoticePlaceName } = $props();

  let stack: HTMLElement | undefined = $state();
  let spot = $state<NoticePlace | null>(null);
  /** No card has room beside the dialog: they wait, unseen, until it closes. */
  let waiting = $state(false);
  /** More cards came than its place holds: it scrolls them (side and floating). */
  let scrolls = $state(false);

  /**
   * Where they stand now: the Settings window is the sheet; a dialog over all makes them float, but the
   * command bar (`data-command-bar`), under which the window stays in sight.
   */
  let host = $derived.by((): NoticePlaceName => {
    const modal = overlays.list.findLast(
      (o) => (o.kind === 'dialog' && !o.el.hasAttribute('data-command-bar')) || o.kind === 'sheet',
    );
    if (modal) return modal.kind === 'sheet' ? 'window' : 'floating';
    return layout.sideBar ? 'side' : 'floating';
  });
  let here = $derived(host === place);
  let floating = $derived(place === 'floating');
  /** In the side bar, on the frame, a card is a piece of the sheet, not a darker card. */
  let ground = $derived(place === 'side');
  /** The update's card is in the stack. */
  let update = $derived(updates.notice !== null);
  /** Floating over a dialog, it holds the side bar's cards: they keep their width and their left. */
  let lifted = $derived(floating && layout.sideBar ? sideCards : null);

  // The side bar tells where its cards stand, whenever its stack changes its size or place.
  $effect(() => {
    if (place !== 'side' || !stack) return;
    const box = stack;
    const measure = () => {
      const { left, width } = box.getBoundingClientRect();
      const style = getComputedStyle(box);
      const [start, end] = [parseFloat(style.paddingLeft) || 0, parseFloat(style.paddingRight) || 0];
      if (width > 0) sideCards = { left: left + start, width: width - start - end };
    };
    measure();
    const sizes = new ResizeObserver(measure);
    sizes.observe(box);
    window.addEventListener('resize', measure);
    return () => {
      sizes.disconnect();
      window.removeEventListener('resize', measure);
      sideCards = null;
    };
  });

  /** A card in this place: new once, then shown; gone for good once it is dismissed. */
  const shows = (id: number) => () => {
    shown.notices.add(id);
    return () => {
      if (!notices.items.some((n) => n.id === id)) shown.notices.delete(id);
    };
  };
  $effect(() => {
    if (!update) shown.update = false;
  });

  const goes = (notice: Notice) => (card: HTMLElement) =>
    notice.sticky ? undefined : expires(card, () => notices.dismiss(notice.id), NOTICE_MS);

  /**
   * A card closed (its cross, or its action) while it had the keys hands them on, so they never fall to
   * the page: to the cross of the card that takes its place, the next newer, else the one before (the
   * update's too); into the view when it was the last. A card that is going counts for none.
   */
  function close(id: number, act = false): void {
    const at = document.activeElement;
    const cards = stack ? [...stack.children] : [];
    const holder = at instanceof HTMLElement ? cards.find((el) => el.contains(at)) : undefined;
    if (holder instanceof HTMLElement) holder.dataset.leaving = '';
    if (act) notices.act(id);
    else notices.dismiss(id);
    // An action that put the keys somewhere of its own keeps them there.
    if (!(at instanceof HTMLElement) || !holder || document.activeElement !== at) return;
    const here = cards.indexOf(holder);
    const staying = (el: Element) => !(el instanceof HTMLElement && 'leaving' in el.dataset);
    const next = cards.slice(here + 1).find(staying) ?? cards.slice(0, here).reverse().find(staying);
    // A notice's cross and the update's alike say Close; one that cannot be pressed now takes none.
    const cross = next?.querySelector<HTMLElement>(`button[aria-label="${CSS.escape(i18n.t('ui.close'))}"]`);
    cross?.focus({ preventScroll: true });
    if (cross && document.activeElement === cross) return;
    // The card still stands while it goes: its cross lets go, and the view takes the keys.
    at.blur();
    handing?.();
    handing = focusInto(layout.active.id);
  }

  /** The keys on their way into the view (focusInto's cancel): they stop looking when this goes. */
  let handing: (() => void) | undefined;
  onDestroy(() => handing?.());

  /**
   * A card goes as it came, the other way: down 8 px and out, accelerating. The card itself fades,
   * not what holds it: a fade of that would end what its frost sees.
   */
  function leave(holder: Element, { duration }: { duration: number }): TransitionConfig {
    if (duration > 0)
      holder.firstElementChild?.animate(
        [
          { opacity: 1, translate: '0 0' },
          { opacity: 0, translate: '0 8px' },
        ],
        { duration, easing: EASE_EXIT, fill: 'forwards' },
      );
    return { duration };
  }

  /** The newest card is in view: it stays there while the stack's room changes. */
  let pinned = true;
  /** Where the stack scrolled itself to: its own scroll says nothing of where the user wants it. */
  let ownTop = -1;

  function onscroll(): void {
    if (!stack || stack.scrollTop === ownTop) return;
    ownTop = -1;
    pinned = stack.scrollTop + stack.clientHeight >= stack.scrollHeight - 2;
  }

  async function keepNewest(): Promise<void> {
    await tick();
    // In the side bar it scrolls once its cards are more than its place holds, and only then: read
    // off what it shows whenever it, a card or its place changed size.
    if (place === 'side' && stack) {
      const over = stack.scrollHeight > stack.clientHeight + 1;
      if (over !== scrolls) {
        scrolls = over;
        await tick();
      }
    }
    if (!stack || !pinned) return;
    stack.scrollTop = stack.scrollHeight;
    ownTop = stack.scrollTop;
  }

  function placeAgain(): void {
    if (!floating || !here || !stack || stack.offsetHeight === 0) return;
    const { left, width } = stack.getBoundingClientRect();
    const bar = document.querySelector('[data-measure="title-bar"]')?.getBoundingClientRect().bottom ?? 0;
    const ceiling = bar + NOTICE_EDGE;
    // All of it, also what scrolls now.
    const height = stack.scrollHeight;
    const found = noticePlace({ left, width, height }, window.innerHeight, ceiling, keepClear());
    waiting = found === null && openDialog() !== null;
    const next = found ?? wholeFoot(window.innerHeight, ceiling);
    const over = height > next.max + 1;
    if (over === scrolls && next.bottom === spot?.bottom && next.max === spot.max) return;
    scrolls = over;
    spot = next;
    void keepNewest();
  }

  function onresize(): void {
    placeAgain();
    void keepNewest();
  }

  // Placed again when what it stands beside may have moved, and only then: a notice comes or goes,
  // another view or a dialog shows, something to keep clear comes or goes, it or what holds it changes
  // its size (a composer that grows, the terminal dragged), a dialog has zoomed in. No timer: the
  // window stays idle while an error waits to be closed. Only while it holds a notice.
  $effect(() => {
    if (!floating || !here || !stack || (notices.items.length === 0 && !update)) return;
    void [
      notices.items,
      update,
      layout.active,
      layout.beside,
      layout.terminalOpen,
      layout.panelShown,
      overlays.list,
    ];
    const moving = whatMoves();
    placeAgain();
    // Once a frame at most, after the sizes it reads were laid out.
    let frame = 0;
    const soon = () => {
      frame ||= requestAnimationFrame(() => {
        frame = 0;
        placeAgain();
      });
    };
    const sizes = new ResizeObserver(soon);
    for (const el of [stack, ...moving]) sizes.observe(el);
    const dialog = openDialog();
    dialog?.addEventListener('animationend', soon);
    return () => {
      sizes.disconnect();
      dialog?.removeEventListener('animationend', soon);
      cancelAnimationFrame(frame);
    };
  });

  // In the side bar their room changes with what stands above them (a project's head comes once the
  // lists are read), and a card with it: the newest stays in view.
  $effect(() => {
    void [notices.items, update];
    if (place !== 'side' || !here || !stack) return;
    const sizes = new ResizeObserver(() => void keepNewest());
    for (const el of [stack, ...stack.children]) sizes.observe(el);
    return () => sizes.disconnect();
  });

  // A new notice, and the stack that takes them over, show the newest.
  let newest = 0;
  $effect(() => {
    const id = here ? (notices.items.at(-1)?.id ?? 0) : 0;
    if (id > newest) {
      pinned = true;
      // Placed and bounded first, then scrolled.
      void tick().then(() => {
        placeAgain();
        return keepNewest();
      });
    }
    newest = id;
  });

  // The update's card, when it comes, is scrolled to as a new notice is.
  $effect(() => {
    if (!here || !update) return;
    pinned = true;
    void tick().then(() => {
      placeAgain();
      return keepNewest();
    });
  });
</script>

<svelte:window {onresize} />

<!-- Its cards are frost in a box that scrolls, against the rule that what scrolls holds no blur: it
     scrolls only once more cards came than its place holds, and then a few. A box that scrolls clips
     what is drawn past it, and a card's shadow fades out 24 px under it and a few px beside it: in
     the side bar and floating it is a box that scrolls only while it has to, so the shadows fall
     free. While it scrolls, in the side bar its box reaches the bar's edges and the empty room over
     Settings, which its margins give back (the cards stand where they stood, its scroll bar runs
     beside them); floating, room of its own around the cards would take the pointer from what it
     lies over. In the side bar, while it scrolls, a card cut at its top or foot fades out there, as
     in any scroller that has more past an end (`scrollFade`); not floating nor in the Settings window,
     where the cards' frost blurs what is under them, which a fade's mask would hide from it. -->
<div
  bind:this={stack}
  {onscroll}
  class={cn(
    'flex min-h-0 flex-col gap-1.5',
    place !== 'window' && !scrolls ? 'overflow-visible' : 'overflow-y-auto',
    place === 'floating' && 'fixed left-4 z-notice max-w-[calc(100vw-32px)] empty:hidden',
    floating && waiting && 'pointer-events-none invisible',
    place === 'side' &&
      'mt-auto -mx-inset max-h-[60%] shrink-0 scroll-pb-1.5 px-inset [&:has(>*)]:-mb-1.5 [&:has(>*)]:pb-3.5',
    place === 'window' && 'max-h-[40%] shrink-0 px-page-x [&:has(>*)]:pt-1.5 [&:has(>*)]:pb-3',
  )}
  style:left={lifted ? `${lifted.left}px` : undefined}
  style:width={floating ? `${lifted?.width ?? NOTICE_WIDTH}px` : undefined}
  style:bottom={floating ? `${spot?.bottom ?? NOTICE_FOOT}px` : undefined}
  style:max-height={floating && spot ? `${spot.max}px` : undefined}
  data-notices={place}
  {@attach (el) => (place === 'side' ? scrollFade(el) : undefined)}
>
  {#if here}
    {#each notices.items as notice (notice.id)}
      <!-- The card comes in and goes itself: a fade of what holds it would end what its frost sees
           there. What holds it moves to its new place. -->
      <div
        class={cn(place === 'window' && 'w-notice max-w-full')}
        out:leave={{ duration: outMs() }}
        animate:flip={{ delay: outMs(), duration: moveMs(), easing: ease }}
        {@attach goes(notice)}
        {@attach shows(notice.id)}
      >
        <NoticeCard
          icon={notice.kind === 'error' ? Ban : Check}
          tone={notice.kind === 'error' ? 'error' : 'fg'}
          action={notice.action
            ? { label: notice.action.label, onclick: () => close(notice.id, true) }
            : undefined}
          onclose={() => close(notice.id)}
          {ground}
          class={shown.notices.has(notice.id) ? undefined : 'animate-in fade-in-0 slide-in-from-bottom-2'}
          data-notice={notice.id}
        >
          {notice.text}
        </NoticeCard>
      </div>
    {/each}
    {#if update}
      <div
        class={cn(
          !shown.update && 'animate-in fade-in-0 slide-in-from-bottom-2',
          place === 'window' && 'w-notice max-w-full',
        )}
        data-update-card
        {@attach () => void (shown.update = true)}
      >
        <UpdateNotice {ground} />
      </div>
    {/if}
  {/if}
</div>
