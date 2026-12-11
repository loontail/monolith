<script lang="ts">
  // The viewer frames, all in one host over the centre, each placed over its
  // tab's slot (ViewerFrame.svelte) and hidden, not moved, while its tab is: an iframe that
  // moves in the DOM reloads. Mounted once by CenterArea.
  //
  const TITLE = { pdf: 'PDF', html: 'HTML', model: '3D' } as const;

  // Every frame: `sandbox="allow-scripts allow-same-origin"` (an opaque origin could not start
  // pdf.js's worker), a page of the viewer origin only (the main CSP's one
  // `frame-src`), no referrer, no permissions delegated. Messages are routed by source window
  // and origin, then parsed with the schema's caps (frames.svelte.ts).
  import { untrack } from 'svelte';
  import { layout } from '$lib/stores';
  import { look } from '@monolith/design-system/theme';
  import { frames, PAGE_URL } from '$lib/viewers/frames.svelte';
  import { previewTabs } from '$lib/workspace/previewTabs';

  $effect(() => {
    const onMessage = (event: MessageEvent) => frames.dispatch(event);
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  });

  // A closed tab gives its frame back, and what its preview kept; one still open in another project's
  // set keeps them.
  $effect(() => {
    const open = new Set(layout.allTabs.map((tab) => tab.id));
    frames.sweep(open);
    previewTabs.sweep(open);
  });

  // The app's theme reaches every frame.
  $effect(() => {
    const theme = look.theme;
    untrack(() => frames.theme({ theme }));
  });
</script>

<!-- A frame shows over its slot; veiled, it draws there unseen; hidden, it is out of the way as well.
     The host is as big as the centre, which a file's tab fills as one island: it cuts a frame that
     reaches the island's foot by the island's round corners, which the frame, outside the island,
     does not stand in. -->
<div class="pointer-events-none absolute inset-0 overflow-hidden rounded-lg" data-viewer-frames>
  {#each frames.leases as lease (lease.id)}
    {@const box = lease.rect ?? lease.last ?? { x: 0, y: 0, w: 0, h: 0 }}
    {@const seen = lease.rect !== null && !lease.veiled}
    <iframe
      bind:this={lease.iframe}
      src={PAGE_URL[lease.page]}
      title={TITLE[lease.page]}
      sandbox="allow-scripts allow-same-origin"
      referrerpolicy="no-referrer"
      allow=""
      class={seen
        ? 'pointer-events-auto visible'
        : lease.rect
          ? 'pointer-events-none opacity-0'
          : 'invisible'}
      style:position="absolute"
      style:left="{box.x}px"
      style:top="{box.y}px"
      style:width="{box.w}px"
      style:height="{box.h}px"
      style:border="0"
      inert={!seen}
      aria-hidden={!seen}
      data-viewer-frame={lease.page}
      data-viewer-owner={lease.owner ?? ''}
    ></iframe>
  {/each}
</div>
