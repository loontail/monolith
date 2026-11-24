<script lang="ts">
  // A tab's place for its viewer frame (W4-01): it takes the tab's frame from the pool and
  // tells the host where to show it. The frame itself lives in ViewerFrames.svelte, so it
  // survives the tab being hidden. `onlease` hands the lease to the viewer, which talks to
  // the frame through it.
  import { onDestroy, onMount } from 'svelte';
  import { frames, type FrameHandler, type Lease } from '$lib/viewers/frames.svelte';
  import type { ViewerPage } from '$lib/viewers/protocol';

  let {
    page,
    owner,
    onmessage,
    onlease,
  }: {
    page: ViewerPage;
    /** The tab id. */
    owner: string;
    onmessage: FrameHandler;
    onlease: (lease: Lease) => void;
  } = $props();

  let slot: HTMLDivElement;
  let lease: Lease | null = null;
  let mine: FrameHandler | null = null;

  function place(): void {
    if (!lease) return;
    const host = slot.closest('[data-center]')?.querySelector('[data-viewer-frames]');
    if (!host) return;
    const a = slot.getBoundingClientRect();
    const b = host.getBoundingClientRect();
    lease.rect = { x: a.left - b.left, y: a.top - b.top, w: a.width, h: a.height };
  }

  onMount(() => {
    lease = frames.acquire(page, owner);
    mine = (m) => onmessage(m);
    lease.handler = mine;
    onlease(lease);
    const observer = new ResizeObserver(place);
    observer.observe(slot);
    const host = slot.closest('[data-center]');
    if (host) observer.observe(host);
    place();
    return () => observer.disconnect();
  });

  onDestroy(() => {
    // A newer instance for the same tab may already hold the frame.
    if (lease && lease.handler === mine) frames.hide(lease);
    lease = null;
  });
</script>

<div bind:this={slot} class="h-full w-full" data-viewer-slot={page}></div>
