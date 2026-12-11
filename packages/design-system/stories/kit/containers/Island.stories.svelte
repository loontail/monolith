<script module lang="ts">
  // Island: one island of the window's row, a rounded sheet on the frame, as high as the row, its
  // pane's head at its top. The window's row of them (the view's and the right panel's, the frame
  // between them); a main one whose content ends over the open terminal (`--terminal-room`); one whose
  // foot is a page's native view (`native`, square corners there); one split by a part of its view
  // (IslandSide) into two sheets.
  import { defineMeta } from '@storybook/svelte-vite';
  import Bar from '../../../src/Bar.svelte';
  import Island from '../../../src/Island.svelte';
  import IslandGap from '../../../src/IslandGap.svelte';
  import IslandSide from '../../../src/IslandSide.svelte';
  import PanelBody from '../../../src/PanelBody.svelte';
  import type { IslandProps } from '../../../src/types';

  /** The widths the edges set: the story's own, for the page. */
  const sizes = $state({ panel: 360, side: 240 });

  const sideEdge = {
    width: (max: number) => Math.min(max, sizes.side),
    edge: {
      label: 'Width of the outline',
      min: 180,
      most: 400,
      default: 240,
      onchange: (width: number) => (sizes.side = width),
    },
  };

  const { Story } = defineMeta({
    title: 'Kit/Containers & feedback/Island',
    component: Island,
    render: template,
    args: { main: false, native: false, split: false, shown: true },
    argTypes: {
      split: { description: 'Fixed from the start: a change here shows once the story draws anew.' },
    },
    parameters: { frame: 'frame' },
  });
</script>

{#snippet content(title: string)}
  <div class="relative flex min-h-0 flex-1 flex-col" data-pane>
    <Bar inset="panel" {title} />
    <PanelBody>
      {#each Array.from({ length: 14 }, (_, i) => i + 1) as n (n)}
        <p>Line {n} of what the island holds</p>
      {/each}
    </PanelBody>
  </div>
{/snippet}

{#snippet template(args: Omit<IslandProps, 'children'>)}
  <div class="flex h-[420px] w-[560px]">
    <Island {...args} class="flex-1">{@render content('An island')}</Island>
  </div>
{/snippet}

<Story name="Playground" />

<!-- The window's row: the view's island, the frame between, the right panel's. -->
<Story name="Row of islands" asChild>
  <div class="flex h-[460px] w-[1040px]">
    <Island main class="min-w-0 flex-1">{@render content('The view')}</Island>
    <IslandGap
      axis="x"
      reverse
      value={sizes.panel}
      onchange={(width) => (sizes.panel = width)}
      min={280}
      max={520}
      default={360}
      label="Width of the panel"
    />
    <Island class="shrink-0" style="width: {sizes.panel}px">{@render content('The panel')}</Island>
  </div>
</Story>

<!-- A main island while the terminal is open: its content ends over the room the shell gives the
     terminal (drawn dashed here). -->
<Story name="Main, terminal open" asChild>
  <div class="relative flex h-[460px] w-[640px] [--terminal-room:160px]">
    <Island main class="flex-1">{@render content('The view')}</Island>
    <div
      class="pointer-events-none absolute inset-x-0 bottom-0 grid h-[160px] place-items-center rounded-b-lg border border-dashed border-line-strong text-muted"
    >
      The terminal stands here
    </div>
  </div>
</Story>

<!-- Its foot is a page's native view: square corners there. -->
<Story name="Native foot" args={{ native: true }} />

<!-- Split: a part of its view stands beside it as an island of its own, the frame between them its
     edge. -->
<Story name="Split" asChild>
  <div class="flex h-[420px] w-[960px]">
    <Island split main class="flex-1">
      <div class="flex min-h-0 flex-1">
        <IslandSide rest={360} {...sideEdge}>
          <div class="p-3 text-muted">Outline, {sizes.side} px</div>
        </IslandSide>
        {@render content('README.md')}
      </div>
    </Island>
  </div>
</Story>
