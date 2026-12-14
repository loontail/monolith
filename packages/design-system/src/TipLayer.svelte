<script lang="ts">
  // The one tooltip of the page (tip.ts): once the pointer rests on an element that has one, moving
  // no more than a few pixels, for half a second, on a row of a list (which the pointer crosses on
  // its way and rests on to click) for three quarters of one; at once when the pointer moves on from
  // a tooltip it was reading to the next element within a moment, and when Tab moves the focus there
  // (an arrow inside a list opens only the reason a control there is off: holding one goes down a
  // list without a tooltip at every row). A press or a click puts it away and starts no such run, so a
  // click is never followed by tooltips chasing the pointer. Focus that a closing menu or dialog
  // hands back opens none. Open, it stays while the pointer only passes over what lies between it
  // and the next element, then gives way to that element's tooltip in its place, never going and
  // coming back. It goes with a press, a click, Esc (which still reaches whatever it closes), a
  // scroll, the window's focus, the pointer resting elsewhere, or the element. One that an element
  // flashes (`flashTip`: "Copied", the reason a control that is off was clicked) opens at once, stays
  // wherever the pointer goes, and goes by itself after its time; the press on a control that is off
  // leaves its tooltip free to come again. A tooltip that only says what its element shows whole
  // adds nothing and opens none; one whose element is cut opens to say it whole. It is an overlay
  // only while it is open: one fading out is nothing the browser's page makes room for.
  import { onMount } from 'svelte';
  import { on } from 'svelte/events';
  import { outMs } from './base/motion';
  import { overlay } from './base/overlays.svelte';
  import Keys from './Keys.svelte';
  import { FLASH, placeTip, readTip, repeats, type Flash, type TipText } from './tip';

  const RADIUS = 8;
  /** How long the pointer rests on an element before its tooltip opens. */
  const REST_MS = 500;
  /** The same on a row of a list, and on what is written in one. */
  const ROW_REST_MS = 750;
  /** A tooltip gave way to the pointer moving on: the next one opens at once for this long. */
  const CALM_MS = 300;
  /** What the pointer is on for less than this, on its way, changes no tooltip that is open. */
  const PASS_MS = 120;
  /** The pointer rests while it moves no farther than this, px. */
  const STILL_PX = 3;
  /** A key that moves the focus has done so by then (a frame or two later in windowed lists). */
  const STEP_MS = 150;
  /** The keys that move the focus inside a list. */
  const ARROWS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End']);
  /** A row of a list; a control of its own in one waits as every control does. */
  const ROW =
    '.row-press, .row-hover, [role="tab"], [role="treeitem"], [role="row"], [role="option"], [role^="menuitem"]';
  const CONTROL =
    'button, a[href], input, select, textarea, [role="button"], [role="link"], [role="checkbox"], [role="switch"]';

  let shown = $state.raw<{ el: HTMLElement; tip: TipText; by: 'pointer' | 'focus' | 'flash' } | null>(null);
  /** What is still on its way out. */
  let leaving = $state.raw<TipText | null>(null);
  /** It took the place of one on screen: it does not fade in again. */
  let still = $state(false);
  let tip = $derived(shown?.tip ?? leaving);
  let open = $derived(shown !== null);
  let box = $state<HTMLElement | null>(null);
  let at = $state.raw<{ x: number; y: number } | null>(null);

  // What the pointer is on, and what it pressed and has not left since. Neither is shown.
  let under: HTMLElement | null = null;
  let pressed: HTMLElement | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** Where the pointer was when the wait for a tooltip began; moving farther begins it again. */
  let waitAt: { x: number; y: number } | null = null;
  let left: ReturnType<typeof setTimeout> | undefined;
  let flashed: ReturnType<typeof setTimeout> | undefined;
  let closedAt = Number.NEGATIVE_INFINITY;
  let tabbedAt = Number.NEGATIVE_INFINITY;
  let arrowedAt = Number.NEGATIVE_INFINITY;

  const tipOf = (target: EventTarget | null): HTMLElement | null =>
    target instanceof Element ? target.closest<HTMLElement>('[data-tip]') : null;

  /** How long the pointer rests on `el` before its tooltip opens. */
  function restOf(el: HTMLElement): number {
    const row = el.closest(ROW);
    return row && (row === el || !el.matches(CONTROL)) ? ROW_REST_MS : REST_MS;
  }

  /** What the element's tooltip says, while it says more than the element shows. */
  const textOf = (el: HTMLElement): TipText | null => {
    const text = readTip(el);
    return text && !repeats(el, text) ? text : null;
  };

  function stop(): void {
    clearTimeout(timer);
    waitAt = null;
  }

  /** The tooltip of `el` once the pointer has rested there, from `from`. */
  function wait(el: HTMLElement, from: { x: number; y: number }): void {
    stop();
    waitAt = from;
    timer = setTimeout(() => show(el, 'pointer'), restOf(el));
  }

  function show(el: HTMLElement, by: 'pointer' | 'focus'): void {
    stop();
    const text = el.isConnected ? textOf(el) : null;
    if (!text) return;
    clearTimeout(left);
    clearTimeout(flashed);
    still = shown !== null || leaving !== null;
    leaving = null;
    shown = { el, tip: text, by };
  }

  /** The pointer rests where it went: that element's tooltip takes the open one's place, or it goes. */
  function rest(): void {
    const el = under;
    const text = el && el !== pressed && el.isConnected ? textOf(el) : null;
    if (el && text) show(el, 'pointer');
    else hide(true);
  }

  /**
   * It goes. `moved`: the pointer moved on from it, and the next element's opens at once for a
   * moment; whatever else ends it (a press, a click, a key, a scroll) leaves the next one to wait.
   */
  function hide(moved = false): void {
    stop();
    clearTimeout(flashed);
    closedAt = moved && shown?.by === 'pointer' ? performance.now() : Number.NEGATIVE_INFINITY;
    if (!shown) return;
    leaving = shown.tip;
    shown = null;
    left = setTimeout(() => (leaving = null), outMs());
  }

  function onflash(event: Event): void {
    const el = event.target;
    if (!(event instanceof CustomEvent) || !(el instanceof HTMLElement) || !el.isConnected) return;
    const { text, side, ms } = event.detail as Flash;
    stop();
    clearTimeout(left);
    clearTimeout(flashed);
    still = shown !== null || leaving !== null;
    leaving = null;
    shown = { el, tip: { text, note: '', keys: [], side, lines: false }, by: 'flash' };
    flashed = setTimeout(() => hide(), ms);
  }

  function onpointerover(event: PointerEvent): void {
    if (event.pointerType === 'touch') return;
    const el = tipOf(event.target);
    if (el === under) return;
    under = el;
    stop();
    if (el !== pressed) pressed = null;
    if (shown?.by === 'pointer') {
      // Back on its element it stays; elsewhere it stays until the pointer rests.
      if (el !== shown.el) timer = setTimeout(rest, PASS_MS);
      return;
    }
    if (!el || el === pressed || el === shown?.el) return;
    if (performance.now() - closedAt < CALM_MS) show(el, 'pointer');
    else wait(el, { x: event.clientX, y: event.clientY });
  }

  /** The pointer moves on the element it waits on: it has not rested yet. */
  function onpointermove(event: PointerEvent): void {
    if (!waitAt || !under || event.pointerType === 'touch') return;
    if (Math.hypot(event.clientX - waitAt.x, event.clientY - waitAt.y) <= STILL_PX) return;
    wait(under, { x: event.clientX, y: event.clientY });
  }

  /** The pointer left the window. */
  function onpointerleave(): void {
    under = null;
    pressed = null;
    if (shown?.by === 'pointer') hide();
    else stop();
  }

  function onpointerdown(): void {
    // A control that is off says its reason on the click (`flashTip`) and may say it again.
    pressed = under?.hasAttribute('data-why') ? null : under;
    hide();
  }

  function onkeydown(event: KeyboardEvent): void {
    const now = performance.now();
    tabbedAt = event.key === 'Tab' ? now : Number.NEGATIVE_INFINITY;
    arrowedAt = ARROWS.has(event.key) ? now : Number.NEGATIVE_INFINITY;
    if (event.key === 'Escape') hide();
  }

  function onfocusin(event: FocusEvent): void {
    const el = event.target;
    if (!(el instanceof HTMLElement) || !el.matches('[data-tip]')) return;
    const now = performance.now();
    if (now - tabbedAt <= STEP_MS || (now - arrowedAt <= STEP_MS && el.hasAttribute('data-why')))
      show(el, 'focus');
  }

  function onfocusout(event: FocusEvent): void {
    if (shown?.by === 'focus' && event.target === shown.el) hide();
  }

  function onscroll(event: Event): void {
    if (!(event.target instanceof Node)) return;
    if (waitAt && under && event.target.contains(under)) stop();
    if (!shown || !event.target.contains(shown.el)) return;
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
    const listening = new AbortController();
    const { signal } = listening;
    // Before anything that stops an event on its way.
    const first = { capture: true, passive: true, signal };
    const away = () => hide();
    document.addEventListener('pointerover', onpointerover, first);
    document.addEventListener('pointermove', onpointermove, first);
    document.addEventListener('pointerdown', onpointerdown, first);
    document.addEventListener('click', away, first);
    document.addEventListener('dragstart', away, first);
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
    window.addEventListener('blur', away, { signal });
    window.addEventListener('resize', away, { signal });
    return () => {
      listening.abort();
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
      'pointer-events-none fixed z-tip flex w-max max-w-tip items-start gap-2 rounded-md border border-line-strong surface-card fill-mode-forwards py-1 pl-2 text-caption leading-mark break-words text-fg shadow-tip frost',
      // Its last cap in its corner, as far from its end as from its top and foot.
      tip.keys.length > 0 ? 'pr-1' : 'pr-2',
      shown ? !still && 'animate-in fade-in-0' : 'animate-out fade-out-0',
      !at && 'invisible',
    ]}
    style:left="{at?.x ?? 0}px"
    style:top="{at?.y ?? 0}px"
    data-state={shown ? 'open' : 'closed'}
    data-overlay="tooltip"
    {@attach open ? overlay('tooltip', RADIUS) : undefined}
  >
    <!-- The words take what the keys leave and wrap there, never a letter to a line: the note beside
         the text while both fit on one line, else on lines of its own under it. -->
    <span class="flex min-w-0 flex-wrap gap-x-2" data-tip-words>
      <span class={['min-w-0', tip.lines && 'whitespace-pre-line']}>{tip.text}</span>
      {#if tip.note}<span class="min-w-0 text-muted">{tip.note}</span>{/if}
    </span>
    <!-- Its caps are as high as its line: they keep a line's height, by the words' first. -->
    {#if tip.keys.length > 0}<Keys keys={tip.keys} size="xs" />{/if}
  </div>
{/if}
