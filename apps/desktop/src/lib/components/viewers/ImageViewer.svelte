<script lang="ts">
  // Images and SVG: Chromium's own <img> over `monolith-fs`, so an
  // SVG is a picture and its scripts never run (no inline SVG, no <object>; the protocol's sandbox
  // CSP besides). Fit, zoom with the bar or the wheel around the pointer, pan by dragging, a
  // checkerboard behind transparency; EXIF orientation is the browser's default. Pictures Chromium
  // does not draw (`picture`: TIFF, TGA, DDS, QOI, PNM, HDR, EXR, PSD) come as PNG from the
  // core, at most 4096 pixels a side. A new version on disk shows at the same zoom, the one before
  // staying until it is drawn (Chromium's own way with a new address); the first one waits with
  // LoadingState until it is, so a view switched to it keeps what showed until then (Handover).
  import { IconButton, LoadingState } from '@monolith/design-system';
  import { Grid2x2, Maximize2, Minus, Plus } from '@monolith/design-system/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import { cn } from '@monolith/design-system/utils';
  import { fileUrl, pictureUrl } from '$lib/workspace';
  import BarGap from './BarGap.svelte';
  import BarValue from './BarValue.svelte';
  import PreviewProblem from './PreviewProblem.svelte';
  import type { ViewerProps } from './types';
  import ViewerBar from './ViewerBar.svelte';

  const t = i18n.t;

  const MIN = 0.02;
  const MAX = 32;
  const STEP = 1.25;

  let props: ViewerProps = $props();
  let { root, target, stat, viewer, onfacts, entry } = $derived(props);

  // The version in the file's address: a changed file is not the browser's cached one. An archive's
  // entry is its own bytes.
  let src = $derived.by(() => {
    if (entry) return entry.url;
    const url = viewer === 'picture' ? pictureUrl(root, target.path) : fileUrl(root, target.path);
    if (!url?.startsWith('http')) return url;
    return `${url}${url.includes('?') ? '&' : '?'}v=${encodeURIComponent(stat.version.tag)}`;
  });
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

  // A new version gets its own chance.
  $effect(() => {
    void src;
    failed = false;
  });

  $effect(() => {
    onfacts?.(natural ? [{ key: 'viewer.fact.dimensions', value: `${natural.w} × ${natural.h}` }] : []);
  });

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

  /** The bar's buttons are not the picture: a press there neither drags nor zooms. */
  const onBar = (e: Event): boolean =>
    e.target instanceof Element && e.target.closest('[data-viewer-bar]') !== null;

  function onpointerdown(e: PointerEvent & { currentTarget: HTMLElement }): void {
    // Captured, the press's click would go to the picture, not to the button under it.
    if (e.button !== 0 || fit || onBar(e)) return;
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

{#if !src || failed}
  <PreviewProblem {...props} message={t('preview.image.failed')} />
{:else}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class={cn(
      'relative h-full min-h-0 overflow-hidden surface-card select-none',
      !fit && (dragging ? 'cursor-grabbing' : 'cursor-grab'),
    )}
    bind:clientWidth={box.w}
    bind:clientHeight={box.h}
    {onwheel}
    {onpointerdown}
    {onpointermove}
    onpointerup={() => (dragging = null)}
    onpointercancel={() => (dragging = null)}
    ondblclick={(e) => {
      if (!onBar(e)) (fit ? actual : fitView)();
    }}
    data-image-viewer={viewer}
  >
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
    {#if !natural}
      <LoadingState scale="page" class="absolute inset-0" />
    {/if}
    <ViewerBar label={t('viewer.bar.image')}>
      <IconButton
        size="md"
        icon={Minus}
        label={t('preview.image.zoomOut')}
        onclick={() => setZoom(scale / STEP)}
      />
      <BarValue label={t('viewer.bar.zoom')}>{Math.round(scale * 100)}%</BarValue>
      <IconButton
        size="md"
        icon={Plus}
        label={t('preview.image.zoomIn')}
        onclick={() => setZoom(scale * STEP)}
      />
      <BarGap />
      <IconButton size="md" icon={Maximize2} label={t('preview.image.fit')} active={fit} onclick={fitView} />
      <IconButton
        size="md"
        icon={Grid2x2}
        label={t('preview.image.checker')}
        active={checker}
        onclick={() => (checker = !checker)}
      />
    </ViewerBar>
  </div>
{/if}
