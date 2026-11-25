<script lang="ts">
  // The one tooltip of the page (tip.ts): over 300 ms of rest on an element that has one, at once
  // while the last was open a moment ago, and at once when Tab or an arrow moves the focus there.
  // Focus that a closing menu or dialog hands back opens none. It goes with a press, a click, Esc
  // (which still reaches whatever it closes), a scroll, the window's focus, or the element.
  import { onMount } from 'svelte';
  import { prefersReducedMotion } from 'svelte/motion';
  import { overlay } from '$lib/overlays.svelte';
  import { fade } from 'svelte/transition';
  import Keys from './Keys.svelte';
  import { placeTip, readTip, type TipText } from './tip';

  const RADIUS = 6;
  const REST_MS = 300;
  const CALM_MS = 300;
  /** A key that moves the focus has done so by then (a frame or two later in windowed lists). */
  const STEP_MS = 150;
  const STEPS = new Set(['Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End']);

  let shown = $state.raw<{ el: HTMLElement; tip: TipText; by: 'pointer' | 'focus' } | null>(null);
  let box = $state<HTMLElement | null>(null);
  let at = $state.raw<{ x: number; y: number } | null>(null);

  // What the pointer is on, and what it pressed and has not left since. Neither is shown.
  let under: HTMLElement | null = null;
  let pressed: HTMLElement | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let closedAt = Number.NEGATIVE_INFINITY;
  let steppedAt = Number.NEGATIVE_INFINITY;

  const tipOf = (target: EventTarget | null): HTMLElement | null =>
    target instanceof Element ? target.closest<HTMLElement>('[data-tip]') : null;

  function show(el: HTMLElement, by: 'pointer' | 'focus'): void {
    clearTimeout(timer);
    const tip = el.isConnected ? readTip(el) : null;
    if (tip) shown = { el, tip, by };
  }

  function hide(): void {
    clearTimeout(timer);
    if (!shown) return;
    shown = null;
    closedAt = performance.now();
  }

  function onpointerover(event: PointerEvent): void {
    if (event.pointerType === 'touch') return;
    const el = tipOf(event.target);
    if (el === under) return;
    under = el;
    clearTimeout(timer);
    if (el !== pressed) pressed = null;
    if (shown?.by === 'pointer') hide();
    if (!el || el === pressed || el === shown?.el) return;
    if (performance.now() - closedAt < CALM_MS) show(el, 'pointer');
    else timer = setTimeout(() => show(el, 'pointer'), REST_MS);
  }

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
    if (STEPS.has(event.key)) steppedAt = performance.now();
    else if (event.key !== 'Shift') steppedAt = Number.NEGATIVE_INFINITY;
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
    // Focus scrolls what it moves to into view.
    if (shown.by === 'focus') place();
    else hide();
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
      const tip = readTip(el);
      if (!tip) hide();
      else if (shown) shown = { ...shown, tip };
    });
    words.observe(el, { attributes: true, attributeFilter: ['data-tip', 'data-tip-keys', 'data-tip-side'] });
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
    const listen = { capture: true, passive: true } as const;
    const stop = new AbortController();
    const on = { ...listen, signal: stop.signal };
    document.addEventListener('pointerover', onpointerover, on);
    document.documentElement.addEventListener('pointerleave', onpointerleave, on);
    document.addEventListener('pointerdown', onpointerdown, on);
    document.addEventListener('click', hide, on);
    document.addEventListener('dragstart', hide, on);
    document.addEventListener('keydown', onkeydown, on);
    document.addEventListener('focusin', onfocusin, on);
    document.addEventListener('focusout', onfocusout, on);
    document.addEventListener('scroll', onscroll, on);
    window.addEventListener('blur', hide, on);
    window.addEventListener('resize', hide, on);
    return () => {
      stop.abort();
      clearTimeout(timer);
    };
  });
</script>

{#if shown}
  <div
    bind:this={box}
    out:fade={{ duration: prefersReducedMotion.current ? 0 : 80 }}
    role="tooltip"
    class="pointer-events-none fixed z-tip inline-flex w-max max-w-80 items-center gap-2 rounded-sm border border-line-strong surface-card px-2 py-1 text-caption leading-4 break-words text-fg animate-in fade-in-0"
    class:invisible={!at}
    style:left="{at?.x ?? 0}px"
    style:top="{at?.y ?? 0}px"
    data-overlay="tooltip"
    {@attach overlay('tooltip', RADIUS)}
  >
    <span class="min-w-0">{shown.tip.text}</span>
    {#if shown.tip.keys.length > 0}<Keys keys={shown.tip.keys} />{/if}
  </div>
{/if}
