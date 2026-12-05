<script lang="ts">
  // The one tooltip of the page (tip.ts): over 300 ms of rest on an element that has one, at once
  // while the last was open a moment ago, and at once when Tab or an arrow moves the focus there.
  // Focus that a closing menu or dialog hands back opens none. Open, it stays while the pointer only
  // passes over what lies between it and the next element, then gives way to that element's tooltip
  // in its place, never going and coming back. It goes with a press, a click, Esc (which still
  // reaches whatever it closes), a scroll, the window's focus, the pointer resting elsewhere, or the
  // element. One that an element flashes (`flashTip`: "Copied") opens at once, stays wherever the
  // pointer goes, and goes by itself after its time. A tooltip that only says what its element shows
  // whole adds nothing and opens none; one whose element is cut opens to say it whole.
  import { onMount } from 'svelte';
  import { on } from 'svelte/events';
  import { overlay } from '$lib/overlays.svelte';
  import Keys from './Keys.svelte';
  import { FLASH, placeTip, readTip, repeats, type Flash, type TipText } from './tip';

  const RADIUS = 8;
  const REST_MS = 300;
  const CALM_MS = 300;
  /** What the pointer is on for less than this, on its way, changes no tooltip that is open. */
  const PASS_MS = 120;
  /** How long it takes to go (styles/theme.css). */
  const LEAVE_MS = 80;
  /** A key that moves the focus has done so by then (a frame or two later in windowed lists). */
  const STEP_MS = 150;
  const STEPS = new Set(['Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End']);

  let shown = $state.raw<{ el: HTMLElement; tip: TipText; by: 'pointer' | 'focus' | 'flash' } | null>(null);
  /** What is still on its way out. */
  let leaving = $state.raw<TipText | null>(null);
  /** It took the place of one on screen: it does not fade in again. */
  let still = $state(false);
  let tip = $derived(shown?.tip ?? leaving);
  let box = $state<HTMLElement | null>(null);
  let at = $state.raw<{ x: number; y: number } | null>(null);

  // What the pointer is on, and what it pressed and has not left since. Neither is shown.
  let under: HTMLElement | null = null;
  let pressed: HTMLElement | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let left: ReturnType<typeof setTimeout> | undefined;
  let flashed: ReturnType<typeof setTimeout> | undefined;
  let closedAt = Number.NEGATIVE_INFINITY;
  let steppedAt = Number.NEGATIVE_INFINITY;

  const tipOf = (target: EventTarget | null): HTMLElement | null =>
    target instanceof Element ? target.closest<HTMLElement>('[data-tip]') : null;

  /** What the element's tooltip says, while it says more than the element shows. */
  const textOf = (el: HTMLElement): TipText | null => {
    const text = readTip(el);
    return text && !repeats(el, text) ? text : null;
  };

  function show(el: HTMLElement, by: 'pointer' | 'focus'): void {
    clearTimeout(timer);
    const text = el.isConnected ? textOf(el) : null;
    if (!text) return;
    clearTimeout(left);
    still = shown !== null || leaving !== null;
    leaving = null;
    shown = { el, tip: text, by };
  }

  /** The pointer rests where it went: that element's tooltip takes the open one's place, or it goes. */
  function rest(): void {
    const el = under;
    const text = el && el !== pressed && el.isConnected ? textOf(el) : null;
    if (el && text) show(el, 'pointer');
    else hide();
  }

  function hide(): void {
    clearTimeout(timer);
    clearTimeout(flashed);
    if (!shown) return;
    leaving = shown.tip;
    shown = null;
    closedAt = performance.now();
    left = setTimeout(() => (leaving = null), LEAVE_MS);
  }

  function onflash(event: Event): void {
    const el = event.target;
    if (!(event instanceof CustomEvent) || !(el instanceof HTMLElement) || !el.isConnected) return;
    const { text, side, ms } = event.detail as Flash;
    clearTimeout(timer);
    clearTimeout(left);
    clearTimeout(flashed);
    still = shown !== null || leaving !== null;
    leaving = null;
    shown = { el, tip: { text, note: '', keys: [], side, lines: false }, by: 'flash' };
    flashed = setTimeout(hide, ms);
  }

  function onpointerover(event: PointerEvent): void {
    if (event.pointerType === 'touch') return;
    const el = tipOf(event.target);
    if (el === under) return;
    under = el;
    clearTimeout(timer);
    if (el !== pressed) pressed = null;
    if (shown?.by === 'pointer') {
      // Back on its element it stays; elsewhere it stays until the pointer rests.
      if (el !== shown.el) timer = setTimeout(rest, PASS_MS);
      return;
    }
    if (!el || el === pressed || el === shown?.el) return;
    if (performance.now() - closedAt < CALM_MS) show(el, 'pointer');
    else timer = setTimeout(() => show(el, 'pointer'), REST_MS);
  }

  /** The pointer left the window. */
  function onpointerleave(): void {
    under = null;
    pressed = null;
    if (shown?.by === 'pointer') hide();
    else clearTimeout(timer);
  }

  function onpointerdown(): void {
    pressed = under;
    hide();
  }

  function onkeydown(event: KeyboardEvent): void {
    steppedAt = STEPS.has(event.key) ? performance.now() : Number.NEGATIVE_INFINITY;
    if (event.key === 'Escape') hide();
  }

  function onfocusin(event: FocusEvent): void {
    if (performance.now() - steppedAt > STEP_MS) return;
    if (event.target instanceof HTMLElement && event.target.matches('[data-tip]'))
      show(event.target, 'focus');
  }

  function onfocusout(event: FocusEvent): void {
    if (shown?.by === 'focus' && event.target === shown.el) hide();
  }

  function onscroll(event: Event): void {
    if (!shown || !(event.target instanceof Node) || !event.target.contains(shown.el)) return;
    // Focus scrolls what it moves to into view; a flashed one stays with its element.
    if (shown.by === 'pointer') hide();
    else place();
  }

  function place(): void {
    if (!shown || !box) return;
    const anchor = shown.el.getBoundingClientRect();
    const view = { width: window.innerWidth, height: window.innerHeight };
    at = placeTip(anchor, { width: box.offsetWidth, height: box.offsetHeight }, view, shown.tip.side);
  }

  // Before the next paint, with the size of the text it has now.
  $effect(() => {
    if (shown && box) place();
  });

  // It follows its element: new words, or gone from the page.
  $effect(() => {
    const el = shown?.el;
    if (!el) return;
    const words = new MutationObserver(() => {
      // A flashed one says what was done, not what the element's tooltip says.
      if (shown?.by === 'flash') return;
      const text = textOf(el);
      if (!text) hide();
      else if (shown) shown = { ...shown, tip: text };
    });
    words.observe(el, {
      attributes: true,
      attributeFilter: ['data-tip', 'data-tip-note', 'data-tip-keys', 'data-tip-side', 'data-tip-lines'],
    });
    const sight = new IntersectionObserver((entries) => {
      if (entries.at(-1)?.isIntersecting === false) hide();
    });
    sight.observe(el);
    return () => {
      words.disconnect();
      sight.disconnect();
    };
  });

  onMount(() => {
    const stop = new AbortController();
    const { signal } = stop;
    // Before anything that stops an event on its way.
    const first = { capture: true, passive: true, signal };
    document.addEventListener('pointerover', onpointerover, first);
    document.addEventListener('pointerdown', onpointerdown, first);
    document.addEventListener('click', hide, first);
    document.addEventListener('dragstart', hide, first);
    document.addEventListener('keydown', onkeydown, first);
    document.addEventListener('scroll', onscroll, first);
    document.addEventListener(FLASH, onflash, { signal });
    // The focus moves also while the page is drawn: an element that has it is taken out, or one that
    // is put in takes it. Svelte's own listeners hear that outside of what is being drawn.
    const focus = [
      on(document, 'focusin', onfocusin, { capture: true, passive: true }),
      on(document, 'focusout', onfocusout, { capture: true, passive: true }),
    ];
    // These of the page and the window themselves, not of what is in them.
    document.documentElement.addEventListener('pointerleave', onpointerleave, { signal });
    window.addEventListener('blur', hide, { signal });
    window.addEventListener('resize', hide, { signal });
    return () => {
      stop.abort();
      for (const off of focus) off();
      clearTimeout(timer);
      clearTimeout(left);
      clearTimeout(flashed);
    };
  });
</script>

{#if tip}
  <div
    bind:this={box}
    role="tooltip"
    class={[
      'pointer-events-none fixed z-tip inline-flex w-max max-w-80 items-center gap-2 rounded-md border border-line-strong surface-card fill-mode-forwards py-1 pl-2 text-caption leading-4 break-words text-fg shadow-tip frost',
      // Its last cap in its corner, as far from its end as from its top and foot.
      tip.keys.length > 0 ? 'pr-1' : 'pr-2',
      shown ? !still && 'animate-in fade-in-0' : 'animate-out fade-out-0',
      !at && 'invisible',
    ]}
    style:left="{at?.x ?? 0}px"
    style:top="{at?.y ?? 0}px"
    data-state={shown ? 'open' : 'closed'}
    data-overlay="tooltip"
    {@attach overlay('tooltip', RADIUS)}
  >
    <span class={['min-w-0', tip.lines && 'whitespace-pre-line']}>{tip.text}</span>
    {#if tip.note}<span class="shrink-0 text-faint">{tip.note}</span>{/if}
    <!-- Its caps are as high as its line: it keeps a line's height. -->
    {#if tip.keys.length > 0}<Keys keys={tip.keys} size="xs" />{/if}
  </div>
{/if}
