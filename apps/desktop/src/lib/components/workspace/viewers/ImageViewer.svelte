<script lang="ts">
  // Images and SVG (W3-06b; ide-program §2.4): Chromium's own <img> over `monolith-fs`, so
  // an SVG is a picture and its scripts never run (no inline SVG, no <object>; the protocol's
  // sandbox CSP besides). Fit, 1:1, zoom with the wheel around the pointer, pan by dragging,
  // a checkerboard behind transparency; EXIF orientation is the browser's default. Pictures
  // Chromium does not draw (`picture`: TIFF, TGA, DDS, QOI, PNM, HDR, EXR, PSD; W5-05) come as
  // PNG from the core, at most 4096 pixels a side.
  import Grid2x2 from '@lucide/svelte/icons/grid-2x2';
  import Minus from '@lucide/svelte/icons/minus';
  import Plus from '@lucide/svelte/icons/plus';
  import { formatBytes } from '$lib/chat/composer';
  import { i18n } from '$lib/i18n/index.svelte';
  import { cn } from '$lib/utils';
  import { fileUrl, pictureUrl } from '$lib/workspace';
  import PreviewProblem from './PreviewProblem.svelte';
  import type { ViewerProps } from './types';

  const t = i18n.t;

  const MIN = 0.02;
  const MAX = 32;

  let props: ViewerProps = $props();
  let { root, target, stat, viewer } = $derived(props);

  let src = $derived(viewer === 'picture' ? pictureUrl(root, target.path) : fileUrl(root, target.path));
  let natural = $state<{ w: number; h: number } | null>(null);
  let failed = $state(false);
  let box = $state({ w: 0, h: 0 });
  let fit = $state(true);
  let zoom = $state(1);
  let pan = $state({ x: 0, y: 0 });
  let checker = $state(true);
  let dragging = $state<{ x: number; y: number; px: number; py: number } | null>(null);

  let fitScale = $derived(
    natural && box.w > 0 && box.h > 0 ? Math.min(1, (box.w - 32) / natural.w, (box.h - 32) / natural.h) : 1,
  );
  let scale = $derived(fit ? fitScale : zoom);
  let size = $derived(natural ? { w: natural.w * scale, h: natural.h * scale } : { w: 0, h: 0 });
  let left = $derived((box.w - size.w) / 2 + (fit ? 0 : pan.x));
  let top = $derived((box.h - size.h) / 2 + (fit ? 0 : pan.y));

  function onload(e: Event): void {
    const img = e.currentTarget as HTMLImageElement;
    // An SVG without a size of its own reports none: give it a canvas.
    natural = { w: img.naturalWidth || 512, h: img.naturalHeight || 512 };
    failed = false;
  }

  function setZoom(next: number, at?: { x: number; y: number }): void {
    const from = scale;
    const to = Math.min(MAX, Math.max(MIN, next));
    if (!natural) return;
    // Keep the point under the pointer where it is.
    const cx = at?.x ?? box.w / 2;
    const cy = at?.y ?? box.h / 2;
    const ix = (cx - left) / from;
    const iy = (cy - top) / from;
    const nw = natural.w * to;
    const nh = natural.h * to;
    pan = { x: cx - ix * to - (box.w - nw) / 2, y: cy - iy * to - (box.h - nh) / 2 };
    zoom = to;
    fit = false;
  }

  function onwheel(e: WheelEvent & { currentTarget: HTMLElement }): void {
    e.preventDefault();
    const rect = e.currentTarget.getBoundingClientRect();
    setZoom(scale * Math.pow(1.0015, -e.deltaY), { x: e.clientX - rect.left, y: e.clientY - rect.top });
  }

  function onpointerdown(e: PointerEvent & { currentTarget: HTMLElement }): void {
    if (e.button !== 0 || fit) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragging = { x: e.clientX, y: e.clientY, px: pan.x, py: pan.y };
  }

  function onpointermove(e: PointerEvent): void {
    if (!dragging) return;
    pan = { x: dragging.px + e.clientX - dragging.x, y: dragging.py + e.clientY - dragging.y };
  }

  function actual(): void {
    zoom = 1;
    pan = { x: 0, y: 0 };
    fit = false;
  }

  function fitView(): void {
    fit = true;
    pan = { x: 0, y: 0 };
  }
</script>

<div class="flex h-full min-h-0 flex-col" data-image-viewer={viewer}>
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class={cn(
      'relative min-h-0 flex-1 overflow-hidden bg-code select-none',
      !fit && (dragging ? 'cursor-grabbing' : 'cursor-grab'),
    )}
    bind:clientWidth={box.w}
    bind:clientHeight={box.h}
    {onwheel}
    {onpointerdown}
    {onpointermove}
    onpointerup={() => (dragging = null)}
    onpointercancel={() => (dragging = null)}
    ondblclick={() => (fit ? actual() : fitView())}
  >
    {#if !src || failed}
      <PreviewProblem {...props} message={t('preview.image.failed')} />
    {:else}
      <div
        class={cn('absolute', checker && 'preview-checker')}
        style:left="{left}px"
        style:top="{top}px"
        style:width="{size.w}px"
        style:height="{size.h}px"
      >
        <img
          {src}
          alt={target.path}
          draggable="false"
          class="block size-full"
          style:image-rendering={scale >= 3 ? 'pixelated' : 'auto'}
          data-preview-image={viewer}
          {onload}
          onerror={() => (failed = true)}
        />
      </div>
    {/if}
  </div>
  <footer
    class="flex h-7 shrink-0 items-center gap-1 border-t border-border px-3 text-[11.5px] text-faint tabular-nums"
  >
    <button
      type="button"
      class={cn('rounded px-1.5 py-0.5 hover:bg-hover hover:text-foreground', fit && 'text-foreground')}
      aria-pressed={fit}
      onclick={fitView}
    >
      {t('preview.image.fit')}
    </button>
    <button
      type="button"
      class={cn(
        'rounded px-1.5 py-0.5 hover:bg-hover hover:text-foreground',
        !fit && zoom === 1 && 'text-foreground',
      )}
      onclick={actual}
    >
      1:1
    </button>
    <button
      type="button"
      class="grid size-5 place-items-center rounded hover:bg-hover hover:text-foreground"
      aria-label={t('preview.image.zoomOut')}
      onclick={() => setZoom(scale / 1.25)}
    >
      <Minus class="size-3" />
    </button>
    <span class="w-11 text-center" data-zoom>{Math.round(scale * 100)}%</span>
    <button
      type="button"
      class="grid size-5 place-items-center rounded hover:bg-hover hover:text-foreground"
      aria-label={t('preview.image.zoomIn')}
      onclick={() => setZoom(scale * 1.25)}
    >
      <Plus class="size-3" />
    </button>
    <button
      type="button"
      class={cn(
        'ml-1 grid size-5 place-items-center rounded hover:bg-hover hover:text-foreground',
        checker && 'text-foreground',
      )}
      aria-label={t('preview.image.checker')}
      title={t('preview.image.checker')}
      aria-pressed={checker}
      onclick={() => (checker = !checker)}
    >
      <Grid2x2 class="size-3" />
    </button>
    <span class="flex-1"></span>
    {#if natural}<span data-image-size>{natural.w} × {natural.h}</span><span>·</span>{/if}
    <span>{formatBytes(stat.size)}</span>
    <span>·</span>
    <span>{stat.mime || viewer}</span>
  </footer>
</div>
