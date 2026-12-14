<script lang="ts">
  // A tab's place for its viewer frame: it takes the tab's frame from the pool and
  // tells the host where to show it. The frame itself lives in ViewerFrames.svelte, so it
  // survives the tab being hidden. `onlease` hands the lease to the viewer, which talks to
  // the frame through it. A tab kept mounted while another shows (its panel inert) gives its frame
  // back to the pool, out of sight, and takes it again as it shows. In a view a Handover makes
  // unseen behind the one on screen, or in one that gave way to a wait, the frame is veiled: in its
  // place, drawing, out of sight until the view shows.
  import { onMount, untrack } from 'svelte';
  import { handoverPlace, unseen } from '@monolith/design-system';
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
  let lease = $state.raw<Lease | null>(null);
  let mine: FrameHandler | null = null;
  const here = handoverPlace();

  function place(): void {
    if (!lease) return;
    const host = slot.closest('[data-center]')?.querySelector('[data-viewer-frames]');
    if (!host) return;
    const a = slot.getBoundingClientRect();
    const b = host.getBoundingClientRect();
    lease.rect = { x: a.left - b.left, y: a.top - b.top, w: a.width, h: a.height };
  }

  /** Its tab is on screen: the centre makes a hidden one's panel inert. */
  let onScreen = $state(true);

  /** Takes the tab's frame and puts it over the slot. */
  function take(): void {
    const taken = frames.acquire(page, owner);
    mine = (m) => onmessage(m);
    taken.handler = mine;
    lease = taken;
    onlease(taken);
    place();
  }

  /** Gives the frame back, out of sight: a newer instance for the same tab may already hold it. */
  function give(): void {
    if (lease && lease.handler === mine) frames.hide(lease);
    lease = null;
  }

  onMount(() => {
    const panel = slot.closest('[data-tab-view]');
    const look = () => (onScreen = !panel?.hasAttribute('inert'));
    look();
    const watch = new MutationObserver(look);
    if (panel) watch.observe(panel, { attributes: true, attributeFilter: ['inert'] });
    const observer = new ResizeObserver(place);
    observer.observe(slot);
    const host = slot.closest('[data-center]');
    if (host) observer.observe(host);
    return () => {
      watch.disconnect();
      observer.disconnect();
    };
  });

  $effect(() => {
    if (!onScreen) return;
    untrack(take);
    return () => untrack(give);
  });

  $effect(() => {
    const veiled = unseen(here.state);
    if (lease) lease.veiled = veiled;
  });
</script>

<div bind:this={slot} class="h-full w-full" data-viewer-slot={page}></div>
