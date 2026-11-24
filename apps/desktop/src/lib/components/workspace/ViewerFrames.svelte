<script lang="ts">
  // The viewer frames (W4-01; ADR 0022), all in one host over the centre, each placed over its
  // tab's slot (ViewerFrame.svelte) and hidden, not moved, while its tab is: an iframe that
  // moves in the DOM reloads. Mounted once by CenterArea.
  //
  const TITLE = { pdf: 'PDF', html: 'HTML', model: '3D' } as const;

  // Every frame: `sandbox="allow-scripts allow-same-origin"` (an opaque origin could not start
  // pdf.js's worker, S-IDE-1 2.4), a page of the viewer origin only (the main CSP's one
  // `frame-src`), no referrer, no permissions delegated. Messages are routed by source window
  // and origin, then parsed with the schema's caps (frames.svelte.ts).
  import { layout } from '$lib/stores';
  import { appTheme, frames, PAGE_URL } from '$lib/viewers/frames.svelte';
  import { previewTabs } from '$lib/workspace/previewTabs';

  $effect(() => {
    const onMessage = (event: MessageEvent) => frames.dispatch(event);
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  });

  // A closed tab gives its frame back, and what its preview kept (W5-05).
  $effect(() => {
    const open = new Set(Object.values(layout.sets).flatMap((set) => set.tabs.map((tab) => tab.id)));
    frames.sweep(open);
    previewTabs.sweep(open);
  });

  // The app's theme reaches every frame.
  $effect(() => {
    const observer = new MutationObserver(() => frames.theme(appTheme()));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => observer.disconnect();
  });
</script>

<div class="pointer-events-none absolute inset-0 z-[1] overflow-hidden" data-viewer-frames>
  {#each frames.leases as lease (lease.id)}
    {@const box = lease.rect ?? lease.last ?? { x: 0, y: 0, w: 0, h: 0 }}
    <iframe
      bind:this={lease.iframe}
      src={PAGE_URL[lease.page]}
      title={TITLE[lease.page]}
      sandbox="allow-scripts allow-same-origin"
      referrerpolicy="no-referrer"
      allow=""
      class={lease.rect ? 'pointer-events-auto visible' : 'invisible'}
      style:position="absolute"
      style:left="{box.x}px"
      style:top="{box.y}px"
      style:width="{box.w}px"
      style:height="{box.h}px"
      style:border="0"
      inert={!lease.rect}
      aria-hidden={!lease.rect}
      data-viewer-frame={lease.page}
      data-viewer-owner={lease.owner ?? ''}
    ></iframe>
  {/each}
</div>
