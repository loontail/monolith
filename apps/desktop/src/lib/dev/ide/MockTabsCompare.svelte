<script lang="ts">
  // DEV ONLY (W3-13 phase A2). The tab strips before (phase A) and after (A2), stacked for a
  // zoomed capture: the title bar's tabs, then the bottom panel's strip. The board is drawn
  // at 2x with CSS zoom, so a 1x screenshot of it is a 2x picture of the details.
  import type { SessionListItem } from '$lib/ipc/client';
  import MockBottomPanel from './MockBottomPanel.svelte';
  import MockTabs from './MockTabs.svelte';
  import type { IdeScene } from './scene.svelte';

  let { scene, chat }: { scene: IdeScene; chat: SessionListItem | undefined } = $props();
</script>

{#snippet label(title: string, sizes: string)}
  <p class="mt-4 mb-1.5 flex items-baseline gap-2 text-[11px] first:mt-0">
    <span class="eyebrow text-muted-foreground">{title}</span>
    <span class="text-faint">{sizes}</span>
  </p>
{/snippet}

<div class="flex min-h-0 flex-1 items-start justify-center overflow-hidden bg-background pt-6">
  <div class="w-[760px] rounded-lg border border-border p-4" style:zoom="2" data-ide-compare>
    {@render label('Title bar · before (A)', '32 px pills, 12.5 px medium, radius 8, chat tab to 420 px')}
    <div class="flex h-[44px] items-center overflow-hidden border-y border-border bg-background pl-2">
      <MockTabs tabs={scene.tabs} active={scene.active} {chat} variant="pill" />
    </div>
    {@render label(
      'Title bar · after (A2)',
      '28 px, 12 px regular, radius 5, active = white 6.5%, × only when active or hovered, chat tab to 240 px',
    )}
    <div class="flex h-[44px] items-center overflow-hidden border-y border-border bg-background pl-2">
      <MockTabs tabs={scene.tabs} active={scene.active} {chat} />
    </div>
    {@render label('Bottom panel · before (A)', '36 px strip, 28 px pills')}
    <div class="overflow-hidden border-b border-border">
      <MockBottomPanel tab="terminal" variant="pill" headerOnly />
    </div>
    {@render label('Bottom panel · after (A2)', '28 px strip, 12 px labels, a line under the active one')}
    <div class="overflow-hidden border-b border-border">
      <MockBottomPanel tab="terminal" headerOnly />
    </div>
  </div>
</div>
