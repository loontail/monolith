<script lang="ts">
  // Media over the dimmed app or one area of it (`scope`): one picture at a time, fitted to the room
  // it has. The wheel zooms around the pointer, as do the buttons and the keys (+ and -, 0 fits, 1 is
  // its own size); a double click goes between the fit and its own size, a drag moves a zoomed one.
  // The strip under it lists all of them in order: a click there, the arrows and the keys go through
  // them ("3 / 12"). Esc, the close mark and a click beside the picture close it, wherever in the
  // viewer that is (as one outside a menu closes it). What can be done
  // with the one shown, and the small pictures of the strip, are the caller's; a small picture is
  // drawn while its cell is in view or near the one shown. The viewer is the `media` container: the
  // caller's actions can fold in a narrow one. Another picture leaves the one drawn where it was for
  // a moment (`GRACE_MS`), and a spinner past it, until the next is drawn; a spinner while none was.
  import { Dialog } from 'bits-ui';
  import { untrack } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import { SvelteSet } from 'svelte/reactivity';
  import { i18n } from '$lib/i18n/index.svelte';
  import { overlay, overlays } from './base/overlays.svelte';
  import { cn } from './base/utils';
  import { setModal } from './around';
  import CutText from './CutText.svelte';
  import { giveBack, openers } from './focus';
  import { Overdue } from './hold.svelte';
  import IconButton from './IconButton.svelte';
  import { ChevronLeft, ChevronRight, ImageOff, Maximize2, Minus, Plus, X } from './icons';
  import Pressable from './Pressable.svelte';
  import Spinner from './Spinner.svelte';
  import type { MediaViewerProps } from './types';
  import {
    clampPan,
    clampScale,
    fitScale,
    panAround,
    placeOf,
    type Point,
    type Size,
    wheelFactor,
    ZOOM,
  } from './zoom';

  let {
    open,
    label,
    items,
    at,
    src,
    failed,
    scope = 'window',
    onchange,
    onclose,
    thumb,
    actions,
  }: MediaViewerProps = $props();

  const t = i18n.t;
  /** Over one area of the app (an island), not the window. */
  let area = $derived(scope === 'area');
  /** Px a press may move and still be a click. */
  const CLICK_SLOP = 4;
  setModal();

  let content = $state<HTMLElement | null>(null);
  let strip = $state<HTMLElement | null>(null);
  let back: HTMLElement[] = [];

  let item = $derived(items[at] ?? null);
  let several = $derived(items.length > 1);

  // ---- The picture ----

  /** The address the browser could not show. */
  let broken = $state<string | null>(null);
  let why = $derived(failed ?? (src !== null && src === broken ? t('ui.media.failed') : undefined));
  let natural = $state<Size | null>(null);
  let box = $state<Size>({ w: 0, h: 0 });
  let fit = $state(true);
  let zoom = $state(1);
  let pan = $state<Point>({ x: 0, y: 0 });

  /** One picture as it is drawn: its address and its box in the stage. */
  interface Drawn {
    readonly src: string;
    readonly left: number;
    readonly top: number;
    readonly width: number;
    readonly height: number;
    readonly pixelated: boolean;
  }
  /** What is drawn now (bookkeeping for the next picture's wait, never rendered by itself). */
  let drawn: Drawn | null = null;
  /** The picture drawn before, where it was, while the next one is not drawn yet. */
  let previous = $state.raw<Drawn | null>(null);
  /** The next one is not drawn past the moment: the one before gave way to the spinner. */
  const overdue = new Overdue(() => previous !== null);

  /** One picture at one address: each comes fitted, and loads anew. */
  let shown = $derived(`${item?.key ?? ''}|${src ?? ''}`);
  $effect.pre(() => {
    void shown;
    untrack(() => {
      if (drawn) previous = drawn;
      drawn = null;
    });
    natural = null;
    fit = true;
    pan = { x: 0, y: 0 };
  });

  let fitted = $derived(natural ? fitScale(natural, box) : 1);
  let scale = $derived(fit ? fitted : zoom);
  let place = $derived(natural ? placeOf(natural, box, scale, fit ? { x: 0, y: 0 } : pan) : { x: 0, y: 0 });
  /** It is larger than its room: a drag moves it. */
  let movable = $derived(
    !fit && natural !== null && (natural.w * scale > box.w + 0.5 || natural.h * scale > box.h + 0.5),
  );

  function loaded(e: Event): void {
    const img = e.currentTarget as HTMLImageElement;
    // An SVG without a size of its own reports none: give it one.
    natural = { w: img.naturalWidth || 512, h: img.naturalHeight || 512 };
    previous = null;
  }

  $effect(() => {
    if (!open) {
      drawn = previous = null;
      return;
    }
    // One that cannot be shown leaves nothing of the one before.
    if (why) previous = null;
    else if (natural && src)
      drawn = {
        src,
        left: place.x,
        top: place.y,
        width: natural.w * scale,
        height: natural.h * scale,
        pixelated: scale >= 3,
      };
  });

  /** To `next`, around `around` (a point of the stage; its centre without one). */
  function zoomTo(next: number, around?: Point): void {
    if (!natural) return;
    const to = clampScale(next);
    const from = scale;
    const point = around ?? { x: box.w / 2, y: box.h / 2 };
    pan = panAround(natural, box, from, to, fit ? { x: 0, y: 0 } : pan, point);
    zoom = to;
    fit = false;
  }

  function fitView(): void {
    fit = true;
    pan = { x: 0, y: 0 };
  }

  /** A double click on a fitted one: its own size; one that is that small already doubles. */
  function enlarge(around: Point): void {
    zoomTo(fitted < 1 ? 1 : 2, around);
  }

  // The room changed (the window, the panel beside the chat): a zoomed picture stays over it.
  $effect(() => {
    if (!natural || fit) return;
    const now = clampPan(natural, box, zoom, pan);
    if (now.x !== pan.x || now.y !== pan.y) pan = now;
  });

  const pointIn = (e: MouseEvent, el: HTMLElement): Point => {
    const rect = el.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };

  /** The wheel zooms, never scrolls what is under the viewer (not passive, so it can say so). */
  const wheel: Attachment<HTMLElement> = (el) => {
    const on = (e: WheelEvent) => {
      if (!natural || why) return;
      e.preventDefault();
      zoomTo(scale * wheelFactor(e.deltaY, e.deltaMode), pointIn(e, el));
    };
    el.addEventListener('wheel', on, { passive: false });
    return () => el.removeEventListener('wheel', on);
  };

  let stage = $state<HTMLElement | null>(null);

  /**
   * The press in the viewer: where it began, whether it moved (then it was no click), and whether it
   * moves the picture (one on the picture or the stage beside it, while the picture is larger than
   * its room; never one on a control, whose click must reach it).
   */
  let press = $state<{
    x: number;
    y: number;
    pan: Point;
    moved: boolean;
    down: boolean;
    pans: boolean;
  } | null>(null);

  function pointerdown(e: PointerEvent): void {
    if (e.button !== 0) return;
    const on = e.target instanceof Element ? e.target : null;
    const pans = movable && stage !== null && (on === stage || on?.closest('[data-media-image]') != null);
    press = { x: e.clientX, y: e.clientY, pan, moved: false, down: true, pans };
    if (pans) stage?.setPointerCapture(e.pointerId);
  }

  function pointermove(e: PointerEvent): void {
    const p = press;
    if (!p?.down) return;
    if (e.buttons === 0) {
      p.down = false;
      return;
    }
    const dx = e.clientX - p.x;
    const dy = e.clientY - p.y;
    if (!p.moved && Math.hypot(dx, dy) > CLICK_SLOP) p.moved = true;
    if (p.pans && natural && p.moved)
      pan = clampPan(natural, box, scale, { x: p.pan.x + dx, y: p.pan.y + dy });
  }

  function pointerup(): void {
    if (press) press.down = false;
  }

  /**
   * A click beside the picture closes it: on the dimmed ground around the picture, its bar and its
   * strip (`data-media-beside`). One on the picture or on a control and its frame, one that ended a
   * drag, and a double click do not.
   */
  function viewerclick(e: MouseEvent): void {
    const moved = press?.moved ?? false;
    press = null;
    if (moved || e.detail > 1) return;
    if (e.target instanceof HTMLElement && e.target.hasAttribute('data-media-beside')) onclose();
  }

  function dblclick(e: MouseEvent & { currentTarget: HTMLElement }): void {
    if (!natural || why) return;
    if (fit) enlarge(pointIn(e, e.currentTarget));
    else fitView();
  }

  // ---- Going through them ----

  function go(to: number): void {
    const n = items.length;
    if (n < 2) return;
    onchange(((to % n) + n) % n);
  }

  function keys(event: KeyboardEvent): void {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const act: Record<string, () => void> = {
      ArrowLeft: () => go(at - 1),
      ArrowRight: () => go(at + 1),
      Home: () => go(0),
      End: () => go(items.length - 1),
      '+': () => zoomTo(scale * ZOOM.step),
      '=': () => zoomTo(scale * ZOOM.step),
      '-': () => zoomTo(scale / ZOOM.step),
      '0': fitView,
      '1': () => zoomTo(1),
    };
    const run = act[event.key];
    if (!run) return;
    event.preventDefault();
    run();
  }

  // ---- The strip ----

  /** Cells this far from the one shown draw their small picture without being in view. */
  const NEAR = 12;
  /** The keys of the cells in view (and a little beyond), where it can be seen. */
  const inView = new SvelteSet<string>();
  let sight: IntersectionObserver | null = null;

  const watchStrip: Attachment<HTMLElement> = (el) => {
    if (typeof IntersectionObserver !== 'function') return;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const key = (entry.target as HTMLElement).dataset.mediaCell;
          if (!key) continue;
          if (entry.isIntersecting) inView.add(key);
          else inView.delete(key);
        }
      },
      { root: el, rootMargin: '0px 240px' },
    );
    sight = observer;
    for (const cell of el.querySelectorAll('[data-media-cell]')) observer.observe(cell);
    return () => {
      observer.disconnect();
      sight = null;
      inView.clear();
    };
  };

  const watchCell: Attachment<HTMLElement> = (el) => {
    sight?.observe(el);
    return () => sight?.unobserve(el);
  };

  // The one shown stays in view in the strip.
  $effect(() => {
    const key = item?.key;
    const row = strip;
    if (!key || !row) return;
    const cell = row.querySelector<HTMLElement>(`[data-media-key="${CSS.escape(key)}"]`);
    cell?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  });

  // Menus and popovers close when it opens: it stands beside the one it was opened from.
  $effect.pre(() => {
    if (open) overlays.closeFloating();
  });

  function outside(e: PointerEvent): void {
    e.preventDefault();
    // A notice over it is no click outside it.
    if (e.target instanceof Element && e.target.closest('[data-overlay="notice"]')) return;
    onclose();
  }

  let percent = $derived(`${Math.round(scale * 100)}%`);
</script>

<!-- The picture drawn before while the next is not drawn, for a moment; else a spinner. -->
{#snippet waiting()}
  {#if previous && !overdue.late}
    <img
      src={previous.src}
      alt=""
      aria-hidden="true"
      draggable="false"
      class="preview-checker pointer-events-none absolute block max-w-none rounded-sm"
      style:left="{previous.left}px"
      style:top="{previous.top}px"
      style:width="{previous.width}px"
      style:height="{previous.height}px"
      style:image-rendering={previous.pixelated ? 'pixelated' : 'auto'}
      data-media-previous
    />
  {:else}
    <span class="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 rounded-md surface-card p-4">
      <Spinner size={22} />
    </span>
  {/if}
{/snippet}

<Dialog.Root bind:open={() => open, () => undefined}>
  <Dialog.Portal disabled={scope === 'area'}>
    <Dialog.Overlay
      class={cn(
        'inset-0 z-dialog bg-scrim-picture data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0',
        scope === 'area' ? 'absolute' : 'fixed',
      )}
      data-overlay="dialog"
      data-own-esc
      {@attach overlay('dialog', 0)}
    >
      <Dialog.Content
        bind:ref={content}
        preventScroll={false}
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          back = openers();
          content?.focus({ preventScroll: true });
        }}
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          giveBack(content, back);
        }}
        onEscapeKeydown={(e) => {
          e.preventDefault();
          onclose();
        }}
        onInteractOutside={outside}
      >
        {#snippet child({ props })}
          <div
            {...props}
            role="dialog"
            aria-label={label}
            class={cn(
              '@container/media inset-0 z-dialog grid grid-rows-[auto_minmax(0,1fr)_auto] outline-none',
              scope === 'area' ? 'absolute' : 'fixed',
            )}
            onkeydown={keys}
            onpointerdown={pointerdown}
            onpointermove={pointermove}
            onpointerup={pointerup}
            onpointercancel={() => (press = null)}
            onclick={viewerclick}
            tabindex="-1"
            data-media-viewer={scope}
            data-media-beside
          >
            <Dialog.Title class="sr-only">{label}</Dialog.Title>
            <!-- What floats over the picture is the floating plate of tools: 34 high, 10 round, its
                 30 px buttons (and the strip's pictures) 2 px in and 8 round. Over an island the
                 plates stand 4 px from its edges, in its corners round with its 14 (10 + 4); over
                 the window, 12. -->
            <div class={cn('flex min-w-0 items-center gap-3', area ? 'p-1' : 'p-3')} data-media-beside>
              <div class="flex min-w-0 flex-1" data-media-beside>
                <p
                  class="flex h-plate min-w-0 items-center gap-2.5 rounded-pop border border-line-strong surface-card px-card-in shadow-float frost-plate"
                >
                  <CutText text={item?.label ?? ''} tip data-media-label />
                  {#if several}
                    <span class="shrink-0 text-label text-muted tabular-nums" data-media-counter>
                      {t('ui.media.counter', { at: at + 1, count: items.length })}
                    </span>
                  {/if}
                </p>
              </div>
              <div
                class="flex shrink-0 items-center gap-0.5 rounded-pop border border-line-strong surface-card p-0.5 shadow-float frost-plate"
                role="toolbar"
                aria-label={t('ui.media.zoom')}
              >
                <IconButton
                  size="md"
                  icon={Minus}
                  label={t('ui.media.zoomOut')}
                  keys={['-']}
                  disabled={!natural || scale <= ZOOM.min}
                  onclick={() => zoomTo(scale / ZOOM.step)}
                />
                <Pressable
                  class="h-control min-w-12 rounded-md px-1.5 text-label text-muted tabular-nums over:bg-hover over:text-fg"
                  aria-label={t('ui.media.actualFrom', { percent })}
                  disabled={!natural}
                  onclick={() => zoomTo(1)}
                  data-media-zoom
                >
                  {percent}
                </Pressable>
                <IconButton
                  size="md"
                  icon={Plus}
                  label={t('ui.media.zoomIn')}
                  keys={['+']}
                  disabled={!natural || scale >= ZOOM.max}
                  onclick={() => zoomTo(scale * ZOOM.step)}
                />
                <IconButton
                  size="md"
                  icon={Maximize2}
                  label={t('ui.media.fit')}
                  keys={['0']}
                  active={fit}
                  disabled={!natural}
                  onclick={fitView}
                />
              </div>
              <div
                class="flex shrink-0 items-center gap-0.5 rounded-pop border border-line-strong surface-card p-0.5 shadow-float frost-plate"
                data-media-actions
              >
                {@render actions?.()}
                <IconButton
                  size="md"
                  label={t('ui.close')}
                  keys={['Esc']}
                  icon={X}
                  onclick={onclose}
                  data-safe
                />
              </div>
            </div>
            <!-- A double click zooms; Esc closes it for the keyboard. -->
            <!-- svelte-ignore a11y_no_static_element_interactions -->
            <div
              bind:this={stage}
              class={cn(
                'relative min-h-0 overflow-hidden select-none',
                movable && (press?.down && press.moved && press.pans ? 'cursor-grabbing' : 'cursor-grab'),
              )}
              bind:clientWidth={box.w}
              bind:clientHeight={box.h}
              {@attach wheel}
              ondblclick={dblclick}
              data-media-stage
              data-media-beside
            >
              {#if why}
                <span
                  class="absolute top-1/2 left-1/2 flex -translate-x-1/2 -translate-y-1/2 items-center gap-icon rounded-pop border border-line-strong surface-card px-pop py-box text-muted shadow-float frost-plate"
                  role="alert"
                >
                  <ImageOff size={16} class="shrink-0" />{why}
                </span>
              {:else if src}
                {#key shown}
                  <img
                    {src}
                    alt={item?.label ?? ''}
                    draggable="false"
                    class={cn(
                      'preview-checker absolute block max-w-none rounded-sm',
                      !natural && 'invisible',
                    )}
                    style:left="{place.x}px"
                    style:top="{place.y}px"
                    style:width={natural ? `${natural.w * scale}px` : undefined}
                    style:height={natural ? `${natural.h * scale}px` : undefined}
                    style:image-rendering={scale >= 3 ? 'pixelated' : 'auto'}
                    onload={loaded}
                    onerror={() => (broken = src)}
                    data-media-image
                  />
                {/key}
                {#if !natural}{@render waiting()}{/if}
              {:else}
                {@render waiting()}
              {/if}
              {#if several}
                <span
                  class={cn(
                    'absolute top-1/2 -translate-y-1/2 rounded-pop border border-line-strong surface-card p-0.5 shadow-float frost-plate',
                    area ? 'left-1' : 'left-3',
                  )}
                >
                  <IconButton
                    size="md"
                    label={t('ui.media.previous')}
                    keys={['Left']}
                    icon={ChevronLeft}
                    onclick={() => go(at - 1)}
                  />
                </span>
                <span
                  class={cn(
                    'absolute top-1/2 -translate-y-1/2 rounded-pop border border-line-strong surface-card p-0.5 shadow-float frost-plate',
                    area ? 'right-1' : 'right-3',
                  )}
                >
                  <IconButton
                    size="md"
                    label={t('ui.media.next')}
                    keys={['Right']}
                    icon={ChevronRight}
                    onclick={() => go(at + 1)}
                  />
                </span>
              {/if}
            </div>
            {#if several}
              <div
                class={cn('flex min-w-0 justify-center', area ? 'px-1 pb-1' : 'px-3 pb-3')}
                data-media-beside
              >
                <div
                  bind:this={strip}
                  class="flex max-w-full gap-0.5 overflow-x-auto rounded-pop border border-line-strong surface-card p-0.5 shadow-float frost-plate"
                  role="list"
                  aria-label={t('ui.media.all')}
                  {@attach watchStrip}
                  data-media-strip
                >
                  {#each items as one, i (one.key)}
                    <div role="listitem" class="shrink-0" {@attach watchCell} data-media-cell={one.key}>
                      <Pressable
                        class={cn(
                          'relative block size-thumb-xs overflow-hidden rounded-md opacity-60 transition-opacity over:opacity-100',
                          // The one shown ringed in the accent over its picture, inside its own box.
                          'after:pointer-events-none after:absolute after:inset-0 after:rounded-md after:inset-ring-2 after:inset-ring-transparent',
                          i === at &&
                            'opacity-100 after:inset-ring-primary forced-colors:after:outline-2 forced-colors:after:-outline-offset-2 forced-colors:after:outline-[Highlight]',
                        )}
                        aria-label={one.label}
                        aria-current={i === at ? 'true' : undefined}
                        tabindex={-1}
                        onclick={() => onchange(i)}
                        data-media-key={one.key}
                      >
                        {#if Math.abs(i - at) <= NEAR || inView.has(one.key)}{@render thumb?.(one)}{/if}
                      </Pressable>
                    </div>
                  {/each}
                </div>
              </div>
            {/if}
          </div>
        {/snippet}
      </Dialog.Content>
    </Dialog.Overlay>
  </Dialog.Portal>
</Dialog.Root>
