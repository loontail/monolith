<script module lang="ts">
  // ResizeHandle: the edge between two parts of the window, dragged, moved with the arrows (Home and
  // End to its ends), put back with a double click. Across (`x`) and up and down (`y`); `reverse`
  // where the part it sizes stands after it. Nothing is drawn at rest; under the pointer and while
  // dragged its line shows, with the keys on it the focus ring's 2 px line.
  import { defineMeta } from '@storybook/svelte-vite';
  import ResizeHandle from '../../../src/ResizeHandle.svelte';
  import type { ResizeHandleProps } from '../../../src/types';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';

  type Args = Omit<ResizeHandleProps, 'value'>;

  /** What the handles size: the story's own, for the page. */
  const sizes = $state({ width: 240, height: 160, reversed: 240 });

  const { Story } = defineMeta({
    title: 'Kit/Containers & feedback/ResizeHandle',
    component: ResizeHandle,
    render: template,
    args: {
      axis: 'x',
      min: 120,
      max: 420,
      default: 240,
      step: 16,
      label: 'Width of the list',
      reverse: false,
    },
    argTypes: {
      axis: { control: 'inline-radio', options: ['x', 'y'] },
      onchange: { control: false },
    },
  });
</script>

<!-- Its value is the story's: drag it, use the arrows, double-click to put it back. -->
{#snippet template(args: Args)}
  {#if args.axis === 'x'}
    <div class="flex h-[240px] w-[640px] rounded-md border border-line">
      <div class="shrink-0 surface-side p-3 text-muted" style:width="{sizes.width}px">{sizes.width} px</div>
      <div class="relative w-0 shrink-0">
        <ResizeHandle {...args} bind:value={sizes.width} class="absolute inset-y-0 -left-handle-out" />
      </div>
      <div class="min-w-0 flex-1 border-l border-line p-3">The rest</div>
    </div>
  {:else}
    <div class="flex h-[420px] w-[480px] flex-col rounded-md border border-line">
      <div class="shrink-0 surface-side p-3 text-muted" style:height="{sizes.height}px">
        {sizes.height} px
      </div>
      <span class="relative h-0 shrink-0">
        <ResizeHandle {...args} bind:value={sizes.height} class="absolute inset-x-0 -top-handle-out" />
      </span>
      <div class="min-h-0 flex-1 border-t border-line p-3">The rest</div>
    </div>
  {/if}
{/snippet}

<Story name="Playground" />

<Story
  name="Up and down"
  args={{ axis: 'y', min: 60, max: 320, default: 160, label: 'Height of the terminal' }}
/>

<!-- The part it sizes stands after it: towards the start makes it larger. -->
<Story name="Reverse" asChild>
  <div class="flex h-[240px] w-[640px] rounded-md border border-line">
    <div class="min-w-0 flex-1 border-r border-line p-3">The rest</div>
    <div class="relative w-0 shrink-0">
      <ResizeHandle
        axis="x"
        reverse
        bind:value={sizes.reversed}
        min={160}
        max={420}
        default={240}
        label="Width of the panel"
        class="absolute inset-y-0 -left-handle-out"
      />
    </div>
    <div class="shrink-0 surface-side p-3 text-muted" style:width="{sizes.reversed}px">
      {sizes.reversed} px
    </div>
  </div>
</Story>

<!-- At rest, under the pointer, with the keys on it, dragged: on the line between two parts, as the
     window has it. -->
<Story name="States" asChild>
  <Rows>
    {#each [['rest', {}], ['hover', { 'data-force': 'hover' }], ['focus', { 'data-force': 'focus-visible' }], ['dragging', { 'data-dragging': '' }]] as const as [name, extra] (name)}
      <Row {name}>
        <span class="flex h-20 w-[240px] rounded-md border border-line">
          <span class="w-[120px] shrink-0 surface-side"></span>
          <span class="relative w-0 shrink-0">
            <ResizeHandle
              axis="x"
              value={120}
              min={60}
              max={180}
              default={120}
              label="Width"
              {...extra}
              class="absolute inset-y-0 -left-handle-out"
            />
          </span>
          <span class="min-w-0 flex-1 border-l border-line"></span>
        </span>
        <span class="flex h-20 w-[240px] flex-col rounded-md border border-line">
          <span class="h-10 shrink-0 surface-side"></span>
          <span class="relative h-0 shrink-0">
            <ResizeHandle
              axis="y"
              value={40}
              min={20}
              max={60}
              default={40}
              label="Height"
              {...extra}
              class="absolute inset-x-0 -top-handle-out"
            />
          </span>
          <span class="min-h-0 flex-1 border-t border-line"></span>
        </span>
      </Row>
    {/each}
  </Rows>
</Story>

<!-- On the frame between two islands (`frame`): its line in the frame's own tone, seen on its
     drawing; at rest, under the pointer and dragged. -->
<Story name="On the frame between two islands" parameters={{ frame: 'frame' }} asChild>
  <div class="grid gap-4">
    {#each [['rest', {}], ['hover', { 'data-force': 'hover' }], ['dragging', { 'data-dragging': '' }]] as const as [name, extra] (name)}
      <div class="flex h-[140px] w-[560px] gap-1">
        <div class="w-[240px] shrink-0 surface-sheet p-3 text-muted" data-island>{name}</div>
        <span class="relative w-0 shrink-0">
          <ResizeHandle
            axis="x"
            value={240}
            min={160}
            max={420}
            default={240}
            label="Width of the side bar"
            frame
            {...extra}
            class="absolute inset-y-0 -left-handle-out"
          />
        </span>
        <div class="min-w-0 flex-1 surface-sheet" data-island></div>
      </div>
    {/each}
  </div>
</Story>
